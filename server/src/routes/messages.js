'use strict';
/**
 * 订阅消息推送领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function messageRoutes(app, ctx) {
  const { db, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, camel } = ctx;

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
  app.patch('/api/v1/message/templates/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(req.params.id);
    if (!t || (req.tid !== 'ALL' && t.tenant_id !== req.tid)) return fail(res, '消息模板不存在', 404);
    db.prepare('UPDATE message_templates SET template_id=?,enabled=? WHERE id=?').run(
      req.body?.templateId !== undefined ? String(req.body.templateId) : t.template_id,
      req.body?.enabled ? 1 : 0,
      t.id
    );
    ok(res, { id: t.id });
  });
  app.get('/api/v1/message/logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const list = db.prepare(`SELECT * FROM message_logs WHERE 1=1 ${tc.sql} ORDER BY created_at DESC LIMIT 200`).all(...tc.args);
    ok(res, list.map(camel));
  });
};
