'use strict';
/**
 * 支付领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
const { DEMO_MODE, PRODUCTION } = require('../config');

module.exports = function paymentRoutes(app, ctx) {
  const {
    db,
    fmt,
    crypto,
    WXPAY,
    WXPAY_ENABLED,
    wxSign,
    wxAuthHeader,
    decryptNotifyResource,
    verifyNotifySignature,
    R,
    MANAGERS,
    STAFF_ROLES,
    ORDER_FLOW,
    ok,
    fail,
    auth,
    hasPerm,
    requireRole,
    tenant,
    scopeOf,
    getTenantOrFail,
    PAYMENT_ADAPTERS,
    PAY_CHANNEL_LABEL,
    recordAudit,
    emitOrderNotification,
    invRelease,
    invSell,
    payTxWrite,
    trackEvent,
    closeExpiredOrders,
    normalizeDeliveryMode,
    locationName,
    pushMessage
  } = ctx;

  // ================= 支付 =================
  function canPayOrder(req, o) {
    if (req.user.role === R.USER) {
      const own = req.user.openid ? o.openid === req.user.openid : o.contact_phone === req.user.phone;
      return own && o.tenant_id === req.user.tenantId;
    }
    if (req.user.role === R.RIDER) return false;
    if ((req.user.role === R.HOSPITAL || req.user.role === R.OPS) && !hasPerm(req.user, 'orders', 'write')) return false;
    if (req.user.role === R.OPS) {
      const sc = scopeOf(req);
      if (!sc || !sc.departmentIds.includes(o.department_id)) return false;
    }
    return req.tid === 'ALL' || o.tenant_id === req.tid;
  }

  // 发起支付：真实模式调微信 JSAPI 统一下单并返回 requestPayment 参数；未配置凭据时返回演示模式
  app.post('/api/v1/orders/:id/pay', auth, tenant, async (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (!canPayOrder(req, o)) return fail(res, '无权限支付该订单', 403);
    if (o.pay_status === 'paid') return fail(res, '该订单已支付');
    if (o.status !== 'pending_payment') return fail(res, '当前订单状态不可支付');

    // 支付渠道收敛：仅微信 + 支付宝可用，其余仅保留适配器接口
    const channel = String(req.body?.payChannel || 'wechat');
    const adapter = PAYMENT_ADAPTERS[channel];
    if (!adapter || !adapter.enabled) {
      return fail(res, `支付渠道【${channel}】本期未开放；仅支持微信支付与支付宝`);
    }
    db.prepare('UPDATE orders SET pay_channel=? WHERE id=?').run(PAY_CHANNEL_LABEL[channel], o.id);

    const t = getTenantOrFail(o.tenant_id);
    const totalFen = Math.round(Number(o.total_amount) * 100);
    if (totalFen <= 0) return fail(res, '订单金额无效');

    if (!WXPAY_ENABLED) {
      if (PRODUCTION) return fail(res, '支付商户凭据未配置，支付功能暂不可用', 503);
      return ok(res, {
        mode: 'demo',
        channel,
        orderId: o.id,
        amountFen: totalFen,
        message: `${adapter.label}未配置商户凭据，当前为演示模式`
      });
    }
    if (channel !== 'wechat') {
      return fail(res, '支付宝适配器已预留，尚未配置商户凭据', 501);
    }

    const openid = o.openid || req.user.openid || '';
    if (!openid) return fail(res, '缺少支付用户 openid');

    const body = JSON.stringify({
      appid: WXPAY.appid,
      mchid: WXPAY.mchid,
      description: `${t ? t.name : '院内商城'}订单 ${o.id}`,
      out_trade_no: o.id,
      notify_url: WXPAY.notifyUrl,
      amount: { total: totalFen, currency: 'CNY' },
      payer: { openid }
    });

    try {
      const r = await fetch('https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: wxAuthHeader('POST', '/v3/pay/transactions/jsapi', body),
          'User-Agent': 'saas-mall/1.0'
        },
        body
      });
      const j = await r.json();
      if (!r.ok || !j.prepay_id) {
        return fail(res, '微信下单失败：' + (j.message || j.code || r.status), 502);
      }
      db.prepare('UPDATE orders SET prepay_id=? WHERE id=?').run(j.prepay_id, o.id);
      const timeStamp = Math.floor(Date.now() / 1000).toString();
      const nonceStr = crypto.randomBytes(16).toString('hex');
      const pkg = 'prepay_id=' + j.prepay_id;
      const paySign = wxSign(`${WXPAY.appid}\n${timeStamp}\n${nonceStr}\n${pkg}\n`);
      ok(res, {
        mode: 'wechat',
        orderId: o.id,
        amountFen: totalFen,
        payParams: { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign }
      });
    } catch (e) {
      console.error('wxpay unifiedorder error:', e);
      return fail(res, '微信支付接口调用失败', 500);
    }
  });

  // 演示模式确认支付（仅在 DEMO_MODE 下可用；生产环境永久禁用，防止绕过支付）
  function resolveOrderDoctorRate(order) {
    if (!order || !order.doctor_id) return null;
    const dp = db.prepare('SELECT commission_rate FROM doctor_profiles WHERE staff_id=?').get(order.doctor_id);
    if (!dp) return null;
    const r = Number(dp.commission_rate);
    return Number.isFinite(r) ? Math.round(r * 100) / 100 : null;
  }

  app.post('/api/v1/orders/:id/pay-confirm', auth, tenant, (req, res) => {
    if (PRODUCTION || WXPAY_ENABLED) return fail(res, '已启用真实微信支付或生产模式，禁止模拟支付', 403);
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (!canPayOrder(req, o)) return fail(res, '无权限支付该订单', 403);
    if (o.pay_status === 'paid') return fail(res, '该订单已支付');
    if (o.status !== 'pending_payment') return fail(res, '当前订单状态不可支付');
    // 与定时关单竞态：超时订单即使尚未被扫描到，也不允许再支付
    const expireAt = db.prepare("SELECT datetime('now','+8 hours','-15 minutes') t").get().t;
    if (String(o.created_at) <= String(expireAt)) {
      closeExpiredOrders();
      const cur = db.prepare('SELECT status FROM orders WHERE id=?').get(o.id);
      return fail(res, cur?.status === 'cancelled' ? '订单已超时关闭，请重新下单' : '订单已超时，不可支付', 409);
    }
    const isAlipay = String(o.pay_channel || '').includes('支付宝');
    const channel = isAlipay ? 'alipay' : 'wechat';
    const channelLabel = isAlipay ? '支付宝（演示模式）' : '微信支付（演示模式）';
    const paidStatus = o.order_type === 'service' ? 'pending_activate' : 'pending_print';
    const txn = 'DEMO' + Date.now();
    const rateSnapshot = resolveOrderDoctorRate(o);
    db.transaction(() => {
      db.prepare("UPDATE orders SET pay_status='paid', pay_time=?, status=?, transaction_id=?, pay_channel=?, commission_rate_snapshot=? WHERE id=?").run(
        fmt(new Date()),
        paidStatus,
        txn,
        channelLabel,
        rateSnapshot,
        o.id
      );
      const items = db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id);
      items.forEach(it => {
        const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
        if (p.goods_type !== 'service') invSell(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id);
      });
      payTxWrite({ ...o, transaction_id: txn }, channel, 'success', txn, o.total_amount);
    })();
    const paid = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
    pushMessage('order_created', paid);
    emitOrderNotification(paid, 'order_paid', {
      fromStatus: 'pending_payment',
      toStatus: paidStatus,
      title: paidStatus === 'pending_activate' ? '服务订单支付成功 · 待激活' : '订单支付成功 · 待打单',
      message: `${paid.patient_name || '患者'}已支付 ¥${Number(paid.total_amount).toFixed(2)}（${channelLabel}），请及时处理`,
      actorName: req.user.name || paid.patient_name || ''
    });
    trackEvent(o.tenant_id, 'payment_success', o.openid, {
      orderId: o.id,
      channel,
      amount: Number(o.total_amount),
      costMs: Date.now() - new Date(o.created_at).getTime()
    });
    ok(res, { id: o.id, payStatus: 'paid', status: paidStatus });
  });

  // 取消未支付订单并回补库存
  app.post('/api/v1/orders/:id/cancel', auth, tenant, (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (!canPayOrder(req, o)) return fail(res, '无权限操作该订单', 403);
    if (o.pay_status === 'paid') return fail(res, '已支付订单不可取消，请申请退货');
    if (o.status !== 'pending_payment') return fail(res, '当前订单状态不可取消');
    const tx = db.transaction(() => {
      db.prepare("UPDATE orders SET status='cancelled', auto_closed_at=? WHERE id=?").run(fmt(new Date()), o.id);
      if (o.coupon_id) {
        const uc = db.prepare("SELECT id,coupon_id FROM user_coupons WHERE id=? AND order_id=? AND status='used'").get(o.coupon_id, o.id);
        if (uc) {
          db.prepare("UPDATE user_coupons SET status='unused',used_at='',order_id='' WHERE id=?").run(uc.id);
          db.prepare('UPDATE coupons SET used=MAX(0,used-1) WHERE id=?').run(uc.coupon_id);
        }
      }
      const items = db.prepare('SELECT product_id, qty FROM order_items WHERE order_id=?').all(o.id);
      items.forEach(it => {
        const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
        if (p.goods_type === 'service')
          db.prepare('UPDATE products SET sold_count=MAX(0,sold_count-?) WHERE id=?').run(it.qty, it.product_id);
        else invRelease(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id, req.user.name || 'system');
      });
      payTxWrite(o, String(o.pay_channel || '').includes('支付宝') ? 'alipay' : 'wechat', 'closed', '', o.total_amount);
    });
    tx();
    emitOrderNotification(o, 'order_cancelled', {
      fromStatus: 'pending_payment',
      toStatus: 'cancelled',
      title: '订单已取消',
      message: `订单 ${o.id}（${o.patient_name || '患者'}）已取消并释放预占库存`,
      actorName: req.user.name || o.patient_name || ''
    });
    ok(res, { id: o.id, status: 'cancelled' });
  });

  // 微信支付异步回调：验签 + 解密 + 幂等更新
  app.post('/api/v1/payments/notify', (req, res) => {
    const raw = req.rawBody || '';
    if (!WXPAY.platformPublicKey && !DEMO_MODE) {
      // 生产环境缺少微信平台公钥时一律拒绝，绝不接受未验签的支付回调
      return res.status(401).json({ code: 'FAIL', message: '未配置微信平台公钥，拒绝未验签回调' });
    }
    if (WXPAY.platformPublicKey) {
      const ok2 = verifyNotifySignature(
        req.headers['wechatpay-timestamp'],
        req.headers['wechatpay-nonce'],
        raw,
        req.headers['wechatpay-signature']
      );
      if (!ok2) return res.status(401).json({ code: 'FAIL', message: '签名验证失败' });
    }
    let payload;
    try {
      payload = decryptNotifyResource(req.body.resource);
    } catch (e) {
      return res.status(400).json({ code: 'FAIL', message: '报文解密失败' });
    }
    if (payload && payload.trade_state === 'SUCCESS') {
      const o = db.prepare('SELECT * FROM orders WHERE id=?').get(payload.out_trade_no);
      // 幂等：重复回调不重复改状态、不重复转库存
      if (o && o.pay_status !== 'paid') {
        const paidStatus = o.order_type === 'service' ? 'pending_activate' : 'pending_print';
        const rateSnapshot = resolveOrderDoctorRate(o);
        db.transaction(() => {
          db.prepare(
            "UPDATE orders SET pay_status='paid', pay_time=?, status=?, transaction_id=?, pay_channel=?, commission_rate_snapshot=? WHERE id=? AND pay_status<>'paid'"
          ).run(fmt(new Date()), paidStatus, payload.transaction_id || '', '微信支付', rateSnapshot, o.id);
          const items = db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id);
          items.forEach(it => {
            const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
            if (p.goods_type !== 'service') invSell(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id);
          });
          payTxWrite(
            { ...o, transaction_id: payload.transaction_id || o.id },
            'wechat',
            'success',
            payload.transaction_id || '',
            o.total_amount
          );
        })();
        const paid = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
        pushMessage('order_created', paid);
        emitOrderNotification(paid, 'order_paid', {
          fromStatus: 'pending_payment',
          toStatus: paidStatus,
          title: paidStatus === 'pending_activate' ? '服务订单支付成功 · 待激活' : '订单支付成功 · 待打单',
          message: `${paid.patient_name || '患者'}微信支付 ¥${Number(paid.total_amount).toFixed(2)} 到账，请及时处理`,
          actorName: '微信支付回调'
        });
        trackEvent(o.tenant_id, 'payment_success', o.openid, { orderId: o.id, channel: 'wechat', amount: Number(o.total_amount) });
      }
    }
    res.json({ code: 'SUCCESS', message: '成功' });
  });

  app.post('/api/v1/orders/:id/advance', auth, tenant, requireRole(...STAFF_ROLES), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，无法履约');
    const next = String(req.body?.nextStatus || '');
    const curIdx = ORDER_FLOW.indexOf(o.status),
      nextIdx = ORDER_FLOW.indexOf(next);
    if (nextIdx === -1) return fail(res, '目标状态无效');
    if (nextIdx !== curIdx + 1) return fail(res, `请按履约顺序操作，当前状态：${o.status}`);
    if (next === 'assigned') return fail(res, '请通过指派配送员接口进入该状态');
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    // 配送员只能推进自己负责的订单，且仅限取货配送与送达环节
    if (req.user.role === R.RIDER) {
      if (o.rider_id !== req.user.id) return fail(res, '不是你的配送任务', 403);
      if (!['delivering', 'delivered'].includes(next)) return fail(res, '配送员无权推进该状态', 403);
    }
    if (next === 'delivering' && !o.rider_id) return fail(res, '尚未指派配送员');
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(next, o.id);
    if (next === 'delivered') {
      db.prepare('UPDATE orders SET delivered_at=? WHERE id=?').run(fmt(new Date()), o.id);
      db.prepare(`INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,location_name,note) VALUES (?,?,?,?,?)`).run(
        o.tenant_id,
        o.id,
        o.rider_id || '',
        '已送达病区',
        '送达确认'
      );
      recordAudit(req, 'order_delivered', 'order', o.id, `订单送达 ${o.bed_no || ''}，配送员 ${o.rider_id || 'system'}`, {
        before: { status: o.status },
        after: { status: next }
      });
      pushMessage('order_delivered', o);
    }
    const advEventMap = {
      printed: ['order_printed', '已打单 · 待配货', `订单 ${o.id} 已进入待配货环节`],
      prepared: ['order_prepared', '配货完成 · 待指派', `订单 ${o.id} 已配货完成，等待指派配送员`],
      delivering: ['order_delivering', '配送员已取货 · 配送中', `订单 ${o.id} 正在送往 ${o.dept_snapshot || ''} ${o.bed_no || ''}`],
      delivered: ['order_delivered', '订单已送达', `订单 ${o.id} 已送达 ${o.dept_snapshot || ''} ${o.bed_no || ''}`],
      completed: ['order_completed', '订单已完成 · 履约结束', `订单 ${o.id} 履约已全部完成`]
    };
    const advMeta = advEventMap[next];
    if (advMeta) {
      emitOrderNotification({ ...o, status: next }, advMeta[0], {
        fromStatus: o.status,
        toStatus: next,
        title: advMeta[1],
        message: advMeta[2],
        actorName: req.user.name || ''
      });
    }
    ok(res, { id: o.id, status: next });
  });

  app.post('/api/v1/orders/:id/print-and-advance', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，无法履约');
    // FR-TRD-004：首次打印流转到待配货；后续状态允许补打，但不再改状态
    const first = o.status === 'pending_print';
    const reprint = ['printed', 'prepared', 'assigned', 'delivering', 'delivered', 'completed'].includes(o.status);
    if (!first && !reprint) return fail(res, '当前订单状态不可打印配货单');
    if (first) db.prepare("UPDATE orders SET status='printed' WHERE id=?").run(o.id);
    const who = req.user.name || 'system';
    const at = fmt(new Date());
    recordAudit(
      req,
      first ? 'order_print' : 'order_reprint',
      'order',
      o.id,
      `${first ? '打印配货单' : '补打配货单'} ${o.id}，打印人 ${who}，时间 ${at}`,
      { before: { status: o.status }, after: { status: first ? 'printed' : o.status } }
    );
    if (first) {
      emitOrderNotification({ ...o, status: 'printed' }, 'order_printed', {
        fromStatus: o.status,
        toStatus: 'printed',
        title: '已打印配货单 · 待配货',
        message: `${who} 已打印配货单，进入配货环节`,
        actorName: who
      });
    }
    ok(res, { id: o.id, status: first ? 'printed' : o.status, reprinted: !first, printedBy: who, printedAt: at });
  });

  app.post('/api/v1/orders/:id/assign', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    if (o.rider_source === 'third_party') return fail(res, '第三方配送订单由外部系统指派，不可手动指派', 409);
    if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，无法履约');
    // FR-DLV-002：已指派 / 配送中可改派，必须填写原因并留痕
    const reassign = ['assigned', 'delivering'].includes(o.status);
    if (o.status !== 'prepared' && !reassign) return fail(res, '仅「配货完成·待指派」或已指派订单可指派配送员');
    if (normalizeDeliveryMode(o.delivery_mode) !== 'bed') return fail(res, '仅配送到病床订单可指派院内配送员');
    const reason = String(req.body?.reason || '').trim();
    if (reassign && !reason) return fail(res, '改派需填写原因');
    const riderId = String(req.body?.riderId || '');
    const rider = db
      .prepare("SELECT * FROM staff WHERE id=? AND tenant_id=? AND role='rider' AND status='active'")
      .get(riderId, o.tenant_id);
    if (!rider) return fail(res, '配送员不存在或已停用');
    if (rider.id === o.rider_id) return fail(res, '该订单已指派给此配送员');
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    const prevRider = o.rider_id;
    db.prepare("UPDATE orders SET rider_id=?, status='assigned' WHERE id=?").run(rider.id, o.id);
    recordAudit(
      req,
      reassign ? 'order_reassign' : 'order_assign',
      'order',
      o.id,
      reassign
        ? `改派 ${prevRider || '无'} → ${rider.name}（${rider.id}），原状态 ${o.status}，原因：${reason}`
        : `指派配送员 ${rider.name}（${rider.id}）`,
      { before: { riderId: prevRider, status: o.status }, after: { riderId: rider.id, status: 'assigned' } }
    );
    emitOrderNotification({ ...o, rider_id: rider.id, status: 'assigned' }, 'order_assigned', {
      fromStatus: o.status,
      toStatus: 'assigned',
      riderId: rider.id,
      title: reassign ? '订单已改派配送员' : '已指派配送员',
      message: reassign
        ? `已改派给配送员「${rider.name}」（原因：${reason}）`
        : `已指派配送员「${rider.name}」负责配送至 ${o.dept_snapshot || ''} ${o.bed_no || ''}`,
      actorName: req.user.name || ''
    });
    ok(res, { id: o.id, riderId: rider.id, riderName: rider.name, status: 'assigned', reassigned: reassign });
  });

  // FR-DLV 异常场景：配送员拒单，订单回到待指派并留痕
  app.post('/api/v1/orders/:id/reject', auth, tenant, (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (req.user.role !== R.RIDER || o.rider_id !== req.user.id) return fail(res, '不是你的配送任务', 403);
    if (!['assigned', 'delivering'].includes(o.status)) return fail(res, '当前状态不可拒单');
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return fail(res, '请填写拒单原因');
    db.prepare("UPDATE orders SET rider_id='', status='prepared' WHERE id=?").run(o.id);
    recordAudit(req, 'order_reject', 'order', o.id, `配送员 ${req.user.name || req.user.id} 拒单，原因：${reason}`, {
      before: { riderId: o.rider_id, status: o.status },
      after: { riderId: '', status: 'prepared' }
    });
    emitOrderNotification({ ...o, rider_id: '', status: 'prepared' }, 'order_rejected', {
      fromStatus: o.status,
      toStatus: 'prepared',
      riderId: o.rider_id,
      title: '配送员拒单 · 退回待指派',
      message: `配送员「${req.user.name || req.user.id}」拒单（原因：${reason}），请尽快重新指派`,
      actorName: req.user.name || ''
    });
    ok(res, { id: o.id, status: 'prepared', rejected: true });
  });

  app.get('/api/v1/orders/:id/print', auth, tenant, requireRole(...STAFF_ROLES), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    if (req.user.role === R.RIDER && o.rider_id !== req.user.id) return fail(res, '无权限查看该配货单', 403);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限查看该配货单', 403);
    const t = getTenantOrFail(o.tenant_id);
    ok(res, {
      brand: t ? t.name : '',
      orderNo: o.id,
      bedNo: o.bed_no,
      patientName: o.patient_name,
      contactPhone: o.contact_phone,
      location: locationName(o.tenant_id, o.campus_id, o.department_id),
      deliveryMode: o.delivery_mode,
      goodsAmount: Number(o.goods_amount),
      deliveryFee: Number(o.delivery_fee),
      totalAmount: Number(o.total_amount),
      createdAt: o.created_at,
      printTime: fmt(new Date()),
      items: db
        .prepare('SELECT name,qty,price FROM order_items WHERE order_id=?')
        .all(o.id)
        .map(i => ({ ...i, price: Number(i.price) }))
    });
  });

  app.get('/api/v1/riders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const list = db
      .prepare("SELECT id,name,phone FROM staff WHERE tenant_id=? AND role='rider' AND status='active'")
      .all(req.tid)
      .map(r => ({
        ...r,
        departmentIds: db
          .prepare('SELECT department_id d FROM staff_scopes WHERE staff_id=?')
          .all(r.id)
          .map(x => x.d)
      }));
    ok(res, list);
  });
};
