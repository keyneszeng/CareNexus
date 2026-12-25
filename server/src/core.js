'use strict';
/**
 * 核心共享层：数据库、认证与权限、库存台账、审计、通用工具。
 * 领域路由通过 ctx 注入依赖，不在各模块内重复实现这些能力。
 */
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, hashPassword, verifyPassword, fmt, ago } = require('../db');
const {
  ERROR_CODES,
  ERROR_MESSAGES,
  error: DeliveryError,
  ok: DeliveryOk,
  maskPhone,
  makeLogger,
  buildAuthHeaders,
  verifyCallback,
  requestWithRetry
} = require('../external-delivery');
const { SECRET, PORT, UPLOAD_DIR, WXPAY, WXPAY_ENABLED } = require('./config');
const deliveryCallbackNonces = new Set();
const deliveryLog = makeLogger();

function wxSign(message) {
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(message);
  return sign.sign(WXPAY.privateKey, 'base64');
}

// 微信支付 v3 接口 Authorization 头
function wxAuthHeader(method, canonicalUrl, body) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const message = `${method}\n${canonicalUrl}\n${timestamp}\n${nonceStr}\n${body}\n`;
  return `WECHATPAY2-SHA256-RSA2048 mchid="${WXPAY.mchid}",nonce_str="${nonceStr}",timestamp="${timestamp}",serial_no="${WXPAY.serialNo}",signature="${wxSign(message)}"`;
}

// 回调报文解密（AES-256-GCM）
function decryptNotifyResource(resource) {
  const key = Buffer.from(WXPAY.apiV3Key, 'utf8');
  const buf = Buffer.from(resource.ciphertext, 'base64');
  const authTag = buf.subarray(buf.length - 16);
  const encrypted = buf.subarray(0, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(resource.nonce, 'utf8'));
  decipher.setAuthTag(authTag);
  if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'));
  const text = decipher.update(encrypted, null, 'utf8') + decipher.final('utf8');
  return JSON.parse(text);
}

// 回调验签（配置了微信平台公钥才启用）
function verifyNotifySignature(timestamp, nonce, body, signature) {
  try {
    const verify = crypto.createVerify('RSA-SHA256');
    verify.update(`${timestamp}\n${nonce}\n${body}\n`);
    return verify.verify(WXPAY.platformPublicKey, signature, 'base64');
  } catch (e) {
    return false;
  }
}

const R = { PLATFORM: 'platform_admin', HOSPITAL: 'hospital_admin', OPS: 'ops_admin', RIDER: 'rider', DOCTOR: 'doctor', USER: 'user' };
const MANAGERS = [R.PLATFORM, R.HOSPITAL, R.OPS];
const STAFF_ROLES = [...MANAGERS, R.RIDER];
const ORDER_FLOW = ['pending_payment', 'pending_print', 'printed', 'prepared', 'assigned', 'delivering', 'delivered', 'completed'];

function ok(res, data) {
  res.json({ code: 0, message: 'success', data, timestamp: new Date().toISOString() });
}
function fail(res, msg, code = 400) {
  res.json({ code, message: msg, data: null });
}

// ================= 认证与中间件 =================
function sign(payload) {
  return jwt.sign(payload, SECRET, { expiresIn: '7d' });
}

function auth(req, res, next) {
  // WorkBuddy 固定 HTTPS 代理会剥离 Authorization 头；小程序改用 X-CareNexus-Token 传递令牌。
  // 标准 Bearer 头仍为首选，query token 仅用于 SSE 等无法设置请求头的场景。
  const custom = req.headers['x-carenexus-token'] || '';
  const queryToken = req.query && req.query.token ? String(req.query.token) : '';
  const h =
    req.headers.authorization ||
    (custom ? 'Bearer ' + custom : '') ||
    (queryToken ? 'Bearer ' + queryToken : '');
  if (!h.startsWith('Bearer ')) return res.status(401).json({ code: 401, message: '未登录', data: null });
  try {
    const decoded = jwt.verify(h.slice(7), SECRET);
    if (decoded.type === 'staff') {
      const s = db.prepare('SELECT status,role,tenant_id FROM staff WHERE id=?').get(decoded.id);
      if (!s || s.status !== 'active') {
        return res.status(401).json({ code: 401, message: '账号已停用或已移除，请重新登录', data: null });
      }
      // 员工角色或租户归属在登录后可能被管理员调整；旧 JWT 不得继续沿用旧身份与数据范围。
      if (decoded.role !== s.role || decoded.tenantId !== s.tenant_id) {
        return res.status(401).json({ code: 401, message: '账号角色或所属租户已变更，请重新登录', data: null });
      }
    }
    req.user = decoded;
    next();
  } catch (e) {
    return res.status(401).json({ code: 401, message: '登录已过期，请重新登录', data: null });
  }
}

