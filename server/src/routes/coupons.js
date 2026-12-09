'use strict';
/**
 * 优惠券营销领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function couponRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel } = ctx;

  // ==================== 优惠券营销（P2-2） ====================
  app.get('/api/v1/coupons', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM coupons WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`)
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/coupons', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const threshold = Number(b.threshold),
      amount = Number(b.amount);
    if (!name) return fail(res, '请填写优惠券名称');
    if (!Number.isFinite(threshold) || threshold < 0 || !Number.isFinite(amount) || amount < 0)
      return fail(res, '门槛与优惠金额必须是非负数字');
    if (b.type === 'discount' && (amount <= 0 || amount >= 1)) return fail(res, '折扣券折扣率需在 0 到 1 之间（如 0.85 表示 85 折）');
    const id = genId('cp_');
    db.prepare(
      `INSERT INTO coupons (id,tenant_id,name,type,threshold,amount,total,valid_from,valid_to,scope,scope_value,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'active')`
    ).run(
      id,
      req.tid,
      name,
      b.type === 'discount' ? 'discount' : 'full_reduce',
      threshold,
      amount,
      parseInt(b.total, 10) || 100,
      String(b.validFrom || ''),
      String(b.validTo || ''),
      String(b.scope || 'all'),
      String(b.scopeValue || '')
    );
    recordAudit(req, 'coupon_create', 'coupon', id, `${name}，门槛 ${threshold}，优惠 ${amount}`);
    ok(res, { id });
  });
  app.patch('/api/v1/coupons/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const c = db.prepare('SELECT * FROM coupons WHERE id=?').get(req.params.id);
    if (!c || (req.tid !== 'ALL' && c.tenant_id !== req.tid)) return fail(res, '优惠券不存在', 404);
    const b = req.body || {};
    db.prepare('UPDATE coupons SET name=?,threshold=?,amount=?,total=?,valid_from=?,valid_to=?,status=? WHERE id=?').run(
      b.name !== undefined ? String(b.name) : c.name,
      b.threshold !== undefined ? Number(b.threshold) : c.threshold,
      b.amount !== undefined ? Number(b.amount) : c.amount,
      b.total !== undefined ? parseInt(b.total, 10) || c.total : c.total,
      b.validFrom !== undefined ? String(b.validFrom) : c.valid_from,
      b.validTo !== undefined ? String(b.validTo) : c.valid_to,
      b.status || c.status,
      c.id
    );
    ok(res, { id: c.id });
  });
  app.get('/api/v1/mp/coupons', auth, (req, res) => {
    const tid = req.user.tenantId || String(req.headers['x-tenant-id'] || req.query.tenantId || 't_01');
    const uid = req.user.openid || (req.user.phone ? 'ph_' + req.user.phone : req.user.id);
    const list = db.prepare("SELECT * FROM coupons WHERE tenant_id=? AND status='active' ORDER BY threshold").all(tid);
    // claimed 保留为「已领取总数」，是否领过用独立字段，避免前端展示剩余张数时把布尔当数字
    ok(
      res,
      list.map(c => ({
        ...camel(c),
        claimedByMe: db.prepare('SELECT 1 FROM user_coupons WHERE coupon_id=? AND openid=?').get(c.id, uid) ? true : false
      }))
    );
  });
  app.post('/api/v1/mp/coupons/:id/claim', auth, (req, res) => {
    const tid = req.user.tenantId || String(req.headers['x-tenant-id'] || req.query.tenantId || 't_01');
    const uid = req.user.openid || (req.user.phone ? 'ph_' + req.user.phone : req.user.id);
    const c = db.prepare("SELECT * FROM coupons WHERE id=? AND tenant_id=? AND status='active'").get(req.params.id, tid);
    if (!c) return fail(res, '优惠券不存在', 404);
    if (db.prepare('SELECT 1 FROM user_coupons WHERE coupon_id=? AND openid=?').get(c.id, uid))
      return fail(res, '已领取该优惠券');
    const todayStr = fmt(new Date()).slice(0, 10);
    if (c.valid_to && todayStr > c.valid_to) return fail(res, '优惠券已过期');
    if (Number(c.claimed) >= Number(c.total)) return fail(res, '优惠券已领完');
    let okClaim = false;
    const tx = db.transaction(() => {
      const upd = db.prepare('UPDATE coupons SET claimed=claimed+1 WHERE id=? AND claimed < total').run(c.id);
      if (!upd.changes) return;
      db.prepare('INSERT INTO user_coupons (id,coupon_id,tenant_id,openid) VALUES (?,?,?,?)').run(
        genId('uc_'),
        c.id,
        c.tenant_id,
        uid
      );
      okClaim = true;
    });
    tx();
    if (!okClaim) return fail(res, '优惠券已领完');
    ok(res, { couponId: c.id });
  });
  app.get('/api/v1/mp/my-coupons', auth, (req, res) => {
    const uid = req.user.openid || (req.user.phone ? 'ph_' + req.user.phone : req.user.id);
    const list = db
      .prepare(
        `SELECT uc.*, c.name, c.type, c.threshold, c.amount, c.valid_from, c.valid_to
    FROM user_coupons uc JOIN coupons c ON c.id=uc.coupon_id
    WHERE uc.openid=? ORDER BY uc.claimed_at DESC`
      )
      .all(uid);
    ok(res, list.map(camel));
  });
};
