'use strict';
/**
 * 订阅消息推送领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function messageRoutes(app, ctx) {
  const { db, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel } = ctx;

  // ==================== 订阅消息推送（P0-4） ====================
  app.get('/api/v1/message/templates', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM message_templates WHERE 1=1 ${tc.sql} ORDER BY scene`)
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/message/templates', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const scene = String(b.scene || '').trim();
    const title = String(b.title || '').trim();
    if (!scene || !/^[a-zA-Z0-9_-]{2,40}$/.test(scene)) {
      return fail(res, '场景编码需为 2-40 位字母、数字、下划线或连字符');
    }
    if (!title) return fail(res, '请填写场景名称');
    if (db.prepare('SELECT 1 FROM message_templates WHERE tenant_id=? AND scene=?').get(req.tid, scene)) {
      return fail(res, '该租户下已存在相同场景编码');
    }
    const id = genId('mt_');
    db.prepare(
      `INSERT INTO message_templates (id,tenant_id,scene,title,template_id,content_template,enabled)
      VALUES (?,?,?,?,?,?,?)`
    ).run(
      id,
      req.tid,
      scene,
      title,
      String(b.templateId || '').trim(),
      String(b.contentTemplate || '').trim(),
      b.enabled ? 1 : 0
    );
    recordAudit(req, 'message_template_create', 'message_template', id, `新增消息模板 ${title}（${scene}）`);
    ok(res, { id });
  });
  app.patch('/api/v1/message/templates/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(req.params.id);
    if (!t || (req.tid !== 'ALL' && t.tenant_id !== req.tid)) return fail(res, '消息模板不存在', 404);
    const b = req.body || {};
    const title = b.title !== undefined ? String(b.title).trim() : (t.title || '');
    const templateId = b.templateId !== undefined ? String(b.templateId).trim() : t.template_id;
    const contentTemplate = b.contentTemplate !== undefined ? String(b.contentTemplate).trim() : (t.content_template || '');
    const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : t.enabled;
    db.prepare('UPDATE message_templates SET title=?,template_id=?,content_template=?,enabled=? WHERE id=?').run(
      title,
      templateId,
      contentTemplate,
      enabled,
      t.id
    );
    recordAudit(req, 'message_template_update', 'message_template', t.id, `更新消息模板 ${title || t.scene}`);
    ok(res, { id: t.id });
  });
  app.delete('/api/v1/message/templates/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(req.params.id);
    if (!t || (req.tid !== 'ALL' && t.tenant_id !== req.tid)) return fail(res, '消息模板不存在', 404);
    db.prepare('DELETE FROM message_templates WHERE id=?').run(t.id);
    recordAudit(req, 'message_template_delete', 'message_template', t.id, `删除消息模板 ${t.title || t.scene}（${t.scene}）`);
    ok(res, { id: t.id, deleted: true });
  });
  app.get('/api/v1/message/logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const list = db.prepare(`SELECT * FROM message_logs WHERE 1=1 ${tc.sql} ORDER BY created_at DESC LIMIT 200`).all(...tc.args);
    ok(res, list.map(camel));
  });
};
