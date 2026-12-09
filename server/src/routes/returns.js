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
    emitOrderNotification,
    invRefund,
    trackEvent,
    returnScopeSql,
    returnPayload,
    pushMessage,
    tenantClause,
    locationName,
    genId,
    camel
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
    if (refundOrder) {
      pushMessage('refund_success', refundOrder, { amount: Number(r.refund_amount).toFixed(2) });
      emitOrderNotification(refundOrder, 'order_refund_approved', {
        fromStatus: refundOrder.status,
        toStatus: refundOrder.status,
        title: '退货审核通过 · 退款中',
        message: `已同意订单 ${r.order_id} 退款 ¥${Number(r.refund_amount).toFixed(2)}（原因：${approveReason}）`,
        actorName: req.user.name || ''
      });
    }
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
    const doneOrder = db.prepare('SELECT * FROM orders WHERE id=?').get(r.order_id);
    if (doneOrder) {
      emitOrderNotification(doneOrder, 'order_refunded', {
        fromStatus: doneOrder.status,
        toStatus: doneOrder.status,
        title: '售后退款成功',
        message: `订单 ${r.order_id} 退款 ¥${Number(r.refund_amount).toFixed(2)} 已原路退回`,
        actorName: req.user.name || '支付渠道回调'
      });
    }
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

  // ==================== 订单售后：用户申请开具发票 & 订单评价 ====================
  function canUserAccessOrder(req, o) {
    if (!o) return false;
    if (req.user.role === R.PLATFORM) return req.tid === 'ALL' || o.tenant_id === req.tid;
    if (req.user.role === R.HOSPITAL) return o.tenant_id === req.user.tenantId;
    if (req.user.role === R.OPS) {
      if (o.tenant_id !== req.user.tenantId) return false;
      const sc = scopeOf(req);
      return !sc || sc.departmentIds.includes(o.department_id);
    }
    if (req.user.role === R.USER) {
      if (req.user.openid && o.openid) return o.openid === req.user.openid;
      return !!req.user.phone && o.contact_phone === req.user.phone;
    }
    return false;
  }

  // 用户/管理员为订单申请开具电子发票（填写抬头、税号、接收邮箱）
  app.post('/api/v1/orders/:id/invoice', auth, tenant, (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (!canUserAccessOrder(req, o)) return fail(res, '无权限操作该订单', 403);
    if (o.pay_status !== 'paid') return fail(res, '仅已支付订单可申请开具发票');
    if (o.status === 'cancelled') return fail(res, '已取消订单不可申请开票');

    const b = req.body || {};
    const invoiceType = b.invoiceType === 'enterprise' ? 'enterprise' : 'personal';
    const title = String(b.title || '').trim();
    const taxNo = String(b.taxNo || '').trim();
    const email = String(b.email || '').trim();
    const remark = String(b.remark || '').trim().slice(0, 200);
    if (!title) return fail(res, '请填写发票抬头');
    if (invoiceType === 'enterprise' && !taxNo) return fail(res, '企业发票请填写纳税人识别号');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, '请填写正确的电子发票接收邮箱');

    const existing = db.prepare('SELECT * FROM order_invoices WHERE order_id=?').get(o.id);
    if (existing && existing.status === 'issued') {
      return fail(res, '该订单已开具发票，无需重复申请');
    }

    const now = fmt(new Date());
    const invId = existing ? existing.id : genId('inv_');
    const summaryJson = JSON.stringify({
      id: invId,
      invoiceType,
      title,
      taxNo,
      email,
      remark,
      status: 'pending',
      requestedAt: now
    });

    db.transaction(() => {
      if (existing) {
        db.prepare(
          `UPDATE order_invoices
           SET invoice_type=?,title=?,tax_no=?,email=?,remark=?,amount=?,status='pending',handle_note='',handled_by='',handled_at='',created_at=?
           WHERE id=?`
        ).run(invoiceType, title, taxNo, email, remark, Number(o.total_amount) || 0, now, invId);
      } else {
        db.prepare(
          `INSERT INTO order_invoices
          (id,tenant_id,campus_id,department_id,order_id,openid,patient_name,contact_phone,invoice_type,title,tax_no,email,remark,amount,status,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)`
        ).run(
          invId,
          o.tenant_id,
          o.campus_id || '',
          o.department_id || '',
          o.id,
          o.openid || req.user.openid || '',
          o.patient_name || req.user.name || '',
          o.contact_phone || req.user.phone || '',
          invoiceType,
          title,
          taxNo,
          email,
          remark,
          Number(o.total_amount) || 0,
          now
        );
      }
      db.prepare('UPDATE orders SET invoice_json=? WHERE id=?').run(summaryJson, o.id);
    })();

    recordAudit(req, 'order_invoice_request', 'invoice', invId, `订单 ${o.id} 申请开具${invoiceType === 'enterprise' ? '企业' : '个人'}发票（抬头：${title}，邮箱：${email}）`);
    emitOrderNotification(o, 'order_invoice_requested', {
      fromStatus: o.status,
      toStatus: o.status,
      title: '收到开票售后申请',
      message: `订单 ${o.id}（${o.patient_name || '患者'}）申请开具${invoiceType === 'enterprise' ? '企业' : '个人'}发票「${title}」，接收邮箱：${email}`,
      actorName: req.user.name || o.patient_name || ''
    });

    const saved = db.prepare('SELECT * FROM order_invoices WHERE id=?').get(invId);
    ok(res, { ...camel(saved), amount: Number(saved.amount) || 0 });
  });

  // 用户/管理员提交订单评价（1-5星 + 评价内容）
  app.post('/api/v1/orders/:id/review', auth, tenant, (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (!canUserAccessOrder(req, o)) return fail(res, '无权限评价该订单', 403);
    if (o.pay_status !== 'paid' || o.status === 'cancelled') return fail(res, '仅已支付订单可提交评价');

    const exists = db.prepare('SELECT id FROM order_reviews WHERE order_id=?').get(o.id);
    if (exists) return fail(res, '该订单已完成评价，请勿重复提交');

    const b = req.body || {};
    const rating = Math.min(5, Math.max(1, parseInt(b.rating, 10) || 5));
    const content = String(b.content || '').trim().slice(0, 500);
    if (!content) return fail(res, '请填写评价内容');

    const firstItem = db.prepare('SELECT product_id FROM order_items WHERE order_id=? LIMIT 1').get(o.id);
    const revId = genId('rev_');
    const now = fmt(new Date());
    db.prepare(
      `INSERT INTO order_reviews
      (id,tenant_id,order_id,product_id,openid,patient_name,department_id,rating,content,images_json,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?, 'published', ?)`
    ).run(
      revId,
      o.tenant_id,
      o.id,
      firstItem?.product_id || '',
      o.openid || req.user.openid || '',
      o.patient_name || req.user.name || '',
      o.department_id || '',
      rating,
      content,
      JSON.stringify(Array.isArray(b.images) ? b.images.slice(0, 6) : []),
      now
    );

    emitOrderNotification(o, 'order_reviewed', {
      fromStatus: o.status,
      toStatus: o.status,
      title: `收到 ${rating} 星订单评价`,
      message: `订单 ${o.id}（${o.patient_name || '患者'}）评价：${content.slice(0, 60)}`,
      actorName: req.user.name || o.patient_name || ''
    });

    const saved = db.prepare('SELECT * FROM order_reviews WHERE id=?').get(revId);
    ok(res, { ...camel(saved), rating: Number(saved.rating) || 5 });
  });

  // ==================== 平台/管理端：订单售后处理（开票处理 + 评价回复） ====================
  app.get('/api/v1/after-sales/invoices', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'i');
    let sql = `SELECT i.*, o.bed_no, o.status AS order_status, o.pay_time
               FROM order_invoices i LEFT JOIN orders o ON o.id=i.order_id
               WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    const sc = scopeOf(req);
    if (sc) {
      if (!sc.departmentIds.length) return ok(res, []);
      sql += ` AND i.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
      args.push(...sc.departmentIds);
    }
    if (req.query.status && ['pending', 'issued', 'rejected'].includes(String(req.query.status))) {
      sql += ' AND i.status=?';
      args.push(String(req.query.status));
    }
    const rows = db
      .prepare(sql + ' ORDER BY i.created_at DESC LIMIT 200')
      .all(...args)
      .map(r => ({
        ...camel(r),
        amount: Number(r.amount) || 0,
        location: locationName(r.tenant_id, r.campus_id, r.department_id)
      }));
    ok(res, rows);
  });

  app.post('/api/v1/after-sales/invoices/:id/handle', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const inv = db.prepare('SELECT * FROM order_invoices WHERE id=?').get(req.params.id);
    if (!inv || (req.tid !== 'ALL' && inv.tenant_id !== req.tid)) return fail(res, '开票申请不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(inv.department_id)) return fail(res, '无权限处理该开票申请', 403);
    if (inv.status !== 'pending') return fail(res, '该开票申请已处理');

    const b = req.body || {};
    const action = String(b.action || '').trim();
    if (!['issue', 'reject'].includes(action)) return fail(res, '无效的处理动作（仅支持 issue / reject）');

    const invoiceNo = String(b.invoiceNo || '').trim();
    const invoiceUrl = String(b.invoiceUrl || '').trim();
    const handleNote = String(b.handleNote || '').trim().slice(0, 300);
    if (action === 'issue' && !invoiceNo) return fail(res, '确认开票请填写发票号码');
    if (action === 'reject' && !handleNote) return fail(res, '驳回开票申请请填写驳回原因');

    const nextStatus = action === 'issue' ? 'issued' : 'rejected';
    const now = fmt(new Date());
    const handler = req.user.name || req.user.id || 'admin';
    const summaryJson = JSON.stringify({
      id: inv.id,
      invoiceType: inv.invoice_type,
      title: inv.title,
      taxNo: inv.tax_no,
      email: inv.email,
      status: nextStatus,
      invoiceNo,
      invoiceUrl,
      handleNote,
      handledBy: handler,
      handledAt: now
    });

    db.transaction(() => {
      db.prepare(
        `UPDATE order_invoices
         SET status=?,invoice_no=?,invoice_url=?,handle_note=?,handled_by=?,handled_at=?
         WHERE id=?`
      ).run(nextStatus, invoiceNo, invoiceUrl, handleNote, handler, now, inv.id);
      db.prepare('UPDATE orders SET invoice_json=? WHERE id=?').run(summaryJson, inv.order_id);
    })();

    recordAudit(
      req,
      action === 'issue' ? 'invoice_issue' : 'invoice_reject',
      'invoice',
      inv.id,
      action === 'issue'
        ? `订单 ${inv.order_id} 已开具电子发票（发票号：${invoiceNo}，发送至 ${inv.email}）`
        : `驳回订单 ${inv.order_id} 开票申请：${handleNote}`,
      { before: { status: inv.status }, after: { status: nextStatus, invoiceNo, handleNote } }
    );
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(inv.order_id);
    if (o) {
      emitOrderNotification(o, action === 'issue' ? 'order_invoice_issued' : 'order_invoice_rejected', {
        fromStatus: o.status,
        toStatus: o.status,
        title: action === 'issue' ? '电子发票已开具并发送' : '开票申请已驳回',
        message:
          action === 'issue'
            ? `订单 ${o.id} 电子发票（${invoiceNo}）已发送至 ${inv.email}`
            : `订单 ${o.id} 开票申请已驳回：${handleNote}`,
        actorName: handler
      });
    }
    const updated = db.prepare('SELECT * FROM order_invoices WHERE id=?').get(inv.id);
    ok(res, { ...camel(updated), amount: Number(updated.amount) || 0 });
  });

  app.get('/api/v1/after-sales/reviews', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'rv');
    let sql = `SELECT rv.*, o.bed_no, o.campus_id, o.total_amount, o.contact_phone
               FROM order_reviews rv LEFT JOIN orders o ON o.id=rv.order_id
               WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    const sc = scopeOf(req);
    if (sc) {
      if (!sc.departmentIds.length) return ok(res, []);
      sql += ` AND rv.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
      args.push(...sc.departmentIds);
    }
    const rows = db
      .prepare(sql + ' ORDER BY rv.created_at DESC LIMIT 200')
      .all(...args)
      .map(r => ({
        ...camel(r),
        rating: Number(r.rating) || 5,
        totalAmount: Number(r.total_amount) || 0,
        location: locationName(r.tenant_id, r.campus_id, r.department_id)
      }));
    ok(res, rows);
  });

  app.post('/api/v1/after-sales/reviews/:id/reply', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const rv = db.prepare('SELECT * FROM order_reviews WHERE id=?').get(req.params.id);
    if (!rv || (req.tid !== 'ALL' && rv.tenant_id !== req.tid)) return fail(res, '评价记录不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(rv.department_id)) return fail(res, '无权限处理该评价', 403);

    const b = req.body || {};
    const reply = b.reply !== undefined ? String(b.reply).trim().slice(0, 500) : rv.reply || '';
    const status = b.status && ['published', 'hidden'].includes(String(b.status)) ? String(b.status) : rv.status || 'published';
    const now = fmt(new Date());
    const handler = req.user.name || req.user.id || 'admin';

    db.prepare('UPDATE order_reviews SET reply=?,replied_by=?,replied_at=?,status=? WHERE id=?').run(
      reply,
      reply ? handler : rv.replied_by || '',
      reply ? now : rv.replied_at || '',
      status,
      rv.id
    );

    recordAudit(req, 'review_reply', 'review', rv.id, `处理订单 ${rv.order_id} 评价（状态：${status}${reply ? '，回复：' + reply.slice(0, 40) : ''}）`);
    const updated = db.prepare('SELECT * FROM order_reviews WHERE id=?').get(rv.id);
    ok(res, { ...camel(updated), rating: Number(updated.rating) || 5 });
  });
};
