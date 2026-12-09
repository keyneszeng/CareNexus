'use strict';
/**
 * 服务包履约领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function serviceOrderRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel, orderPayload, pushMessage } =
    ctx;

  // ==================== 服务包履约：开通 / 预约 / 随访 / 协议 ====================
  const SERVICE_FLOW = ['pending_payment', 'pending_activate', 'pending_booking', 'in_service', 'completed'];
  app.get('/api/v1/service/orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const list = db
      .prepare(`SELECT o.* FROM orders o WHERE 1=1 ${tc.sql} AND o.order_type='service' ORDER BY o.created_at DESC`)
      .all(...tc.args);
    ok(
      res,
      list.map(o => ({
        ...orderPayload(o),
        bookings: db.prepare('SELECT * FROM service_bookings WHERE order_id=?').all(o.id).map(camel),
        visitCount: db.prepare('SELECT COUNT(*) c FROM service_visits WHERE order_id=?').get(o.id).c,
        agreementSigned: !!db.prepare('SELECT 1 FROM service_agreements WHERE order_id=? AND signed_at<>?').get(o.id, '')
      }))
    );
  });
  app.post('/api/v1/service/orders/:id/activate', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND order_type='service' AND pay_status='paid'").get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '服务订单不存在或未支付', 404);
    if (o.service_status !== 'pending_activate') return fail(res, '当前状态不可开通');
    db.prepare("UPDATE orders SET service_status='pending_booking' WHERE id=?").run(o.id);
    recordAudit(req, 'service_activate', 'order', o.id, `服务订单 ${o.id} 已开通`);
    pushMessage('order_accepted', o, { riderName: '服务专员' });
    ok(res, { id: o.id, serviceStatus: 'pending_booking' });
  });
  app.get('/api/v1/service/bookings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(
          `SELECT b.*, o.patient_name, o.contact_phone, o.bed_no FROM service_bookings b
    JOIN orders o ON o.id=b.order_id WHERE 1=1 ${tc.sql.replace(/tenant_id/g, 'b.tenant_id')} ORDER BY b.service_date`
        )
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/service/bookings', auth, tenant, requireRole(...MANAGERS, R.USER), (req, res) => {
    const b = req.body || {};
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND order_type='service'").get(b.orderId);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '服务订单不存在', 404);
    if (o.pay_status !== 'paid') return fail(res, '服务订单尚未支付，不可预约');
    if (req.user.role === R.USER && o.openid !== req.user.openid) return fail(res, '无权限预约该订单', 403);
    if (!b.serviceDate || !b.serviceTime) return fail(res, '请选择服务日期与时间');
    const id = genId('bk_');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO service_bookings (id,tenant_id,order_id,openid,service_date,service_time,staff_name,address,note)
      VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        o.tenant_id,
        o.id,
        o.openid,
        String(b.serviceDate),
        String(b.serviceTime),
        String(b.staffName || ''),
        String(b.address || ''),
        String(b.note || '')
      );
      db.prepare("UPDATE orders SET service_status='in_service' WHERE id=?").run(o.id);
    });
    tx();
    ok(res, { id });
  });
  app.patch('/api/v1/service/bookings/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const bk = db.prepare('SELECT * FROM service_bookings WHERE id=?').get(req.params.id);
    if (!bk || (req.tid !== 'ALL' && bk.tenant_id !== req.tid)) return fail(res, '预约不存在', 404);
    db.prepare('UPDATE service_bookings SET staff_name=?,status=?,note=? WHERE id=?').run(
      req.body?.staffName !== undefined ? String(req.body.staffName) : bk.staff_name,
      req.body?.status || bk.status,
      req.body?.note !== undefined ? String(req.body.note) : bk.note,
      bk.id
    );
    ok(res, { id: bk.id });
  });
  app.get('/api/v1/service/visits', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM service_visits WHERE 1=1 ${tc.sql} ORDER BY visit_date DESC`)
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/service/visits', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND tenant_id=? AND order_type='service'").get(b.orderId, req.tid);
    if (!o) return fail(res, '服务订单不存在', 404);
    const content = String(b.content || '').trim();
    if (!content) return fail(res, '请填写随访记录');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO service_visits (tenant_id,order_id,booking_id,visit_date,content,staff_name,next_plan)
      VALUES (?,?,?,?,?,?,?)`
      ).run(
        req.tid,
        o.id,
        String(b.bookingId || ''),
        String(b.visitDate || fmt(new Date()).slice(0, 10)),
        content,
        req.user.name || '',
        String(b.nextPlan || '')
      );
      if (b.complete) db.prepare("UPDATE orders SET service_status='completed', status='completed' WHERE id=?").run(o.id);
    });
    tx();
    recordAudit(req, 'service_visit', 'order', o.id, `新增随访记录${b.complete ? '，服务已完成' : ''}`);
    ok(res, { orderId: o.id });
  });
  app.post('/api/v1/service/agreements', auth, tenant, requireRole(...MANAGERS, R.USER), (req, res) => {
    const b = req.body || {};
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND order_type='service'").get(b.orderId);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '服务订单不存在', 404);
    if (req.user.role === R.USER && o.openid !== req.user.openid) return fail(res, '无权限签署该协议', 403);
    const text = String(b.agreementText || '本人已知悉：本服务包为健康管理服务，不替代诊疗；服务按约定次数与周期提供。');
    db.prepare(
      `INSERT INTO service_agreements (id,tenant_id,order_id,openid,agreement_text,signed_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`
    ).run(genId('sa_'), o.tenant_id, o.id, o.openid, text, fmt(new Date()));
    ok(res, { orderId: o.id, signedAt: fmt(new Date()) });
  });
  app.get('/api/v1/mp/service/orders', auth, (req, res) => {
    const tid = req.user.tenantId || String(req.headers['x-tenant-id'] || req.query.tenantId || 't_01');
    const uid = req.user.openid || (req.user.phone ? 'ph_' + req.user.phone : req.user.id);
    const list = db
      .prepare(`SELECT * FROM orders WHERE tenant_id=? AND (openid=? OR contact_phone=?) AND order_type='service' ORDER BY created_at DESC`)
      .all(tid, uid, req.user.phone || '');
    ok(
      res,
      list.map(o => ({
        ...orderPayload(o),
        bookings: db.prepare('SELECT * FROM service_bookings WHERE order_id=?').all(o.id).map(camel),
        visits: db.prepare('SELECT * FROM service_visits WHERE order_id=? ORDER BY visit_date').all(o.id).map(camel),
        agreement: db.prepare('SELECT signed_at FROM service_agreements WHERE order_id=?').get(o.id) || null
      }))
    );
  });
  app.get('/api/v1/mp/service/visits', auth, (req, res) => {
    const tid = req.user.tenantId || String(req.headers['x-tenant-id'] || req.query.tenantId || 't_01');
    const uid = req.user.openid || (req.user.phone ? 'ph_' + req.user.phone : req.user.id);
    ok(
      res,
      db
        .prepare(
          `SELECT v.* FROM service_visits v JOIN orders o ON o.id=v.order_id
    WHERE o.tenant_id=? AND (o.openid=? OR o.contact_phone=?) ORDER BY v.visit_date DESC`
        )
        .all(tid, uid, req.user.phone || '')
        .map(camel)
    );
  });
};
