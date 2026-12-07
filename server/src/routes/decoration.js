'use strict';
/**
 * 可视化装修领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function decorationRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, jsonArray, camel } = ctx;

  // ==================== 可视化装修（P2-1） ====================
  app.get('/api/v1/decoration/schemas', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM page_schemas WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`)
        .all(...tc.args)
        .map(c => ({
          ...camel(c),
          components: jsonArray(c.schema_json)
        }))
    );
  });
  app.post('/api/v1/decoration/schemas', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '未命名页面').trim();
    const id = genId('ps_');
    db.prepare(`INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,status) VALUES (?,?,?,?,?,'draft')`).run(
      id,
      req.tid,
      String(b.pageKey || 'home'),
      name,
      JSON.stringify(Array.isArray(b.components) ? b.components : [])
    );
    ok(res, { id });
  });
  app.patch('/api/v1/decoration/schemas/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const b = req.body || {};
    db.prepare('UPDATE page_schemas SET name=?,schema_json=?,page_key=? WHERE id=?').run(
      b.name !== undefined ? String(b.name) : s.name,
      b.components !== undefined ? JSON.stringify(b.components) : s.schema_json,
      b.pageKey !== undefined ? String(b.pageKey) : s.page_key,
      s.id
    );
    ok(res, { id: s.id });
  });
  app.post('/api/v1/decoration/schemas/:id/publish', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const tx = db.transaction(() => {
      db.prepare("UPDATE page_schemas SET status='published', published_at=? WHERE id=?").run(fmt(new Date()), s.id);
      db.prepare("UPDATE page_schemas SET status='draft' WHERE tenant_id=? AND page_key=? AND id<>? AND status='published'").run(
        s.tenant_id,
        s.page_key,
        s.id
      );
      // 按院区投放：未指定则投放全院
      const campusId = String(req.body?.campusId || '');
      db.prepare(
        `INSERT INTO shop_pages (id,tenant_id,campus_id,page_key,schema_id,status) VALUES (?,?,?,?,?,'active')
      ON CONFLICT(tenant_id,campus_id,page_key) DO UPDATE SET schema_id=excluded.schema_id,status='active'`
      ).run(genId('sp_'), s.tenant_id, campusId, s.page_key, s.id);
    });
    tx();
    recordAudit(
      req,
      'decoration_publish',
      'page_schema',
      s.id,
      `发布 ${s.page_key} 页面${req.body?.campusId ? '（指定院区）' : '（全院）'}`
    );
    ok(res, { id: s.id, status: 'published' });
  });
  app.post('/api/v1/decoration/schemas/:id/copy', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const id = genId('ps_');
    db.prepare(`INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,status) VALUES (?,?,?,?,?,'draft')`).run(
      id,
      s.tenant_id,
      s.page_key,
      s.name + '（副本）',
      s.schema_json
    );
    ok(res, { id });
  });
  app.get('/api/v1/mp/decoration', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    const campusId = String(req.query.campusId || '');
    let sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId);
    if (!sp) sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
    if (!sp) return ok(res, { components: [], source: 'none' });
    const s = db.prepare("SELECT * FROM page_schemas WHERE id=? AND status='published'").get(sp.schema_id);
    if (!s) return ok(res, { components: [], source: 'none' });
    ok(res, { pageKey: s.page_key, name: s.name, components: jsonArray(s.schema_json), source: 'published' });
  });
};
