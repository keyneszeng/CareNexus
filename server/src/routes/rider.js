'use strict';
/**
 * 独立骑手端领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function riderRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    recordAudit,
    normalizeDeliveryMode,
    camel,
    orderScopeSql,
    orderPayload,
    locationName,
    pushMessage
  } = ctx;

  // ==================== 独立骑手端：接单 / 轨迹 / 送达 ====================
  app.get('/api/v1/rider/available-orders', auth, tenant, requireRole(R.RIDER), (req, res) => {
    const deptIds = db
      .prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?')
      .all(req.user.id)
      .map(r => r.department_id);
    const rows = db
      .prepare(
        `SELECT o.* FROM orders o WHERE o.tenant_id=? AND o.status='prepared'
    AND o.rider_id='' AND o.delivery_mode IN ('bed','delivery') ORDER BY o.created_at`
      )
      .all(req.user.tenantId);
    ok(res, rows.filter(o => !deptIds.length || deptIds.includes(o.department_id)).map(orderPayload));
  });
  app.post('/api/v1/orders/:id/accept', auth, tenant, requireRole(R.RIDER), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || o.tenant_id !== req.user.tenantId) return fail(res, '订单不存在', 404);
    if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，不可接单');
    if (o.status !== 'prepared' || o.rider_id) return fail(res, '当前订单不可接单');
    if (o.rider_source === 'third_party') return fail(res, '第三方配送订单不可由院内配送员抢单', 409);
    if (normalizeDeliveryMode(o.delivery_mode) !== 'bed') return fail(res, '仅配送到病床订单可由院内配送员接单', 409);
    const deptIds = db
      .prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?')
      .all(req.user.id)
      .map(r => r.department_id);
    if (deptIds.length && !deptIds.includes(o.department_id)) return fail(res, '不在您的管辖范围内', 403);
    const riderName = db.prepare('SELECT name FROM staff WHERE id=?').get(req.user.id)?.name || req.user.name || '配送员';
    let accepted = false;
    const tx = db.transaction(() => {
      const upd = db
        .prepare("UPDATE orders SET rider_id=?,status='assigned',accepted_at=? WHERE id=? AND status='prepared' AND rider_id=''")
        .run(req.user.id, fmt(new Date()), o.id);
      if (!upd.changes) return;
      db.prepare(`INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,location_name,note) VALUES (?,?,?,?,?)`).run(
        o.tenant_id,
        o.id,
        req.user.id,
        '配送员已接单',
        '接单'
      );
      accepted = true;
    });
    tx();
    if (!accepted) return fail(res, '订单已被其他配送员接单', 409);
    recordAudit(req, 'order_accept', 'order', o.id, `配送员 ${riderName} 抢单成功`);
    pushMessage('order_accepted', o, { riderName });
    ok(res, { id: o.id, status: 'assigned' });
  });
  app.post('/api/v1/orders/:id/track', auth, tenant, requireRole(R.RIDER), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND rider_id=?').get(req.params.id, req.user.id);
    if (!o) return fail(res, '订单不存在或不属于您', 404);
    const b = req.body || {};
    db.prepare(
      `INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,latitude,longitude,location_name,note)
    VALUES (?,?,?,?,?,?,?)`
    ).run(
      o.tenant_id,
      o.id,
      req.user.id,
      Number(b.latitude) || 0,
      Number(b.longitude) || 0,
      String(b.locationName || ''),
      String(b.note || '')
    );
    ok(res, { id: o.id });
  });
  app.get('/api/v1/orders/:id/tracks', auth, tenant, (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    const { sql, args } = orderScopeSql(req);
    const visible = db.prepare(`SELECT 1 x FROM orders o WHERE o.id=? ${sql}`).get(o.id, ...args);
    if (!visible) return fail(res, '无权限查看该订单轨迹', 403);
    ok(res, db.prepare('SELECT * FROM delivery_tracks WHERE order_id=? ORDER BY created_at').all(o.id).map(camel));
  });
};
