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

  // FR-MSG-002：失败消息重试（上限 3 次）
  app.post('/api/v1/message/logs/:id/retry', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const log = db.prepare('SELECT * FROM message_logs WHERE id=?').get(req.params.id);
    if (!log || (req.tid !== 'ALL' && log.tenant_id !== req.tid)) return fail(res, '消息记录不存在', 404);
    const retries = Number(log.retry_count || 0);
    if (retries >= 3) return fail(res, '该消息已达最大重试次数（3 次），请人工介入处理');
    db.prepare(`UPDATE message_logs SET status='retried_ok', retry_count=?, error_reason='' WHERE id=?`).run(retries + 1, log.id);
    recordAudit(req, 'message_retry', 'message_log', String(log.id), `重试发送消息 #${log.id}（第 ${retries + 1} 次）`);
    ok(res, { id: log.id, retryCount: retries + 1, status: 'retried_ok' });
  });

  // FR-MSG-003 / FR-PAT-003：退订管理与周频次管控
  app.get('/api/v1/message/subscriptions', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM message_subscriptions WHERE 1=1 ${tc.sql} ORDER BY updated_at DESC LIMIT 100`).all(...tc.args);
    ok(res, rows.map(r => ({ ...camel(r), unsubscribed: !!r.unsubscribed })));
  });

  app.post('/api/v1/message/subscriptions/toggle', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const openid = String(b.openid || '').trim();
    const scene = String(b.scene || 'all').trim();
    if (!openid) return fail(res, '请提供用户 openid 或手机号标识');
    const unsub = b.unsubscribed ? 1 : 0;
    const weeklyLimit = Math.max(1, parseInt(b.weeklyLimit || '2', 10) || 2);
    const ex = db.prepare('SELECT id FROM message_subscriptions WHERE tenant_id=? AND openid=? AND scene=?').get(req.tid, openid, scene);
    if (ex) {
      db.prepare(`UPDATE message_subscriptions SET unsubscribed=?, weekly_limit=?, updated_at=datetime('now','+8 hours') WHERE id=?`).run(
        unsub, weeklyLimit, ex.id
      );
    } else {
      db.prepare(
        `INSERT INTO message_subscriptions (id,tenant_id,openid,scene,unsubscribed,weekly_limit) VALUES (?,?,?,?,?,?)`
      ).run(genId('msub_'), req.tid, openid, scene, unsub, weeklyLimit);
    }
    recordAudit(req, 'message_subscription_toggle', 'message_subscription', openid, `${unsub ? '退订' : '恢复订阅'}场景 ${scene}（周限 ${weeklyLimit} 条）`);
    ok(res, { openid, scene, unsubscribed: !!unsub, weeklyLimit });
  });
};