'use strict';
/**
 * 外部配送系统对接领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function deliveryProviderRoutes(app, ctx) {
  const {
    db,
    fmt,
    ERROR_CODES,
    ERROR_MESSAGES,
    maskPhone,
    buildAuthHeaders,
    verifyCallback,
    requestWithRetry,
    deliveryCallbackNonces,
    deliveryLog,
    path,
    R,
    MANAGERS,
    STAFF_ROLES,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    scopeOf,
    tenantClause,
    genId,
    recordAudit,
    emitOrderNotification,
    camel,
    orderScopeSql,
    pushMessage
  } = ctx;

  // ==================== 外部配送系统对接 ====================
  function providerView(p, exposeKey = false) {
    const v = {
      id: p.id,
      tenantId: p.tenant_id,
      code: p.code,
      name: p.name,
      baseUrl: p.base_url,
      dispatchPath: p.dispatch_path,
      timeoutMs: Number(p.timeout_ms),
      retryMax: Number(p.retry_max),
      enabled: !!p.enabled,
      createdAt: p.created_at
    };
    if (exposeKey) v.appKey = p.app_key;
    return v;
  }
  function validProviderInput(b, partial = false) {
    if (!partial || b.code !== undefined) {
      if (
        !/^[A-Z0-9_-]{2,32}$/.test(
          String(b.code || '')
            .trim()
            .toUpperCase()
        )
      )
        return '服务方编码需为 2-32 位大写字母/数字/下划线/连字符';
    }
    if (!partial || b.name !== undefined) if (!String(b.name || '').trim()) return '服务方名称不能为空';
    if (!partial || b.baseUrl !== undefined) {
      const u = String(b.baseUrl || '')
        .trim()
        .replace(/\/+$/, '');
      if (!/^https?:\/\/[^\s]+$/i.test(u)) return 'baseUrl 必须是合法 http(s) 地址';
    }
    if (!partial || b.appKey !== undefined) if (String(b.appKey || '').trim().length < 4) return 'appKey 至少 4 位';
    if (!partial || b.appSecret !== undefined) if (String(b.appSecret || '').trim().length < 8) return 'appSecret 至少 8 位';
    if (b.dispatchPath !== undefined && !/^\/[^\s]*$/.test(String(b.dispatchPath))) return 'dispatchPath 必须以 / 开头';
    if (b.timeoutMs !== undefined && (!Number.isInteger(Number(b.timeoutMs)) || Number(b.timeoutMs) < 1000 || Number(b.timeoutMs) > 30000))
      return 'timeoutMs 需在 1000-30000 之间';
    if (b.retryMax !== undefined && (!Number.isInteger(Number(b.retryMax)) || Number(b.retryMax) < 0 || Number(b.retryMax) > 5))
      return 'retryMax 需在 0-5 之间';
    return '';
  }

  app.get('/api/v1/delivery/providers', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM delivery_providers WHERE 1=1 ${tc.sql} ORDER BY created_at`).all(...tc.args);
    ok(
      res,
      rows.map(p => providerView(p, true))
    );
  });
  app.post('/api/v1/delivery/providers', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const invalid = validProviderInput(b);
    if (invalid) return fail(res, invalid);
    const code = String(b.code).trim().toUpperCase();
    if (db.prepare('SELECT 1 FROM delivery_providers WHERE tenant_id=? AND code=?').get(req.tid, code))
      return fail(res, '服务方编码已存在');
    const id = genId('dp_');
    db.prepare(
      `INSERT INTO delivery_providers
    (id,tenant_id,code,name,base_url,app_key,app_secret,dispatch_path,timeout_ms,retry_max,enabled)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      req.tid,
      code,
      String(b.name).trim(),
      String(b.baseUrl).trim().replace(/\/+$/, ''),
      String(b.appKey).trim(),
      String(b.appSecret).trim(),
      String(b.dispatchPath || '/orders'),
      Number(b.timeoutMs ?? 5000),
      Number(b.retryMax ?? 2),
      b.enabled === false ? 0 : 1
    );
    recordAudit(req, 'delivery_provider_create', 'delivery_provider', id, `新增外部配送服务方 ${code}`);
    ok(res, { id });
  });
  app.patch('/api/v1/delivery/providers/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '服务方不存在', 404);
    const b = req.body || {};
    const invalid = validProviderInput(b, true);
    if (invalid) return fail(res, invalid);
    const v = k => (b[k] !== undefined ? k : null);
    db.prepare(
      `UPDATE delivery_providers SET code=?,name=?,base_url=?,app_key=?,app_secret=?,dispatch_path=?,timeout_ms=?,retry_max=?,enabled=? WHERE id=?`
    ).run(
      v('code') ? String(b.code).trim().toUpperCase() : p.code,
      v('name') ? String(b.name).trim() : p.name,
      v('baseUrl') ? String(b.baseUrl).trim().replace(/\/+$/, '') : p.base_url,
      v('appKey') ? String(b.appKey).trim() : p.app_key,
      v('appSecret') ? String(b.appSecret).trim() : p.app_secret,
      v('dispatchPath') ? String(b.dispatchPath) : p.dispatch_path,
      v('timeoutMs') ? Number(b.timeoutMs) : p.timeout_ms,
      v('retryMax') ? Number(b.retryMax) : p.retry_max,
      b.enabled === undefined ? p.enabled : b.enabled ? 1 : 0,
      p.id
    );
    recordAudit(req, 'delivery_provider_update', 'delivery_provider', p.id, `更新外部配送服务方 ${p.code}`);
    ok(res, { id: p.id });
  });
  app.delete('/api/v1/delivery/providers/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '服务方不存在', 404);
    const used = db
      .prepare("SELECT COUNT(*) c FROM orders WHERE delivery_provider_id=? AND status NOT IN ('completed','cancelled')")
      .get(p.id).c;
    if (used) return fail(res, `还有 ${used} 笔在途订单使用该服务方，不可删除`);
    db.prepare('DELETE FROM delivery_providers WHERE id=?').run(p.id);
    recordAudit(req, 'delivery_provider_delete', 'delivery_provider', p.id, `删除外部配送服务方 ${p.code}`);
    ok(res, { deleted: true });
  });

  // 将配货完成订单切换为第三方配送来源（患者下单仍走原流程）
  app.post('/api/v1/delivery/orders/:id/assign-provider', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    if (o.status !== 'prepared') return fail(res, '仅配货完成订单可切换配送来源', 409);
    if (o.delivery_mode === 'pickup') return fail(res, '自取订单无需外部配送');
    const providerId = String(req.body?.providerId || '');
    const p = db.prepare('SELECT * FROM delivery_providers WHERE id=? AND tenant_id=? AND enabled=1').get(providerId, o.tenant_id);
    if (!p) return fail(res, '配送服务方不存在或已停用', 404);
    db.prepare("UPDATE orders SET rider_source='third_party',delivery_provider_id=?,dispatch_status='pending' WHERE id=?").run(p.id, o.id);
    recordAudit(req, 'delivery_provider_assign', 'order', o.id, `订单切换为第三方配送：${p.name}（${p.code}）`);
    ok(res, { id: o.id, providerId: p.id, riderSource: 'third_party' });
  });

  // 下发任务到外部系统：带签名、超时、指数退避重试与全量日志
  app.post('/api/v1/orders/:id/dispatch', auth, tenant, requireRole(...MANAGERS), async (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
    if (o.rider_source !== 'third_party') return fail(res, '仅第三方配送订单可下发', 409);
    if (o.status !== 'prepared') return fail(res, '仅配货完成订单可下发', 409);
    const p = db.prepare('SELECT * FROM delivery_providers WHERE id=? AND tenant_id=?').get(o.delivery_provider_id, o.tenant_id);
    if (!p) return fail(res, '配送服务方不存在', 404);
    if (!p.enabled) return fail(res, ERROR_MESSAGES[ERROR_CODES.PROVIDER_DISABLED], 403);
    const items = db
      .prepare('SELECT name,qty,price FROM order_items WHERE order_id=?')
      .all(o.id)
      .map(i => ({ name: i.name, qty: i.qty, price: Number(i.price) }));
    const payload = {
      eventId: genId('evt_'),
      orderId: o.id,
      externalOrderId: o.external_order_id || '',
      recipient: { name: o.patient_name, phone: maskPhone(o.contact_phone), bedNo: o.bed_no },
      location: { campusId: o.campus_id, departmentId: o.department_id },
      goods: items,
      amount: Number(o.total_amount),
      callbackPath: '/api/v1/delivery/callback/' + p.id
    };
    const body = JSON.stringify(payload);
    const url = p.base_url.replace(/\/+$/, '') + (p.dispatch_path || '/orders');
    let pathname = '';
    try {
      pathname = new URL(url).pathname;
    } catch (e) {
      return fail(res, '服务方地址无效');
    }
    const signer = headers => buildAuthHeaders({ appKey: p.app_key, secret: p.app_secret, method: 'POST', path: pathname, body });
    const r = await requestWithRetry({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      timeoutMs: Number(p.timeout_ms),
      retryMax: Number(p.retry_max),
      signer,
      logger: deliveryLog
    });
    db.prepare(
      `INSERT INTO delivery_dispatch_logs
    (id,tenant_id,order_id,provider_id,action,request_url,request_body,response_body,http_status,external_code,success,attempts,duration_ms,error_code,error_message)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      genId('dl_'),
      o.tenant_id,
      o.id,
      p.id,
      'dispatch',
      url,
      body,
      r.code === 0 ? JSON.stringify(r.data || {}) : '',
      r.httpStatus || 0,
      r.externalCode || 0,
      r.code === 0 ? 1 : 0,
      r.attempts || 0,
      r.durationMs || 0,
      r.code === 0 ? '' : String(r.code),
      r.message || ''
    );
    if (r.code !== 0) {
      db.prepare("UPDATE orders SET dispatch_status='failed',dispatch_attempts=?,dispatch_error=? WHERE id=?").run(
        r.attempts || 0,
        String(r.message || '').slice(0, 200),
        o.id
      );
      recordAudit(req, 'delivery_dispatch_failed', 'order', o.id, `外部配送下发失败：${r.message}（${r.attempts} 次尝试）`);
      deliveryLog({ level: 'error', orderId: o.id, provider: p.code, errorCode: r.code, attempts: r.attempts });
      return fail(res, '外部配送下发失败：' + r.message, 502);
    }
    const externalId = String(r.data?.externalOrderId || r.data?.orderId || '');
    db.prepare("UPDATE orders SET dispatch_status='success',dispatch_attempts=?,dispatch_error='',external_order_id=? WHERE id=?").run(
      r.attempts || 0,
      externalId || o.external_order_id || '',
      o.id
    );
    recordAudit(req, 'delivery_dispatch_success', 'order', o.id, `外部配送下发成功，外部单号 ${externalId || '-'}`);
    ok(res, { id: o.id, dispatchStatus: 'success', externalOrderId: externalId, attempts: r.attempts });
  });

  // 外部系统回调：HMAC 签名 + 时间戳偏差 + nonce 防重放 + 事件幂等
  const DELIVERY_STATUS_MAP = {
    accepted: 'assigned',
    assigned: 'assigned',
    picked: 'delivering',
    picking: 'delivering',
    delivering: 'delivering',
    delivered: 'delivered',
    rejected: 'prepared',
    cancelled: 'prepared'
  };
  app.post('/api/v1/delivery/callback/:providerId', (req, res) => {
    const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.providerId);
    if (!p || !p.enabled)
      return res
        .status(403)
        .json({ code: ERROR_CODES.PROVIDER_DISABLED, message: ERROR_MESSAGES[ERROR_CODES.PROVIDER_DISABLED], timestamp: fmt(new Date()) });
    const raw = req.rawBody || JSON.stringify(req.body || {});
    const check = verifyCallback({
      headers: req.headers,
      rawBody: raw,
      path: req.path,
      secret: p.app_secret,
      seenNonces: deliveryCallbackNonces
    });
    if (check.code !== 0) {
      deliveryLog({ level: 'warn', action: 'callback', provider: p.code, errorCode: check.code, message: check.message });
      return res
        .status(check.code === ERROR_CODES.SIGNATURE_FAILED ? 401 : 400)
        .json({ code: check.code, message: check.message, timestamp: fmt(new Date()) });
    }
    const b = req.body || {};
    const orderId = String(b.orderId || ''),
      eventId = String(b.eventId || '');
    if (!orderId || !eventId)
      return res.status(400).json({ code: ERROR_CODES.INVALID_PARAM, message: 'orderId 与 eventId 必填', timestamp: fmt(new Date()) });
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND tenant_id=?').get(orderId, p.tenant_id);
    if (!o)
      return res
        .status(404)
        .json({ code: ERROR_CODES.ORDER_NOT_FOUND, message: ERROR_MESSAGES[ERROR_CODES.ORDER_NOT_FOUND], timestamp: fmt(new Date()) });
    if (db.prepare('SELECT 1 FROM delivery_callback_events WHERE provider_id=? AND event_id=?').get(p.id, eventId)) {
      deliveryLog({ level: 'info', action: 'callback', provider: p.code, orderId, eventId, idempotent: true });
      return ok(res, { idempotent: true, orderId });
    }
    if (['completed', 'cancelled'].includes(o.status)) {
      return res
        .status(409)
        .json({ code: ERROR_CODES.STATUS_CONFLICT, message: ERROR_MESSAGES[ERROR_CODES.STATUS_CONFLICT], timestamp: fmt(new Date()) });
    }
    const next = DELIVERY_STATUS_MAP[String(b.status || '').toLowerCase()];
    if (!next)
      return res.status(400).json({ code: ERROR_CODES.INVALID_PARAM, message: '未知配送状态：' + b.status, timestamp: fmt(new Date()) });
    const rider = b.rider || {};
    const loc = b.location || {};
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO delivery_callback_events (tenant_id,provider_id,event_id) VALUES (?,?,?)').run(p.tenant_id, p.id, eventId);
      db.prepare(
        `UPDATE orders SET status=?,rider_source='third_party',external_order_id=?,external_rider_id=?,external_rider_name=?,delivered_at=CASE WHEN ?='delivered' THEN ? ELSE delivered_at END
      WHERE id=?`
      ).run(
        next,
        String(b.externalOrderId || o.external_order_id || ''),
        String(rider.id || ''),
        String(rider.name || ''),
        next,
        fmt(new Date()),
        o.id
      );
      if (loc.latitude !== undefined || loc.longitude !== undefined || loc.name) {
        db.prepare(
          `INSERT INTO delivery_tracks
        (tenant_id,order_id,rider_id,latitude,longitude,location_name,note,source,provider_id,external_track_id)
        VALUES (?,?,?,?,?,?,?,?,?,?)`
        ).run(
          o.tenant_id,
          o.id,
          String(rider.id || ''),
          Number(loc.latitude) || 0,
          Number(loc.longitude) || 0,
          String(loc.name || ''),
          String(b.note || ''),
          'third_party',
          p.id,
          String(b.trackId || eventId)
        );
      }
    });
    tx();
    if (next === 'delivered') pushMessage('order_delivered', o);
    recordAudit(
      { tid: p.tenant_id, user: { name: p.name, role: 'external_provider' } },
      'delivery_callback',
      'order',
      o.id,
      `外部配送状态回传 ${b.status} → ${next}，骑手 ${rider.name || '-'}，事件 ${eventId}`
    );
    deliveryLog({ level: 'info', action: 'callback', provider: p.code, orderId, eventId, status: next });
    const extMap = {
      assigned: 'order_assigned',
      delivering: 'order_delivering',
      delivered: 'order_delivered',
      completed: 'order_completed',
      cancelled: 'order_cancelled'
    };
    if (extMap[next]) {
      emitOrderNotification({ ...o, status: next }, extMap[next], {
        fromStatus: o.status,
        toStatus: next,
        message: `外部配送（${p.name}）回传状态 → ${next}${rider.name ? `，骑手：${rider.name}` : ''}`,
        actorName: p.name || '外部配送'
      });
    }
    ok(res, { id: o.id, status: next, riderSource: 'third_party' });
  });

  app.get('/api/v1/orders/:id/delivery-status', auth, tenant, requireRole(...STAFF_ROLES, R.USER), (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    const { sql, args } = orderScopeSql(req);
    const visible = db.prepare(`SELECT 1 x FROM orders o WHERE o.id=? ${sql}`).get(o.id, ...args);
    if (!visible) return fail(res, '无权限查看该订单配送状态', 403);
    const logs = db
      .prepare(
        'SELECT action,http_status,external_code,success,attempts,duration_ms,error_code,error_message,created_at FROM delivery_dispatch_logs WHERE order_id=? ORDER BY created_at DESC LIMIT 20'
      )
      .all(o.id)
      .map(camel);
    const tracks = db
      .prepare(
        'SELECT source,provider_id,latitude,longitude,location_name,note,created_at FROM delivery_tracks WHERE order_id=? ORDER BY created_at'
      )
      .all(o.id)
      .map(camel);
    ok(res, {
      id: o.id,
      status: o.status,
      riderSource: o.rider_source || 'self_operated',
      providerId: o.delivery_provider_id || '',
      externalOrderId: o.external_order_id || '',
      externalRiderId: o.external_rider_id || '',
      externalRiderName: o.external_rider_name || '',
      dispatchStatus: o.dispatch_status || '',
      dispatchAttempts: Number(o.dispatch_attempts || 0),
      dispatchError: o.dispatch_error || '',
      logs,
      tracks
    });
  });
};
