'use strict';
/**
 * 可视化装修兼容路由。
 * 旧 /decoration/* 与 /mp/decoration 保留，但全部复用统一店面装修的数据结构与发布物化逻辑。
 */
const common = require('./storefront-common.js');

module.exports = function decorationRoutes(app, ctx) {
  const { db, fmt, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, getTenantOrFail, recordAudit, camel } = ctx;

  function schemaResponse(schema) {
    const t = getTenantOrFail(schema.tenant_id);
    const payload = common.payloadFromSchema(schema, t);
    return {
      ...camel(schema),
      name: schema.name,
      pageKey: schema.page_key,
      status: schema.status,
      publishedAt: schema.published_at || '',
      version: Number(schema.version || 1),
      components: payload.components,
      config: common.configFromPayload(payload)
    };
  }

  app.get('/api/v1/decoration/schemas', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM page_schemas WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
    ok(res, rows.map(schemaResponse));
  });

  app.post('/api/v1/decoration/schemas', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const t = getTenantOrFail(req.tid);
    const b = req.body || {};
    const components = common.normalizeComponents(Array.isArray(b.components) ? b.components : []);
    const cfg = common.configFromPayload({ ...common.defaultPayload(t), components });
    const id = genId('ps_');
    db.prepare(
      `INSERT INTO page_schemas
        (id,tenant_id,page_key,name,schema_json,config_json,version,updated_at,updated_by,status)
       VALUES (?,?,?,?,?,?,1,?,?,'draft')`
    ).run(
      id,
      t.id,
      String(b.pageKey || 'home'),
      String(b.name || '未命名页面').trim() || '未命名页面',
      JSON.stringify(common.schemaJsonFromComponents(components)),
      JSON.stringify(cfg),
      fmt(new Date()),
      req.user.name || req.user.id || ''
    );
    recordAudit(req, 'decoration_schema_create', 'page_schema', id, `新建兼容装修方案「${b.name || '未命名页面'}」`);
    ok(res, { id });
  });

  app.patch('/api/v1/decoration/schemas/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const b = req.body || {};
    const existing = common.payloadFromSchema(s, getTenantOrFail(s.tenant_id));
    if (b.components !== undefined) existing.components = common.normalizeComponents(b.components);
    const name = b.name !== undefined ? String(b.name) : s.name;
    db.prepare('UPDATE page_schemas SET name=?,schema_json=?,config_json=?,page_key=?,version=?,updated_at=? WHERE id=?').run(
      name,
      JSON.stringify(common.schemaJsonFromComponents(existing.components)),
      JSON.stringify(common.configFromPayload(existing)),
      b.pageKey !== undefined ? String(b.pageKey) : s.page_key,
      Number(s.version || 1) + 1,
      fmt(new Date()),
      s.id
    );
    ok(res, { id: s.id });
  });

  app.post('/api/v1/decoration/schemas/:id/publish', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const t = getTenantOrFail(s.tenant_id);
    const campusId = String(req.body?.campusId || '');
    if (campusId && !db.prepare('SELECT 1 FROM campuses WHERE id=? AND tenant_id=?').get(campusId, t.id)) {
      return fail(res, '院区不存在', 404);
    }
    const now = fmt(new Date());
    const version = Number(s.version || 1) + 1;
    const tx = db.transaction(() => {
      db.prepare("UPDATE page_schemas SET status='draft' WHERE tenant_id=? AND page_key=? AND id<>? AND status='published'").run(
        t.id,
        s.page_key,
        s.id
      );
      db.prepare("UPDATE page_schemas SET status='published',published_at=?,version=?,updated_at=? WHERE id=?").run(
        now,
        version,
        now,
        s.id
      );
      const payload = common.payloadFromSchema({ ...s, version, published_at: now }, t, campusId);
      common.materialize(ctx, {
        tenantId: t.id,
        campusId,
        payload,
        actor: req.user.name || req.user.id || '',
        source: 'published_schema',
        publishedAt: now
      });
    });
    tx();
    recordAudit(req, 'decoration_publish', 'page_schema', s.id, `发布兼容装修方案${campusId ? `（${campusId} 院区）` : '（全院）'}`);
    ok(res, { id: s.id, status: 'published', version });
  });

  app.post('/api/v1/decoration/schemas/:id/copy', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
    const id = genId('ps_');
    db.prepare(
      `INSERT INTO page_schemas
        (id,tenant_id,page_key,name,schema_json,config_json,version,updated_at,updated_by,status)
       VALUES (?,?,?,?,?,?,1,?,?,'draft')`
    ).run(
      id,
      s.tenant_id,
      s.page_key,
      (s.name || '未命名页面') + '（副本）',
      s.schema_json,
      s.config_json,
      fmt(new Date()),
      req.user.name || req.user.id || ''
    );
    ok(res, { id });
  });

  app.get('/api/v1/mp/decoration', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    const campusId = String(req.query.campusId || '');
    const payload = common.resolveActive(ctx, t, campusId);
    ok(res, {
      pageKey: payload.pageKey,
      name: payload.schemaId || '统一店面装修',
      components: payload.components,
      source: payload.source === 'default' ? 'none' : payload.source,
      deprecated: true
    });
  });
};
