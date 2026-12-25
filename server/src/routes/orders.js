'use strict';
/**
 * 订单领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function orderRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    STAFF_ROLES,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    getTenantOrFail,
    calcDeliveryFee,
    bindPatientToDoctorFirstWins,
    normalizeBedNo,
    invRow,
    invAvailable,
    invLock,
    jsonArray,
    normalizeDeliveryMode,
    deliveryModeLabel,
    normalizeDeliveryModes,
    orderSeq,
    orderScopeSql,
    orderPayload,
    couponDiscount,
    emitOrderNotification,
    addOrderNotifClient,
    removeOrderNotifClient,
    jwt,
    SECRET,
    hasPerm,
    scopeOf,
    camel
  } = ctx;

  // ================= 订单履约实时通知（增量查询 + SSE 推送） =================
  app.get('/api/v1/orders/notifications', auth, tenant, requireRole(...STAFF_ROLES), (req, res) => {
    const u = req.user;
    const afterId = parseInt(req.query.afterId, 10) || 0;
    const limit = Math.min(parseInt(req.query.limit, 10) || 40, 200);
    const where = ['id > ?'];
    const args = [afterId];
    if (u.role === R.PLATFORM) {
      if (req.tid !== 'ALL') {
        where.push('tenant_id = ?');
        args.push(req.tid);
      }
    } else if (u.role === R.HOSPITAL) {
      where.push('tenant_id = ?');
      args.push(u.tenantId || '');
    } else if (u.role === R.OPS) {
      const sc = scopeOf(req);
      const deps = sc?.departmentIds || [];
      if (!deps.length) return ok(res, { items: [], latestId: afterId });
      where.push('tenant_id = ?');
      args.push(u.tenantId || '');
      where.push(`department_id IN (${deps.map(() => '?').join(',')})`);
      args.push(...deps);
    } else if (u.role === R.RIDER) {
      where.push('tenant_id = ? AND rider_id = ?');
      args.push(u.tenantId || '', u.id);
    } else {
      return fail(res, '无权限查看订单履约通知', 403);
    }
    const rows = db
      .prepare(`SELECT * FROM order_notifications WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`)
      .all(...args, limit)
      .map(r => ({ ...camel(r), totalAmount: Number(r.total_amount) || 0 }));
    const latestId = rows.length ? Math.max(afterId, ...rows.map(r => Number(r.id) || 0)) : afterId;
    ok(res, { items: rows, latestId });
  });

  app.get('/api/v1/orders/notifications/stream', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : String(req.query.token || '');
    if (!token) return res.status(401).json({ code: 401, message: '未登录', data: null });
    let u;
    try {
      u = jwt.verify(token, SECRET);
    } catch {
      return res.status(401).json({ code: 401, message: '登录已过期', data: null });
    }
    if (!STAFF_ROLES.includes(u.role)) return res.status(403).json({ code: 403, message: '无权限订阅订单通知', data: null });
    if (u.type === 'staff') {
      const s = db.prepare('SELECT status,role,tenant_id FROM staff WHERE id=?').get(u.id);
      if (!s || s.status !== 'active' || s.role !== u.role || s.tenant_id !== u.tenantId) {
        return res.status(401).json({ code: 401, message: '账号状态已变更，请重新登录', data: null });
      }
    }
    if ((u.role === R.HOSPITAL || u.role === R.OPS) && !hasPerm(u, 'orders', 'read')) {
      return res.status(403).json({ code: 403, message: '该模块读权限未下发（orders）', data: null });
    }
    const tid = u.role === R.PLATFORM ? String(req.headers['x-tenant-id'] || req.query.tenantId || 'ALL') : u.tenantId || '';
    const departmentIds = u.role === R.OPS
      ? db.prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?').all(u.id).map(r => r.department_id)
      : [];

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) m FROM order_notifications').get();
    res.write(`event: ready\ndata: ${JSON.stringify({ latestId: Number(maxRow?.m) || 0 })}\n\n`);

    const client = {
      res,
      userId: u.id,
      role: u.role,
      tenantId: u.tenantId || '',
      tid,
      departmentIds
    };
    addOrderNotifClient(client);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        removeOrderNotifClient(client);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      removeOrderNotifClient(client);
    });
  });

  // ================= 订单 =================

  app.get('/api/v1/orders', auth, tenant, requireRole(...STAFF_ROLES, R.USER), (req, res) => {
    if (req.user.role === R.USER && !req.tid) req.tid = req.user.tenantId;
    const { sql, args } = orderScopeSql(req);
    let list = db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${sql} ORDER BY o.created_at DESC LIMIT 300`).all(...args);
    const status = req.query.status;
    const q = String(req.query.keyword || '')
      .trim()
      .toLowerCase();
    if (status && status !== 'all') list = list.filter(o => o.status === status);
    if (q)
      list = list.filter(
        o =>
          o.id.toLowerCase().includes(q) ||
          (o.patient_name || '').toLowerCase().includes(q) ||
          (o.bed_no || '').toLowerCase().includes(q) ||
          (o.contact_phone || '').includes(q)
      );
    ok(res, list.map(orderPayload));
  });

  app.get('/api/v1/orders/:id', auth, tenant, requireRole(...STAFF_ROLES, R.USER), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return fail(res, '订单不存在', 404);
    const { sql, args } = orderScopeSql(req);
    const visible = db.prepare(`SELECT 1 x FROM orders o WHERE o.id=? ${sql}`).get(o.id, ...args);
    if (!visible) return fail(res, '无权限查看该订单', 403);
    ok(res, orderPayload(o));
  });

  app.post('/api/v1/orders', auth, tenant, (req, res) => {
    const b = req.body || {};
    const tid = req.user.role === R.PLATFORM ? b.tenantId || req.tid : req.user.tenantId || req.tid;
    if (!tid || tid === 'ALL') return fail(res, '请指定租户');
    const t = getTenantOrFail(tid);
    if (!t) return fail(res, '租户不存在', 404);
    // FR-TRD-002：幂等提交，重复点击不产生重复订单
    const idem = String(b.idempotencyKey || req.headers['idempotency-key'] || '').trim();
    if (idem) {
      const dup = db.prepare('SELECT * FROM orders WHERE tenant_id=? AND idempotency_key=?').get(tid, idem);
      if (dup)
        return ok(res, {
          id: dup.id,
          goodsAmount: dup.goods_amount,
          discount: dup.coupon_discount,
          deliveryFee: dup.delivery_fee,
          totalAmount: dup.total_amount,
          orderType: dup.order_type,
          serviceStatus: dup.service_status,
          duplicated: true
        });
    }
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, '购物车为空');
    for (const it of items) {
      if (!Number.isInteger(it.qty) || it.qty <= 0) return fail(res, '商品数量必须是正整数');
    }
    const rawMode = b.deliveryMode;
    const mode = rawMode === undefined || rawMode === '' ? 'bed' : normalizeDeliveryMode(rawMode);
    if (!mode) return fail(res, '配送方式无效（配送到病床/快递到家/到店自取）');
    const patientName = String(b.patientName || '').trim();
    const phone = String(b.contactPhone || '').trim();
    const bedRaw = String(b.bedNo || '').trim();
    const homeAddress = String(b.homeAddress || '').trim();
    const remark = String(b.remark || '').trim();
    if (!patientName || !phone) return fail(res, '请填写姓名与联系电话');
    if (patientName.length < 2 || patientName.length > 20) return fail(res, '收货人姓名需为 2–20 字符');
    if (!/^1\d{10}$/.test(phone)) return fail(res, '联系电话格式不正确');
    if (remark.length > 50) return fail(res, '备注不能超过 50 字');
    let bed = { ok: true, std: '居家配送' };
    if (mode === 'express') {
      // FR-PAT-004：出院后快递到家，填写家庭地址，不再要求病区床号
      if (homeAddress.length < 5) return fail(res, '请填写完整的出院居家收货地址（至少 5 字）');
    } else {
      if (!bedRaw) return fail(res, '请填写姓名、联系电话与床号');
      bed = normalizeBedNo(bedRaw);
      if (!bed.ok) return fail(res, bed.message);
    }
    const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(b.departmentId, tid);
    if (!dept) return fail(res, '配送病区无效');
    if (dept.status === 'disabled') return fail(res, '该病区已停用，请选择其他病区');
    const campusId = dept.campus_id;
    const campus = db.prepare('SELECT * FROM campuses WHERE id=?').get(campusId);
    const minOrderAmount = Number(campus?.min_order_amount) || 0;

    const ids = [...new Set(items.map(i => i.productId))];
    const ph = ids.map(() => '?').join(',');
    const prods = db.prepare(`SELECT * FROM products WHERE tenant_id=? AND status='on_sale' AND id IN (${ph})`).all(tid, ...ids);
    if (prods.length !== ids.length) return fail(res, '部分商品不存在或已下架');
    const audienceType = ['patient', 'family'].includes(String(b.audienceType || '')) ? String(b.audienceType) : 'patient';
    const restricted = !!(dept.is_icu || dept.is_isolation || /新生儿/.test(dept.name));
    const merged = new Map();
    for (const it of items) {
      const p = prods.find(x => x.id === it.productId);
      if (!p) return fail(res, '部分商品不存在或已下架');
      // 校验该商品是否上架到目标病区
      if (
        !db.prepare('SELECT 1 FROM product_listings WHERE product_id=? AND campus_id=? AND department_id=?').get(p.id, campusId, dept.id)
      ) {
        return fail(res, `【${p.name}】未上架到该病区`);
      }
      // FR-GDS-005 / FR-STF-002：院感限制优先于人工白名单；人群可见性按 audience_scope 过滤
      const cat = p.category_id ? db.prepare('SELECT infection_control FROM categories WHERE id=?').get(p.category_id) : null;
      const flags = jsonArray(cat?.infection_control);
      const blocked = flags.some(
        k => (!!dept.is_icu && k === 'icu') || (!!dept.is_isolation && k === 'isolation') || (/新生儿/.test(dept.name) && k === 'neonatal')
      );
      if (restricted && blocked) return fail(res, `【${p.name}】受院感限制，本病区暂不可配送`);
      const scopes = jsonArray(p.audience_scope);
      if (scopes.length && !scopes.includes(audienceType)) return fail(res, `【${p.name}】不对当前人群销售`);
      const supportModes = normalizeDeliveryModes(p.delivery_modes);
      if (!supportModes.includes(mode)) return fail(res, `【${p.name}】不支持${deliveryModeLabel(mode)}`);
      merged.set(p.id, (merged.get(p.id) || 0) + it.qty);
    }
    const allService = [...merged.keys()].every(pid => prods.find(x => x.id === pid)?.goods_type === 'service');
    for (const [pid, qty] of merged) {
      const p = prods.find(x => x.id === pid);
      // 服务包无库存，按名额 / 服务次数控制；实物按院区 × 店铺 × 仓库三维账校验可用量
      if (p.goods_type !== 'service') {
        const available = invAvailable(invRow(tid, campusId, p.id, p.merchant_id));
        if (available < qty) return fail(res, `【${p.name}】库存不足，仅剩 ${available} 件`);
      }
    }
    let goodsAmount = 0;
    const rows = [];
    for (const [pid, qty] of merged) {
      const p = prods.find(x => x.id === pid);
      goodsAmount += Number(p.price) * qty;
      rows.push({ pid, name: p.name, qty, price: Number(p.price), goodsType: p.goods_type, merchantId: p.merchant_id });
    }
    goodsAmount = Math.round(goodsAmount * 100) / 100;
    // 起送金额：按院区配置，未达不可下单（会员只保留这一项）
    if (mode !== 'pickup' && !allService && goodsAmount < minOrderAmount) {
      return fail(res, `未达起送金额 ${minOrderAmount.toFixed(2)} 元，还差 ${(minOrderAmount - goodsAmount).toFixed(2)} 元`);
    }
    // 优惠券：简版满减 / 折扣，不做拼团秒杀抽奖
    const couponId = String(b.couponId || '');
    let discount = 0,
      userCouponId = '',
      templateCouponId = '';
    if (couponId) {
      const uc = db.prepare("SELECT * FROM user_coupons WHERE id=? AND status='unused'").get(couponId);
      if (!uc || uc.tenant_id !== tid) return fail(res, '优惠券不可用');
      if (req.user.role === R.USER && uc.openid && uc.openid !== req.user.openid) return fail(res, '无权使用他人优惠券', 403);
      const c = db.prepare("SELECT * FROM coupons WHERE id=? AND tenant_id=? AND status='active'").get(uc.coupon_id, tid);
      if (!c) return fail(res, '优惠券不可用');
      const todayStr = fmt(new Date()).slice(0, 10);
      if ((c.valid_from && todayStr < c.valid_from) || (c.valid_to && todayStr > c.valid_to)) return fail(res, '优惠券不在有效期内');
      discount = couponDiscount(c, goodsAmount);
      if (!discount) return fail(res, '未达到优惠券使用门槛');
      userCouponId = uc.id;
      templateCouponId = uc.coupon_id;
    }
    const payableGoods = Math.max(0, Math.round((goodsAmount - discount) * 100) / 100);
    const deliveryFee = allService ? 0 : calcDeliveryFee(t, payableGoods, mode);
    const totalAmount = Math.round((payableGoods + deliveryFee) * 100) / 100;
    const orderType = allService ? 'service' : 'goods';
    const serviceStatus = allService ? 'pending_activate' : '';
    const merchantId = rows[0]?.merchantId || '';
    const id = orderSeq(tid);

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO orders
      (id,tenant_id,campus_id,department_id,bed_no,patient_name,contact_phone,delivery_mode,status,rider_id,
       pay_channel,transaction_id,received_account_hint,openid,pay_status,prepay_id,pay_time,
       goods_amount,delivery_fee,total_amount,dept_snapshot,bed_no_std,audience_type,
       merchant_id,coupon_id,coupon_discount,order_type,service_status,created_at)
      VALUES (?,?,?,?,?,?,?,?,'pending_payment','','','','',?, 'unpaid','','',?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        tid,
        campusId,
        dept.id,
        bed.std,
        patientName,
        phone,
        mode,
        req.user.openid || '',
        payableGoods,
        deliveryFee,
        totalAmount,
        dept.name,
        bed.std,
        audienceType,
        merchantId,
        couponId,
        discount,
        orderType,
        serviceStatus,
        fmt(new Date())
      );
      let effectiveDoctorId = '';
      const ordOpenid = req.user.openid || '';
      if (ordOpenid) {
        const patDoc = db.prepare('SELECT bound_doctor_id FROM patients WHERE openid=?').get(ordOpenid);
        if (patDoc && patDoc.bound_doctor_id) effectiveDoctorId = patDoc.bound_doctor_id;
      }
      if (!effectiveDoctorId && phone) {
        const patByPhone = db
          .prepare("SELECT bound_doctor_id FROM patients WHERE tenant_id=? AND phone=? AND bound_doctor_id!='' ORDER BY bound_doctor_at ASC LIMIT 1")
          .get(tid, phone);
        if (patByPhone && patByPhone.bound_doctor_id) effectiveDoctorId = patByPhone.bound_doctor_id;
      }
      if (!effectiveDoctorId && b.referralCode) {
        const bindRes = bindPatientToDoctorFirstWins({ openid: ordOpenid, phone, tenantId: tid, referralCode: b.referralCode });
        if (bindRes && bindRes.ok) effectiveDoctorId = bindRes.effectiveDoctorId || '';
      }
      db.prepare('UPDATE orders SET idempotency_key=?,remark=?,home_address=?,locked_at=?,doctor_id=? WHERE id=?').run(idem, remark, homeAddress, fmt(new Date()), effectiveDoctorId, id);
      if (userCouponId) {
        db.prepare("UPDATE user_coupons SET status='used',used_at=?,order_id=? WHERE id=?").run(fmt(new Date()), id, userCouponId);
        db.prepare('UPDATE coupons SET used=used+1 WHERE id=?').run(templateCouponId);
      }
      const ins = db.prepare('INSERT INTO order_items (order_id,product_id,name,qty,price) VALUES (?,?,?,?,?)');
      rows.forEach(r => {
        ins.run(id, r.pid, r.name, r.qty, r.price);
        if (r.goodsType === 'service') {
          // 服务类商品无库存，按名额/次数控制（评审文档 12）
          db.prepare('UPDATE products SET sold_count=sold_count+? WHERE id=?').run(r.qty, r.pid);
        } else {
          // FR-INV-002：提交订单只预占库存，支付成功才转已售
          const p = prods.find(x => x.id === r.pid);
          if (!invLock(tid, campusId, r.pid, p.merchant_id, r.qty, id, req.user.name || 'system')) {
            throw new Error(`【${p.name}】库存预占失败`);
          }
        }
      });

      // 首次下单的个人信息自动沉淀到患者档案，后续订单自动带出
      if (req.user.openid) {
        db.prepare(
          `INSERT INTO patients
        (openid,tenant_id,nickname,patient_name,phone,bed_no,department_id,campus_id,last_login_at)
        VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(openid) DO UPDATE SET
          tenant_id=excluded.tenant_id,
          patient_name=excluded.patient_name,
          phone=excluded.phone,
          bed_no=excluded.bed_no,
          department_id=excluded.department_id,
          campus_id=excluded.campus_id,
          last_login_at=excluded.last_login_at`
        ).run(req.user.openid, tid, req.user.name || '', patientName, phone, bed.std, dept.id, campusId, fmt(new Date()));
      }
    });
    tx();
    emitOrderNotification(id, 'order_created', {
      fromStatus: '',
      toStatus: 'pending_payment',
      title: '新订单下单成功',
      message: `${patientName}（${dept.name} ${bed.std || ''}）提交新订单，金额 ¥${totalAmount.toFixed(2)}，待支付`,
      actorName: patientName || req.user.name || ''
    });
    ok(res, { id, goodsAmount: payableGoods, discount, deliveryFee, totalAmount, orderType, serviceStatus });
  });
};
