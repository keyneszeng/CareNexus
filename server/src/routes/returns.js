'use strict';
/**
 * 退货与原路退款领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function returnRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    scopeOf,
    recordAudit,
    invRefund,
    trackEvent,
    returnScopeSql,
    returnPayload,
    pushMessage
  } = ctx;

  // ================= 退货与原路退款 =================

  app.get('/api/v1/returns', auth, tenant, requireRole(...MANAGERS, R.USER), (req, res) => {
    const { sql, args } = returnScopeSql(req);
    ok(
      res,
      db
        .prepare(`SELECT r.* FROM returns r WHERE 1=1 ${sql} ORDER BY r.created_at DESC LIMIT 200`)
        .all(...args)
        .map(returnPayload)
    );
  });

  app.post('/api/v1/returns', auth, tenant, requireRole(...MANAGERS, R.USER), (req, res) => {
    const b = req.body || {};
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(b.orderId);
    if (!o) return fail(res, '订单不存在', 404);
    if (req.user.role === R.USER) {
      const own = req.user.openid ? o.openid === req.user.openid : o.contact_phone === req.user.phone;
      if (!own || o.tenant_id !== req.user.tenantId) return fail(res, '无权限申请该订单退货', 403);
    }
    if (req.tid !== 'ALL' && o.tenant_id !== req.tid) return fail(res, '订单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    if (db.prepare('SELECT 1 FROM returns WHERE order_id=?').get(o.id)) return fail(res, '该订单已提交过退货申请');
    if (!['delivered', 'completed'].includes(o.status)) return fail(res, '订单送达后才能申请退货');
    const item = db.prepare('SELECT * FROM order_items WHERE order_id=? AND product_id=?').get(o.id, b.productId);
    if (!item) return fail(res, '该订单不含此商品');
    const qty = parseInt(b.qty, 10);
    if (!Number.isInteger(qty) || qty <= 0 || qty > item.qty) return fail(res, '退货数量不正确');
    const reason = String(b.reason || '').trim();
    if (!reason) return fail(res, '请填写退货原因');
    const includeFee = b.includeDeliveryFee ? 1 : 0;
    let refundAmount = Number(item.price) * qty + (includeFee ? Number(o.delivery_fee) : 0);
    refundAmount = Math.min(Math.round(refundAmount * 100) / 100, Number(o.total_amount));
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const id = `RET${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${String(db.prepare('SELECT COUNT(*) c FROM returns').get().c + 1).padStart(3, '0')}`;
    db.prepare(
      `INSERT INTO returns (id,tenant_id,order_id,campus_id,department_id,bed_no,patient_name,contact_phone,product_id,product_name,qty,refund_amount,include_delivery_fee,reason,status,pay_channel,transaction_id,openid,out_refund_no,channel_refund_id,received_account,fail_reason,refunded_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,'','',?,'','',?)`
    ).run(
      id,
      o.tenant_id,
      o.id,
      o.campus_id,
      o.department_id,
      o.bed_no,
      o.patient_name,
      o.contact_phone,
      item.product_id,
      item.name,
      qty,
      refundAmount,
      includeFee,
      reason,
      o.pay_channel,
      o.transaction_id,
      o.openid || req.user.openid || '',
      o.received_account_hint || '微信零钱',
      fmt(new Date())
    );
    ok(res, { id, refundAmount });
  });

  app.post('/api/v1/returns/:id/approve', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
    if (r.status !== 'pending') return fail(res, '该退货单已处理');
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(r.department_id)) return fail(res, '无权限操作该退货单', 403);
    // 资金操作：必填审核原因 + 全量留痕（P0-6 / P0-5）
    const approveReason = String(req.body?.approveReason || '').trim();
    if (!approveReason) return fail(res, '请填写退款审核原因（必填）');
    const outRefundNo = 'RF' + Date.now();
    const tx = db.transaction(() => {
      db.prepare(
        "UPDATE returns SET status='refund_processing', out_refund_no=?, fail_reason='', approve_reason=?, approve_by=?, approved_at=? WHERE id=?"
      ).run(outRefundNo, approveReason, req.user.name || '', fmt(new Date()), r.id);
      // FR-PAY-004 / FR-INV-004：原路退款同时回补库存，并与退款单关联留痕
      if (r.product_id) {
        const p = db.prepare('SELECT merchant_id FROM products WHERE id=?').get(r.product_id) || {};
        invRefund(r.tenant_id, r.campus_id, r.product_id, p.merchant_id, r.qty, r.id);
      }
      db.prepare('UPDATE payment_transactions SET reconcile_note=? WHERE tenant_id=? AND order_id=?').run(
        `退款单 ${r.id} / ${outRefundNo}`,
        r.tenant_id,
        r.order_id
      );
    });
    tx();
    recordAudit(
      req,
      'refund_approve',
      'return',
      r.id,
      `同意退款 ${Number(r.refund_amount).toFixed(2)} 元；原因：${approveReason}；退款单号 ${outRefundNo}`,
      {
        before: { status: 'pending', stockBackfilled: false },
        after: { status: 'refund_processing', outRefundNo, stockBackfilled: !!r.product_id }
      }
    );
    trackEvent(r.tenant_id, 'refund', r.openid, { returnId: r.id, orderId: r.order_id, amount: Number(r.refund_amount), reason: r.reason });
    const refundOrder = db.prepare('SELECT * FROM orders WHERE id=?').get(r.order_id);
    if (refundOrder) pushMessage('refund_success', refundOrder, { amount: Number(r.refund_amount).toFixed(2) });
    ok(res, { id: r.id, status: 'refund_processing', outRefundNo });
  });

  app.post('/api/v1/returns/:id/reject', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
    if (r.status !== 'pending') return fail(res, '该退货单已处理');
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(r.department_id)) return fail(res, '无权限操作该退货单', 403);
    const rejectReason = String(req.body?.rejectReason || '').trim();
    db.prepare("UPDATE returns SET status='rejected', approve_reason=? WHERE id=?").run(rejectReason, r.id);
    recordAudit(req, 'refund_reject', 'return', r.id, `驳回退货申请 ${r.id}${rejectReason ? '；原因：' + rejectReason : ''}`);
    ok(res, { id: r.id, status: 'rejected' });
  });

  // 模拟支付渠道异步回调（演示用；生产由支付网关回调触发）
  app.post('/api/v1/returns/:id/callback-success', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(r.department_id)) return fail(res, '无权限操作该退货单', 403);
    if (r.status !== 'refund_processing') return fail(res, '当前状态不可接收渠道回调');
    db.prepare("UPDATE returns SET status='refund_succeeded', channel_refund_id=?, refunded_at=? WHERE id=?").run(
      '503' + Date.now(),
      fmt(new Date()),
      r.id
    );
    ok(res, { id: r.id, status: 'refund_succeeded' });
  });

  app.post('/api/v1/returns/:id/retry', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(r.department_id)) return fail(res, '无权限操作该退货单', 403);
    if (r.status !== 'refund_failed') return fail(res, '当前无需重试');
    db.prepare("UPDATE returns SET status='refund_processing', fail_reason='' WHERE id=?").run(r.id);
    ok(res, { id: r.id, status: 'refund_processing', outRefundNo: r.out_refund_no });
  });
};