// 配置权下发的最小单位：每个模块独立开关，未配置视为开放
const CONFIG_MODULES = [
  { key: 'config', label: '租户配置与组织' },
  { key: 'campusManage', label: '院区管理' },
  { key: 'products', label: '商品与库存' },
  { key: 'categories', label: '商品分类与合规' },
  { key: 'orders', label: '订单履约' },
  { key: 'returns', label: '退货售后' },
  { key: 'dashboard', label: '运营看板' },
  { key: 'deptPerf', label: '科室业绩报表' },
  { key: 'audit', label: '操作审计' },
  { key: 'whitelist', label: '白名单与角色授权' },
  { key: 'merchants', label: '多商户与结算' },
  { key: 'supply', label: '供应链与库存台账' },
  { key: 'messages', label: '订阅消息与通知' },
  { key: 'coupons', label: '优惠券营销' },
  { key: 'serviceOrders', label: '服务包履约' },
  { key: 'audience', label: '人群与职工专区' },
  { key: 'grantManage', label: '权限下发配置' },
  { key: 'compliance', label: '商品合规审核与效期' },
  { key: 'importExport', label: '批量导入与数据导出' },
  { key: 'pricing', label: '价格管理与批量调价' },
  { key: 'media', label: '媒体素材库' },
  { key: 'announcements', label: '事务性公告管理' },
  { key: 'riderManage', label: '配送员管理与异常工单' },
  { key: 'doctorService', label: '医生服务' }
];
const PERM_PATHS = [
  [/^\/api\/v1\/tenant\/(campuses|departments)/, 'campusManage'],
  [/^\/api\/v1\/tenant\/(points-config|notice|delivery-notice|ui|delivery-fee|print-config|config)/, 'config'],
  [/^\/api\/v1\/categories/, 'categories'],
  [/^\/api\/v1\/(products|stock-logs)/, 'products'],
  [/^\/api\/v1\/delivery\//, 'orders'],
  [/^\/api\/v1\/returns/, 'returns'],
  [/^\/api\/v1\/after-sales/, 'returns'],
  [/^\/api\/v1\/staff/, 'whitelist'],
  [/^\/api\/v1\/(merchants|settlements)/, 'merchants'],
  [/^\/api\/v1\/(suppliers|purchase-orders|stock-checks)/, 'supply'],
  [/^\/api\/v1\/message\//, 'messages'],
  [/^\/api\/v1\/coupons/, 'coupons'],
  [/^\/api\/v1\/service\//, 'serviceOrders'],
  [/^\/api\/v1\/dept-performance/, 'deptPerf'],
  [/^\/api\/v1\/audit-logs/, 'audit'],
  [/^\/api\/v1\/dashboard/, 'dashboard'],
  [/^\/api\/v1\/permissions\/grants/, 'grantManage'],
  [/^\/api\/v1\/riders\/(manage|shifts)/, 'riderManage'],
  [/^\/api\/v1\/(riders|orders)/, 'orders'],
  [/^\/api\/v1\/inventory/, 'supply'],
  [/^\/api\/v1\/payments/, 'orders'],
  [/^\/api\/v1\/recommendation-rules/, 'config'],
  [/^\/api\/v1\/rebate-bills/, 'deptPerf'],
  [/^\/api\/v1\/analytics/, 'dashboard'],
  [/^\/api\/v1\/audience/, 'audience'],
  [/^\/api\/v1\/compliance/, 'compliance'],
  [/^\/api\/v1\/import-export/, 'importExport'],
  [/^\/api\/v1\/pricing/, 'pricing'],
  [/^\/api\/v1\/media/, 'media'],
  [/^\/api\/v1\/announcements/, 'announcements'],
  [/^\/api\/v1\/order-exceptions/, 'riderManage'],
  [/^\/api\/v1\/login-logs/, 'audit'],
  [/^\/api\/v1\/inbound-orders/, 'supply'],
  [/^\/api\/v1\/doctors/, 'doctorService'],
  [/^\/api\/v1\/patient\//, 'config']
];
function permOfPath(p) {
  const hit = PERM_PATHS.find(([re]) => re.test(String(p || '')));
  return hit ? hit[1] : 'config';
}
// 系统管理员最高权限：读写全开；其余角色默认全关，必须由上级逐项下发
function hasPerm(user, permKey, mode) {
  if (!user) return false;
  if (user.role === R.PLATFORM) return true;
  // 审计日志仅限系统管理员与医院管理员访问，运营管理员及其他角色一律禁止
  if (permKey === 'audit' && user.role !== R.HOSPITAL) return false;
  if (user.role === R.DOCTOR) return permKey === 'doctorService';
  if (user.role !== R.HOSPITAL && user.role !== R.OPS) return false;
  // 指定到人的授权优先；未为该员工配置过的模块回退到角色级默认配置
  const personal = db
    .prepare('SELECT read_enabled,enabled FROM staff_permission_grants WHERE staff_id=? AND perm_key=?')
    .get(user.id, permKey);
  if (personal) return mode === 'read' ? !!personal.read_enabled : !!personal.enabled;
  const scope = user.role === R.HOSPITAL ? 'ALL' : user.tenantId || '';
  const target = user.role === R.HOSPITAL ? R.HOSPITAL : R.OPS;
  const g = db
    .prepare('SELECT read_enabled,enabled FROM permission_grants WHERE scope_tenant_id=? AND target_role=? AND perm_key=?')
    .get(scope, target, permKey);
  if (!g) return false;
  return mode === 'read' ? !!g.read_enabled : !!g.enabled;
}
const hasConfigPerm = (user, permKey) => hasPerm(user, permKey, 'write');
function requireConfigPerm(permKey) {
  return (req, res, next) => {
    if (!hasConfigPerm(req.user, permKey)) return fail(res, `该模块写权限未下发（${permKey}）`, 403);
    next();
  };
}

function requireRole(...roles) {
  return (req, res, next) => {
    const u = req.user;
    if (!u) return fail(res, '无权限执行该操作', 403);
    const p = String(req.path || '');
    const platformOnly = roles.length === 1 && roles[0] === R.PLATFORM;
    const adminApi = roles.some(r => MANAGERS.includes(r)) && !p.startsWith('/api/v1/mp/');
    // 系统管理员：最高权限，管理端读写全开（平台专属接口仍只限自身）
    if (u.role === R.PLATFORM && adminApi) return next();
    if (!roles.includes(u.role)) return fail(res, '无权限执行该操作', 403);
    // 医院管理员与运营管理员访问管理端接口：读 / 写分别按授权矩阵判定，默认全关
    // 配送员与患者不受管理端权限下发矩阵约束
    if (adminApi && !platformOnly && !p.startsWith('/api/v1/auth/') && p !== '/api/v1/upload/image' && (u.role === R.HOSPITAL || u.role === R.OPS)) {
      const permKey = permOfPath(p);
      const mode = ['GET', 'HEAD'].includes(req.method) ? 'read' : 'write';
      if (!hasPerm(u, permKey, mode)) {
        return fail(res, `该模块${mode === 'read' ? '读' : '写'}权限未下发（${permKey}）`, 403);
      }
    }
    return next();
  };
}

// 租户解析：平台可切换（含 ALL），其余强制自身租户
function tenant(req, res, next) {
  const u = req.user;
  let tid = u.tenantId || '';
  if (u.role === R.PLATFORM) {
    const t = req.headers['x-tenant-id'] || req.query.tenantId;
    tid = t || 'ALL';
  }
  req.tid = tid;
  next();
}

// 员工管辖范围（院区/病区）
function scopeOf(req) {
  if (req.user.role !== R.OPS) return null;
  const rows = db.prepare('SELECT campus_id, department_id FROM staff_scopes WHERE staff_id=?').all(req.user.id);
  return { campusIds: [...new Set(rows.map(r => r.campus_id))], departmentIds: rows.map(r => r.department_id) };
}

function tenantClause(tid, alias = '') {
  const a = alias ? alias + '.' : '';
  return tid === 'ALL' ? { sql: '', args: [] } : { sql: ` AND ${a}tenant_id=?`, args: [tid] };
}

function getTenantOrFail(tid) {
  if (tid === 'ALL') return null;
  return db.prepare('SELECT * FROM tenants WHERE id=?').get(tid) || null;
}

function calcDeliveryFee(tenant, subtotal, mode) {
  if (mode === 'pickup') return 0;
  if (!tenant) return 0;
  if (mode === 'express') {
    const expFee = tenant.express_fee !== undefined && tenant.express_fee !== null ? Number(tenant.express_fee) : 8;
    const expFree = tenant.express_free_threshold !== undefined && tenant.express_free_threshold !== null ? Number(tenant.express_free_threshold) : 99;
    if (expFree > 0 && subtotal >= expFree) return 0;
    return Number.isFinite(expFee) && expFee >= 0 ? expFee : 0;
  }
  const base = Number(tenant.base_fee) || 0;
  const threshold = Number(tenant.free_threshold) || 0;
  if (threshold > 0 && subtotal >= threshold) return 0;
  return base;
}

function genId(prefix) {
  // 批量事务可能在同一毫秒内生成大量 ID；使用 64-bit 随机后缀，避免短随机数碰撞导致整批写入回滚。
  return prefix + Date.now().toString(36) + crypto.randomBytes(8).toString('hex');
}

// ============ 评审落地：支付渠道 / 床号规范 / 审计 ============
// 本期仅微信 + 支付宝；现金/饭卡/虚拟卡/支票/预交金只保留适配器接口，不实现、不对账
const PAYMENT_ADAPTERS = {
  wechat: { label: '微信支付', enabled: true, gateway: 'wechat-jsapi' },
  alipay: { label: '支付宝', enabled: true, gateway: 'alipay-adapter' },
  cash: { label: '现金', enabled: false, gateway: 'adapter-stub' },
  meal_card: { label: '饭卡', enabled: false, gateway: 'adapter-stub' },
  virtual_card: { label: '虚拟卡', enabled: false, gateway: 'adapter-stub' },
  check: { label: '支票', enabled: false, gateway: 'adapter-stub' },
  prepay: { label: '预交金', enabled: false, gateway: 'adapter-stub' }
};
const PAY_CHANNEL_LABEL = { wechat: '微信支付（特约商户）', alipay: '支付宝（适配器）' };

// 床号规范：统一为「楼层-房号-床号」或「房号-床号」，禁止纯自由文本（评审文档 6.2）
function normalizeBedNo(raw) {
  const s = String(raw || '')
    .trim()
    .replace(/[\s床号]/g, '');
  if (!s) return { ok: false, std: '', message: '请填写床号' };
  let m = s.match(/^(\d{1,2})-(\d{1,4})-(\d{1,3})$/);
  if (m) return { ok: true, std: `${m[1]}-${m[2]}-${m[3]}` };
  m = s.match(/^(\d{1,4})-(\d{1,3})$/);
  if (m) return { ok: true, std: `${m[1]}-${m[2]}` };
  return { ok: false, std: '', message: '床号格式为「楼层-房号-床号」或「房号-床号」，如 9-17-13' };
}

// 操作审计：改价、指派、退款、授权全量留痕（P0-5）
function recordAudit(req, action, targetType, targetId, detail, extra = {}) {
  try {
    db.prepare(
      `INSERT INTO audit_logs
      (tenant_id,actor_id,actor_tenant_id,actor,actor_role,action,target_type,target_id,detail,before_value,after_value,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      req.tid && req.tid !== 'ALL' ? req.tid : req.user?.tenantId || '',
      req.user?.id || '',
      req.user?.tenantId || '',
      req.user?.name || 'system',
      req.user?.role || '',
      action,
      targetType || '',
      targetId || '',
      detail || '',
      extra.before ? JSON.stringify(extra.before) : '',
      extra.after ? JSON.stringify(extra.after) : '',
      fmt(new Date())
    );
  } catch (e) {
    console.error('audit write failed:', e.message);
  }
}
// ============ 订单履约实时通知中心（DB 持久化 + SSE 实时推送） ============
const orderNotifClients = new Set();

function addOrderNotifClient(client) {
  orderNotifClients.add(client);
}
function removeOrderNotifClient(client) {
  orderNotifClients.delete(client);
}

function canClientReceiveOrderNotif(client, n) {
  if (!client || !n) return false;
  if (client.role === R.PLATFORM) {
    return client.tid === 'ALL' || client.tid === n.tenantId;
  }
  if (client.tenantId !== n.tenantId) return false;
  if (client.role === R.HOSPITAL) return true;
  if (client.role === R.OPS) {
    return Array.isArray(client.departmentIds) && client.departmentIds.includes(n.departmentId);
  }
  if (client.role === R.RIDER) {
    return !!n.riderId && n.riderId === client.userId;
  }
  return false;
}

const ORDER_EVENT_META = {
  order_created: { title: '新订单下单成功', defaultMsg: '患者已提交新订单，等待支付' },
  order_paid: { title: '订单支付成功 · 待打单', defaultMsg: '订单已完成支付，请及时打印配货单' },
  order_printed: { title: '已打印配货单 · 待配货', defaultMsg: '配货单已打印，进入配货环节' },
  order_prepared: { title: '配货完成 · 待指派', defaultMsg: '商品已配货完成，等待指派配送员' },
  order_assigned: { title: '已指派配送员', defaultMsg: '已为订单分配配送员，等待取货' },
  order_rejected: { title: '配送员拒单 · 退回待指派', defaultMsg: '配送员拒单，订单已退回待指派队列' },
  order_delivering: { title: '配送员已取货 · 配送中', defaultMsg: '配送员已取货出发，正在送往病区' },
  order_delivered: { title: '订单已送达', defaultMsg: '订单已送达指定病区/床位，待确认完成' },
  order_completed: { title: '订单已完成 · 履约结束', defaultMsg: '订单履约已全部完成' },
  order_cancelled: { title: '订单已取消', defaultMsg: '订单已取消并释放库存' },
  order_refund_approved: { title: '退货审核通过 · 退款处理中', defaultMsg: '售后退货已审核通过，正在原路退款' },
  order_refunded: { title: '售后退款成功', defaultMsg: '退款已成功到账，售后流程结束' },
  order_invoice_requested: { title: '收到开票售后申请', defaultMsg: '用户申请开具电子发票，请尽快处理' },
  order_invoice_issued: { title: '电子发票已开具', defaultMsg: '平台已完成开票并发送至用户邮箱' },
  order_invoice_rejected: { title: '开票申请已驳回', defaultMsg: '平台已驳回该笔开票申请' },
  order_reviewed: { title: '收到用户订单评价', defaultMsg: '用户已提交订单评分与评价' }
};

function emitOrderNotification(orderOrId, eventType, opts = {}) {
  try {
    const o = typeof orderOrId === 'string'
      ? db.prepare('SELECT * FROM orders WHERE id=?').get(orderOrId)
      : orderOrId;
    if (!o || !o.id) return null;
    const meta = ORDER_EVENT_META[eventType] || { title: '订单状态更新', defaultMsg: '' };
    const title = opts.title || meta.title;
    const message = opts.message || meta.defaultMsg;
    const fromStatus = opts.fromStatus || '';
    const toStatus = opts.toStatus || o.status || '';
    const riderId = opts.riderId !== undefined ? String(opts.riderId || '') : String(o.rider_id || '');
    const actorName = opts.actorName || '';
    const createdAt = fmt(new Date());
    const info = db
      .prepare(
        `INSERT INTO order_notifications
        (tenant_id,campus_id,department_id,rider_id,order_id,event_type,from_status,to_status,title,message,patient_name,bed_no,total_amount,actor_name,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        o.tenant_id || '',
        o.campus_id || '',
        o.department_id || '',
        riderId,
        o.id,
        eventType,
        fromStatus,
        toStatus,
        title,
        message,
        o.patient_name || '',
        o.bed_no || '',
        Number(o.total_amount) || 0,
        actorName,
        createdAt
      );
    const payload = {
      id: Number(info.lastInsertRowid),
      tenantId: o.tenant_id || '',
      campusId: o.campus_id || '',
      departmentId: o.department_id || '',
      riderId,
      orderId: o.id,
      eventType,
      fromStatus,
      toStatus,
      title,
      message,
      patientName: o.patient_name || '',
      bedNo: o.bed_no || '',
      totalAmount: Number(o.total_amount) || 0,
      actorName,
      createdAt
    };
    const chunk = `event: order_notification\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of Array.from(orderNotifClients)) {
      if (!canClientReceiveOrderNotif(client, payload)) continue;
      try {
        client.res.write(chunk);
      } catch {
        orderNotifClients.delete(client);
      }
    }
    return payload;
  } catch (e) {
    console.error('order notification emit failed:', e.message);
    return null;
  }
}

// ============ PRD v1.0：三维库存台账 / 支付流水 / 埋点 通用能力 ============
// 库存账按「院区 × 店铺 × 仓库」独立建账；products.stock 仍保留为兼容视图（可用量）。
const DEFAULT_WAREHOUSE = 'MAIN';
function invKey(tid, campusId, productId, merchantId = '', warehouse = DEFAULT_WAREHOUSE) {
  return [tid, campusId, productId, merchantId || '', warehouse || DEFAULT_WAREHOUSE];
}
function invRow(tid, campusId, productId, merchantId, warehouse) {
  return db
    .prepare(`SELECT * FROM inventory WHERE tenant_id=? AND campus_id=? AND product_id=? AND merchant_id=? AND warehouse_code=?`)
    .get(...invKey(tid, campusId, productId, merchantId, warehouse));
}
function invAvailable(r) {
  return r ? Math.max(0, Number(r.total_qty) - Number(r.locked_qty) - Number(r.sold_qty)) : 0;
}
function invEnsure(tid, campusId, productId, merchantId, warehouse) {
  const key = invKey(tid, campusId, productId, merchantId, warehouse);
  db.prepare(
    `INSERT OR IGNORE INTO inventory
    (tenant_id,campus_id,merchant_id,warehouse_code,product_id,total_qty,locked_qty,sold_qty,safety_qty)
    VALUES (?,?,?,?,?,0,0,0,0)`
  ).run(...key);
  return invRow(...key);
}
function writeStockLog(tid, productId, delta, after, operator, note, refType = '', refId = '') {
  const p = db.prepare('SELECT sku,name FROM products WHERE id=?').get(productId) || {};
  db.prepare(
    `INSERT INTO stock_logs
    (id,tenant_id,product_id,sku,product_name,delta,after_stock,operator,note,ref_type,ref_id,time)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    genId('sl_'),
    tid,
    productId,
    p.sku || '',
    p.name || '',
    delta,
    after,
    operator || 'system',
    note || '',
    refType,
    refId,
    fmt(new Date())
  );
}
// 下单预占：可用 = 总量 - 锁定 - 已售；不立即扣可用量
function invLock(tid, campusId, productId, merchantId, qty, ref, operator) {
  const r = invEnsure(tid, campusId, productId, merchantId);
  if (invAvailable(r) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty+?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET locked_stock=locked_stock+? WHERE id=?').run(qty, productId);
  writeStockLog(
    tid,
    productId,
    0,
    invAvailable(invRow(tid, campusId, productId, merchantId)),
    operator,
    `下单预占 ${qty} 件`,
    'order_lock',
    ref
  );
  return true;
}
// 取消 / 超时：释放预占
function invRelease(tid, campusId, productId, merchantId, qty, ref, operator) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r || Number(r.locked_qty) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty-?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET locked_stock=MAX(0,locked_stock-?) WHERE id=?').run(qty, productId);
  writeStockLog(
    tid,
    productId,
    0,
    invAvailable(invRow(tid, campusId, productId, merchantId)),
    operator,
    `取消释放 ${qty} 件`,
    'order_release',
    ref
  );
  return true;
}
// 支付成功：预占转已售
function invSell(tid, campusId, productId, merchantId, qty, ref) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r || Number(r.locked_qty) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty-?,sold_qty=sold_qty+?,updated_at=? WHERE id=?').run(
    qty,
    qty,
    fmt(new Date()),
    r.id
  );
  db.prepare('UPDATE products SET stock=MAX(0,stock-?),locked_stock=MAX(0,locked_stock-?),sold_count=sold_count+? WHERE id=?').run(
    qty,
    qty,
    qty,
    productId
  );
  writeStockLog(
    tid,
    productId,
    -qty,
    invAvailable(invRow(tid, campusId, productId, merchantId)),
    'payment',
    `支付转已售 ${qty} 件`,
    'order_paid',
    ref
  );
  return true;
}
// 退款通过：已售回补，关联退款单
function invRefund(tid, campusId, productId, merchantId, qty, refundId) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r) return false;
  db.prepare('UPDATE inventory SET sold_qty=MAX(0,sold_qty-?),updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET stock=stock+?,sold_count=MAX(0,sold_count-?) WHERE id=?').run(qty, qty, productId);
  writeStockLog(
    tid,
    productId,
    qty,
    invAvailable(invRow(tid, campusId, productId, merchantId)),
    'refund_audit',
    `退款回补 ${qty} 件`,
    'refund',
    refundId
  );
  return true;
}
// 手工补货：写入院区维度账，留痕操作人与备注
function invRestock(tid, campusId, productId, merchantId, qty, operator, note) {
  const r = invEnsure(tid, campusId, productId, merchantId);
  db.prepare('UPDATE inventory SET total_qty=total_qty+?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(qty, productId);
  writeStockLog(
    tid,
    productId,
    qty,
    invAvailable(invRow(tid, campusId, productId, merchantId)),
    operator,
    note || '手工补货',
    'restock',
    productId
  );
}
// 支付流水：每笔订单可追溯，按日对账
function payTxWrite(order, channel, status, transactionId, amount) {
  const outTradeNo = order.transaction_id || order.id;
  const existing = db.prepare('SELECT * FROM payment_transactions WHERE tenant_id=? AND out_trade_no=?').get(order.tenant_id, outTradeNo);
  if (existing) {
    if (existing.status === status) return existing;
    db.prepare(`UPDATE payment_transactions SET status=?,transaction_id=?,amount=?,paid_at=?,raw=? WHERE id=?`).run(
      status,
      transactionId || '',
      Number(amount ?? order.total_amount),
      status === 'success' ? fmt(new Date()) : '',
      JSON.stringify({ orderId: order.id }),
      existing.id
    );
    return db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(existing.id);
  }
  const id = genId('ptx_');
  db.prepare(
    `INSERT INTO payment_transactions
    (id,tenant_id,order_id,channel,out_trade_no,transaction_id,amount,status,paid_at,raw,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    order.tenant_id,
    order.id,
    channel,
    outTradeNo,
    transactionId || '',
    Number(amount ?? order.total_amount),
    status,
    status === 'success' ? fmt(new Date()) : '',
    JSON.stringify({ orderId: order.id }),
    fmt(new Date())
  );
  return db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(id);
}
// 关键行为埋点：不做个人画像，仅记录事件与业务参数
function trackEvent(tid, event, openid, params) {
  try {
    db.prepare('INSERT INTO analytics_events (tenant_id,event,openid,params,created_at) VALUES (?,?,?,?,?)').run(
      tid || '',
      String(event || ''),
      openid || '',
      JSON.stringify(params || {}),
      fmt(new Date())
    );
  } catch (e) {
    console.error('analytics write failed:', e.message);
  }
}
// 15 分钟未支付自动关单并释放预占（启动时 + 每次请求惰性扫描）
function closeExpiredOrders() {
  try {
    // created_at 由 fmt() 写入北京时间，SQL 侧统一用 +8 hours 对齐，避免依赖服务器时区
    const expired = db
      .prepare(
        `SELECT * FROM orders WHERE pay_status='unpaid' AND status='pending_payment'
      AND created_at <= datetime('now','+8 hours','-15 minutes')`
      )
      .all();
    for (const o of expired) {
      const tx = db.transaction(() => {
        const upd = db
          .prepare("UPDATE orders SET status='cancelled',auto_closed_at=? WHERE id=? AND status='pending_payment'")
          .run(fmt(new Date()), o.id);
        if (!upd.changes) return;
        if (o.coupon_id) {
          const uc = db.prepare("SELECT id,coupon_id FROM user_coupons WHERE id=? AND order_id=? AND status='used'").get(o.coupon_id, o.id);
          if (uc) {
            db.prepare("UPDATE user_coupons SET status='unused',used_at='',order_id='' WHERE id=?").run(uc.id);
            db.prepare('UPDATE coupons SET used=MAX(0,used-1) WHERE id=?').run(uc.coupon_id);
          }
        }
        const items = db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id);
        items.forEach(it => {
          const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
          if (p.goods_type === 'service')
            db.prepare('UPDATE products SET sold_count=MAX(0,sold_count-?) WHERE id=?').run(it.qty, it.product_id);
          else invRelease(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id, 'timeout_job');
        });
        payTxWrite(o, String(o.pay_channel || '').includes('支付宝') ? 'alipay' : 'wechat', 'closed', '', o.total_amount);
      });
      tx();
      emitOrderNotification(o, 'order_cancelled', {
        fromStatus: 'pending_payment',
        toStatus: 'cancelled',
        title: '订单超时自动关闭',
        message: '超过 15 分钟未支付，系统已自动关闭并释放预占库存',
        actorName: '系统定时任务'
      });
    }
    if (expired.length) console.log(`[auto-close] 已关闭 ${expired.length} 笔超时订单`);
  } catch (e) {
    console.error('auto close failed:', e.message);
  }
}

function jsonArray(v) {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
// 配送标签：bed 配送到病床 / express 快递到家 / pickup 到店自取
// delivery 为历史取值，统一归一为 bed，保证存量订单与前端老请求可继续工作
const DELIVERY_MODES = Object.freeze([
  { value: 'bed', label: '配送到病床' },
  { value: 'express', label: '快递到家' },
  { value: 'pickup', label: '到店自取' }
]);
const DELIVERY_MODE_VALUES = DELIVERY_MODES.map(m => m.value);
function normalizeDeliveryMode(v) {
  const s = String(v || '').trim();
  if (s === 'delivery') return 'bed';
  return DELIVERY_MODE_VALUES.includes(s) ? s : '';
}
function deliveryModeLabel(v) {
  const s = normalizeDeliveryMode(v);
  return DELIVERY_MODES.find(m => m.value === s)?.label || '配送到病床';
}
function normalizeDeliveryModes(v, fallback) {
  const raw = Array.isArray(v) ? v : jsonArray(v);
  const out = [...new Set(raw.map(normalizeDeliveryMode).filter(Boolean))];
  return out.length ? out : fallback || ['bed', 'pickup'];
}

// 数据库 snake_case → 接口 camelCase
function camel(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return out;
}

let orderSeqCache = { day: '', last: 0 };
function orderSeq(tenantId) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  // COUNT(*) 在同一毫秒内会取到相同序号导致主键冲突；改为进程内原子递增，
  // 跨天或重启时从当日最大订单号续接，保持 ORD+日期+序号 的格式不变
  if (orderSeqCache.day !== day) {
    const max = db.prepare('SELECT MAX(id) id FROM orders WHERE id LIKE ?').get(`ORD${day}%`)?.id;
    orderSeqCache = { day, last: max ? parseInt(String(max).slice(11), 10) || 0 : 0 };
  }
  orderSeqCache.last += 1;
  return `ORD${day}${String(orderSeqCache.last).padStart(3, '0')}`;
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1),
    dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function nearestCampus(tenantId, lat, lng) {
  const list = db
    .prepare('SELECT * FROM campuses WHERE tenant_id=? AND latitude!=0 AND longitude!=0')
    .all(tenantId)
    .map(c => ({
      id: c.id,
      name: c.name,
      address: c.address,
      latitude: Number(c.latitude),
      longitude: Number(c.longitude),
      distanceKm: Math.round(haversineKm(lat, lng, Number(c.latitude), Number(c.longitude)) * 100) / 100,
      departments: db.prepare('SELECT id,name FROM departments WHERE campus_id=? ORDER BY sort').all(c.id)
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
  return list.length ? list[0] : null;
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function productScopeClause(req) {
  const tc = tenantClause(req.tid, 'p');
  let sql = tc.sql;
  const args = [...tc.args];
  const sc = scopeOf(req);
  if (sc) {
    if (!sc.departmentIds.length) return { sql: sql + ' AND 1=0', args };
    const ph = sc.departmentIds.map(() => '?').join(',');
    sql += ` AND EXISTS (SELECT 1 FROM product_listings l WHERE l.product_id=p.id AND l.department_id IN (${ph}))`;
    args.push(...sc.departmentIds);
  }
  return { sql, args };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function scopedProducts(req) {
  const { sql, args } = productScopeClause(req);
  return { sql: `SELECT p.* FROM products p WHERE 1=1 ${sql}`, args };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function orderScopeSql(req, alias = 'o') {
  const tc = tenantClause(req.tid, alias);
  let sql = tc.sql;
  const args = [...tc.args];
  if (req.user.role === R.OPS) {
    const sc = scopeOf(req);
    if (!sc.departmentIds.length) return { sql: sql + ' AND 1=0', args };
    sql += ` AND ${alias}.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
    args.push(...sc.departmentIds);
  } else if (req.user.role === R.RIDER) {
    sql += ` AND ${alias}.rider_id=?`;
    args.push(req.user.id);
  } else if (req.user.role === R.USER) {
    // 微信登录按 openid 归属，手机号登录按手机号归属
    if (req.user.openid) {
      sql += ` AND ${alias}.openid=?`;
      args.push(req.user.openid);
    } else {
      sql += ` AND ${alias}.contact_phone=?`;
      args.push(req.user.phone);
    }
  }
  return { sql, args };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function orderPayload(o) {
  const invRow = db.prepare('SELECT * FROM order_invoices WHERE order_id=?').get(o.id);
  const revRow = db.prepare('SELECT * FROM order_reviews WHERE order_id=? ORDER BY created_at DESC LIMIT 1').get(o.id);
  return {
    ...camel(o),
    goodsAmount: Number(o.goods_amount),
    deliveryFee: Number(o.delivery_fee),
    totalAmount: Number(o.total_amount),
    items: db
      .prepare('SELECT product_id productId,name,qty,price FROM order_items WHERE order_id=?')
      .all(o.id)
      .map(i => ({ ...i, price: Number(i.price) })),
    riderName:
      o.rider_source === 'third_party'
        ? o.external_rider_name || '第三方配送'
        : o.rider_id
          ? db.prepare('SELECT name FROM staff WHERE id=?').get(o.rider_id)?.name || ''
          : '',
    location: locationName(o.tenant_id, o.campus_id, o.department_id),
    invoice: invRow ? { ...camel(invRow), amount: Number(invRow.amount) || 0 } : null,
    review: revRow ? { ...camel(revRow), rating: Number(revRow.rating) || 5 } : null
  };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function locationName(tenantId, campusId, deptId) {
  const c = db.prepare('SELECT name FROM campuses WHERE id=?').get(campusId);
  const d = db.prepare('SELECT name FROM departments WHERE id=?').get(deptId);
  if (!c) return '';
  return d ? `${c.name} · ${d.name}` : c.name;
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function returnScopeSql(req, alias = 'r') {
  const tc = tenantClause(req.tid, alias);
  let sql = tc.sql;
  const args = [...tc.args];
  if (req.user.role === R.OPS) {
    const sc = scopeOf(req);
    if (!sc.departmentIds.length) return { sql: sql + ' AND 1=0', args };
    sql += ` AND ${alias}.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
    args.push(...sc.departmentIds);
  } else if (req.user.role === R.USER) {
    if (req.user.openid) {
      sql += ` AND ${alias}.openid=?`;
      args.push(req.user.openid);
    } else {
      sql += ` AND ${alias}.contact_phone=?`;
      args.push(req.user.phone);
    }
  } else if (req.user.role === R.RIDER) {
    sql += ' AND 1=0';
  }
  return { sql, args };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function returnPayload(r) {
  return {
    ...camel(r),
    refundAmount: Number(r.refund_amount),
    includeDeliveryFee: !!r.include_delivery_fee,
    location: locationName(r.tenant_id, r.campus_id, r.department_id)
  };
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function pushMessage(scene, order, extra = {}) {
  try {
    const tpl = db.prepare('SELECT * FROM message_templates WHERE tenant_id=? AND scene=?').get(order.tenant_id, scene);
    const titles = {
      order_created: '下单成功通知',
      order_accepted: '配送员已接单',
      order_delivered: '物资已送达',
      refund_success: '退款到账通知'
    };
    const contents = {
      order_created: `订单 ${order.id} 已支付，预计 30 分钟内送达`,
      order_accepted: `订单 ${order.id} 已由 ${extra.riderName || '配送员'} 接单`,
      order_delivered: `订单 ${order.id} 已送达 ${order.bed_no || ''}，请查收`,
      refund_success: `退款 ${extra.amount || ''} 元已原路退回原支付账户`
    };
    const renderCustom = raw =>
      String(raw || '')
        .replace(/\{orderId\}/g, order.id || '')
        .replace(/\{bedNo\}/g, order.bed_no || '')
        .replace(/\{riderName\}/g, extra.riderName || '配送员')
        .replace(/\{amount\}/g, String(extra.amount || ''));
    const finalTitle = (tpl && tpl.title) || titles[scene] || scene;
    const finalContent = (tpl && tpl.content_template ? renderCustom(tpl.content_template) : '') || contents[scene] || '';
    db.prepare(`INSERT INTO message_logs (tenant_id,scene,openid,order_id,title,content,status) VALUES (?,?,?,?,?,?,?)`).run(
      order.tenant_id,
      scene,
      order.openid || '',
      order.id,
      finalTitle,
      finalContent,
      tpl && tpl.enabled ? 'enabled' : 'mock'
    );
    return true;
  } catch (e) {
    console.error('pushMessage error:', e.message);
    return false;
  }
}

// ---- 跨模块复用函数（由原单体入口上提） ----
function couponDiscount(coupon, goodsAmount) {
  if (!coupon || Number(coupon.threshold) > goodsAmount) return 0;
  const type = coupon.type === 'discount' ? 'discount' : 'full_reduce';
  const val = Number(coupon.amount);
  const raw = type === 'discount' ? (val > 0 && val < 1 ? goodsAmount * (1 - val) : 0) : Math.max(0, val);
  return Math.min(goodsAmount, Math.round(raw * 100) / 100);
}


// ================= 医生服务：推荐码生成与首次扫码归属锁定 =================
function generateDoctorReferralCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = 'DR';
    const buf = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) code += chars[buf[i] % chars.length];
    if (!db.prepare('SELECT 1 FROM doctor_profiles WHERE referral_code=?').get(code)) return code;
  }
  return 'DR' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

function normalizeCommissionRate(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return NaN;
  return Math.round(n * 100) / 100;
}

function ensureDoctorProfile(staffId, tenantId, extra = {}) {
  const existing = db.prepare('SELECT * FROM doctor_profiles WHERE staff_id=?').get(staffId);
  if (existing) return existing;
  const referralCode = generateDoctorReferralCode();
  const qrScene = 'dr=' + referralCode;
  const rate = normalizeCommissionRate(extra.commissionRate);
  const safeRate = Number.isFinite(rate) ? rate : 0;
  db.prepare(
    'INSERT INTO doctor_profiles (staff_id,tenant_id,referral_code,title,department_name,specialty,qr_scene,commission_rate) VALUES (?,?,?,?,?,?,?,?)'
  ).run(
    staffId,
    tenantId,
    referralCode,
    String(extra.title || '').trim(),
    String(extra.departmentName || '').trim(),
    String(extra.specialty || '').trim(),
    qrScene,
    safeRate
  );
  return db.prepare('SELECT * FROM doctor_profiles WHERE staff_id=?').get(staffId);
}

function bindPatientToDoctorFirstWins({ openid, phone, tenantId, referralCode }) {
  const cleanCode = String(referralCode || '').trim().replace(/^dr=/i, '').toUpperCase();
  if (!cleanCode) return { ok: false, message: '缺少推荐码' };
  const doc = db
    .prepare(
      `SELECT dp.staff_id staffId, dp.tenant_id tenantId, dp.referral_code referralCode, s.name doctorName, s.status
       FROM doctor_profiles dp
       JOIN staff s ON s.id = dp.staff_id
       WHERE dp.referral_code = ?`
    )
    .get(cleanCode);
  if (!doc || doc.status !== 'active') return { ok: false, message: '医生推荐码无效或已停用' };
  const tid = tenantId || doc.tenantId;
  if (tid && doc.tenantId && tid !== doc.tenantId) {
    return { ok: false, message: '该医生二维码不属于当前医院' };
  }
  const cleanOpenid = String(openid || '').trim() || (phone ? 'ph_' + String(phone).trim() : '');
  const cleanPhone = String(phone || '').trim();
  if (!cleanOpenid) return { ok: false, message: '缺少用户身份标识' };

  const now = fmt(new Date());
  const tx = db.transaction(() => {
    // 1. 先检查当前 openid 或同租户同手机号是否已有首次归属医生（严格以首次归属为准，永不覆盖）
    let pat = db.prepare('SELECT * FROM patients WHERE openid=?').get(cleanOpenid);
    let existingDoctorId = pat && pat.bound_doctor_id ? pat.bound_doctor_id : '';
    let existingCode = pat && pat.bound_doctor_code ? pat.bound_doctor_code : '';
    let existingAt = pat && pat.bound_doctor_at ? pat.bound_doctor_at : '';
    if (!existingDoctorId && cleanPhone) {
      const byPhone = db
        .prepare("SELECT bound_doctor_id, bound_doctor_code, bound_doctor_at FROM patients WHERE tenant_id=? AND phone=? AND bound_doctor_id!='' ORDER BY bound_doctor_at ASC LIMIT 1")
        .get(doc.tenantId, cleanPhone);
      if (byPhone && byPhone.bound_doctor_id) {
        existingDoctorId = byPhone.bound_doctor_id;
        existingCode = byPhone.bound_doctor_code || '';
        existingAt = byPhone.bound_doctor_at || '';
      }
    }

    if (!pat) {
      db.prepare(
        `INSERT INTO patients (openid,tenant_id,nickname,phone,bound_doctor_id,bound_doctor_code,bound_doctor_at,last_login_at)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(
        cleanOpenid,
        doc.tenantId,
        cleanPhone ? '用户' + cleanPhone.slice(-4) : '微信用户',
        cleanPhone,
        existingDoctorId || doc.staffId,
        existingDoctorId ? existingCode : doc.referralCode,
        existingDoctorId ? existingAt : now,
        now
      );
    } else if (!pat.bound_doctor_id) {
      db.prepare('UPDATE patients SET bound_doctor_id=?, bound_doctor_code=?, bound_doctor_at=? WHERE openid=?').run(
        existingDoctorId || doc.staffId,
        existingDoctorId ? existingCode : doc.referralCode,
        existingDoctorId ? existingAt : now,
        cleanOpenid
      );
    }

    const effectiveDoctorId = existingDoctorId || doc.staffId;
    const outcome = !existingDoctorId
      ? 'bound_first'
      : existingDoctorId === doc.staffId
      ? 'same_doctor'
      : 'already_bound_kept';

    db.prepare(
      `INSERT INTO doctor_referral_logs (id,tenant_id,openid,patient_phone,scanned_doctor_id,scanned_code,effective_doctor_id,outcome,created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(genId('drl_'), doc.tenantId, cleanOpenid, cleanPhone, doc.staffId, doc.referralCode, effectiveDoctorId, outcome, now);

    const effDoc = db.prepare('SELECT name FROM staff WHERE id=?').get(effectiveDoctorId);
    return {
      ok: true,
      bound: outcome === 'bound_first',
      firstBindLocked: true,
      outcome,
      scannedDoctorId: doc.staffId,
      scannedDoctorName: doc.doctorName,
      effectiveDoctorId,
      effectiveDoctorName: effDoc ? effDoc.name : doc.doctorName
    };
  });
  return tx();
}

module.exports = {
  db,
  hashPassword,
  verifyPassword,
  fmt,
  ago,
  ERROR_CODES,
  ERROR_MESSAGES,
  DeliveryError,
  DeliveryOk,
  maskPhone,
  makeLogger,
  buildAuthHeaders,
  verifyCallback,
  requestWithRetry,
  deliveryCallbackNonces,
  deliveryLog,
  crypto,
  jwt,
  fs,
  path,
  SECRET,
  PORT,
  UPLOAD_DIR,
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
  sign,
  auth,
  CONFIG_MODULES,
  PERM_PATHS,
  permOfPath,
  hasPerm,
  hasConfigPerm,
  requireConfigPerm,
  requireRole,
  tenant,
  scopeOf,
  tenantClause,
  getTenantOrFail,
  calcDeliveryFee,
  generateDoctorReferralCode,
  normalizeCommissionRate,
  ensureDoctorProfile,
  bindPatientToDoctorFirstWins,
  genId,
  PAYMENT_ADAPTERS,
  PAY_CHANNEL_LABEL,
  normalizeBedNo,
  recordAudit,
  emitOrderNotification,
  addOrderNotifClient,
  removeOrderNotifClient,
  DEFAULT_WAREHOUSE,
  invKey,
  invRow,
  invAvailable,
  invEnsure,
  writeStockLog,
  invLock,
  invRelease,
  invSell,
  invRefund,
  invRestock,
  payTxWrite,
  trackEvent,
  closeExpiredOrders,
  jsonArray,
  DELIVERY_MODES,
  DELIVERY_MODE_VALUES,
  normalizeDeliveryMode,
  deliveryModeLabel,
  normalizeDeliveryModes,
  camel,
  orderSeq,
  haversineKm,
  nearestCampus,
  productScopeClause,
  scopedProducts,
  orderScopeSql,
  orderPayload,
  locationName,
  returnScopeSql,
  returnPayload,
  pushMessage,
  couponDiscount
};
