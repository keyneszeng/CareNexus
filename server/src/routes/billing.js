'use strict';
/**
 * 租户自助计费领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function billingRoutes(app, ctx) {
  const { db, fmt, R, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, jsonArray, camel } = ctx;

  // ==================== 租户自助计费（P2-4） ====================
  app.get('/api/v1/plans', auth, (req, res) => {
    ok(
      res,
      db
        .prepare("SELECT * FROM plans WHERE status='active' ORDER BY price_monthly")
        .all()
        .map(p => ({ ...camel(p), features: jsonArray(p.features) }))
    );
  });
  app.get('/api/v1/subscription', auth, tenant, (req, res) => {
    if (req.tid === 'ALL' || !req.tid) return fail(res, '请先选择具体租户');
    const sub = db
      .prepare(
        `SELECT s.*, p.name plan_name, p.price_monthly, p.features
    FROM tenant_subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.tenant_id=?`
      )
      .get(req.tid);
    if (!sub) return ok(res, null);
    const days = Math.ceil((new Date(sub.expire_at).getTime() - Date.now()) / 86400000);
    ok(res, { ...camel(sub), features: jsonArray(sub.features), daysLeft: days, expiring: days <= 30 });
  });
  app.post('/api/v1/subscription/subscribe', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL' || !req.tid) return fail(res, '请先选择具体租户');
    const p = db.prepare("SELECT * FROM plans WHERE id=? AND status='active'").get(req.body?.planId);
    if (!p) return fail(res, '套餐不存在', 404);
    const start = fmt(new Date()).slice(0, 10);
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    const expire = fmt(d).slice(0, 10);
    const tx = db.transaction(() => {
      const exists = db.prepare('SELECT 1 FROM tenant_subscriptions WHERE tenant_id=?').get(req.tid);
      if (exists) {
        db.prepare("UPDATE tenant_subscriptions SET plan_id=?,start_at=?,expire_at=?,status='active' WHERE tenant_id=?").run(
          p.id,
          start,
          expire,
          req.tid
        );
      } else {
        db.prepare(
          `INSERT INTO tenant_subscriptions (id,tenant_id,plan_id,start_at,expire_at,status,auto_renew)
        VALUES (?,?,?,?,?,'active',1)`
        ).run(genId('sub_'), req.tid, p.id, start, expire);
      }
      db.prepare(
        `INSERT INTO billing_records (id,tenant_id,subscription_id,amount,period,status,paid_at)
      VALUES (?,?,?,?,?,'paid',?)`
      ).run(genId('br_'), req.tid, p.id, Number(p.price_monthly), start.slice(0, 7), fmt(new Date()));
    });
    tx();
    recordAudit(req, 'subscription_change', 'tenant', req.tid, `订阅套餐 ${p.name}`);
    ok(res, { planId: p.id, expireAt: expire });
  });
  app.get('/api/v1/billing-records', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM billing_records WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`)
        .all(...tc.args)
        .map(camel)
    );
  });
};
