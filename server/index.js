const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, hashPassword, verifyPassword, fmt } = require('./db');
const {
  ERROR_CODES, ERROR_MESSAGES, error:DeliveryError, ok:DeliveryOk, maskPhone, makeLogger,
  buildAuthHeaders, verifyCallback, requestWithRetry
} = require('./external-delivery');
const deliveryCallbackNonces = new Set();
const deliveryLog = makeLogger();

const app = express();
const SECRET = process.env.JWT_SECRET || 'saas-mall-dev-secret-change-in-prod';
const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use(cors());
app.use('/uploads', express.static(UPLOAD_DIR));
// 保留原始报文，供微信支付回调验签使用；放宽到 4mb 以支持 base64 商品图上传
app.use(express.json({
  limit: '4mb',
  verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); }
}));

// ================= 微信支付配置（未配置时自动走演示模式） =================
const WXPAY = {
  appid: process.env.WECHAT_APPID || '',
  mchid: process.env.WECHAT_MCHID || '',
  serialNo: process.env.WECHAT_SERIAL_NO || '',
  privateKey: (process.env.WECHAT_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  apiV3Key: process.env.WECHAT_APIV3_KEY || '',
  notifyUrl: process.env.WECHAT_NOTIFY_URL || '',
  platformPublicKey: (process.env.WECHAT_PLATFORM_PUBLIC_KEY || '').replace(/\\n/g, '\n')
};
const WXPAY_ENABLED = !!(WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl);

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

const R = { PLATFORM: 'platform_admin', HOSPITAL: 'hospital_admin', OPS: 'ops_admin', RIDER: 'rider', USER: 'user' };
const MANAGERS = [R.PLATFORM, R.HOSPITAL, R.OPS];
const STAFF_ROLES = [...MANAGERS, R.RIDER];
const ORDER_FLOW = ['pending_payment', 'pending_print', 'printed', 'prepared', 'assigned', 'delivering', 'delivered', 'completed'];

function ok(res, data) { res.json({ code: 0, message: 'success', data, timestamp: new Date().toISOString() }); }
function fail(res, msg, code = 400) { res.json({ code, message: msg, data: null }); }

// ================= 认证与中间件 =================
function sign(payload) { return jwt.sign(payload, SECRET, { expiresIn: '7d' }); }

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return res.status(401).json({ code: 401, message: '未登录', data: null });
  try {
    const decoded = jwt.verify(h.slice(7), SECRET);
    if (decoded.type === 'staff') {
      const s = db.prepare('SELECT status,role,tenant_id FROM staff WHERE id=?').get(decoded.id);
      if (!s || s.status !== 'active') {
        return res.status(401).json({ code: 401, message: '账号已停用或已移除，请重新登录', data: null });
      }
    }
    req.user = decoded;
    next();
  } catch (e) { return res.status(401).json({ code: 401, message: '登录已过期，请重新登录', data: null }); }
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
  { key: 'decoration', label: '可视化装修' },
  { key: 'coupons', label: '优惠券营销' },
  { key: 'billing', label: '套餐与计费' },
  { key: 'serviceOrders', label: '服务包履约' },
  { key: 'audience', label: '人群与职工专区' },
  { key: 'grantManage', label: '权限下发配置' }
];
const PERM_PATHS = [
  [/^\/api\/v1\/tenant\/(campuses|departments)/, 'campusManage'],
  [/^\/api\/v1\/tenant\/(points-config|notice|delivery-notice|ui|delivery-fee|print-config|config)/, 'config'],
  [/^\/api\/v1\/categories/, 'categories'],
  [/^\/api\/v1\/(products|stock-logs|upload\/image)/, 'products'],
  [/^\/api\/v1\/delivery\//, 'orders'],
  [/^\/api\/v1\/returns/, 'returns'],
  [/^\/api\/v1\/staff/, 'whitelist'],
  [/^\/api\/v1\/(merchants|settlements)/, 'merchants'],
  [/^\/api\/v1\/(suppliers|purchase-orders|stock-checks)/, 'supply'],
  [/^\/api\/v1\/message\//, 'messages'],
  [/^\/api\/v1\/decoration/, 'decoration'],
  [/^\/api\/v1\/coupons/, 'coupons'],
  [/^\/api\/v1\/(plans|subscription|billing-records)/, 'billing'],
  [/^\/api\/v1\/service\//, 'serviceOrders'],
  [/^\/api\/v1\/dept-performance/, 'deptPerf'],
  [/^\/api\/v1\/audit-logs/, 'audit'],
  [/^\/api\/v1\/dashboard/, 'dashboard'],
  [/^\/api\/v1\/permissions\/grants/, 'grantManage'],
  [/^\/api\/v1\/(riders|orders)/, 'orders'],
  [/^\/api\/v1\/inventory/, 'supply'],
  [/^\/api\/v1\/payments/, 'orders'],
  [/^\/api\/v1\/recommendation-rules/, 'config'],
  [/^\/api\/v1\/rebate-bills/, 'deptPerf'],
  [/^\/api\/v1\/analytics/, 'dashboard'],
  [/^\/api\/v1\/audience/, 'audience']
];
function permOfPath(p) {
  const hit = PERM_PATHS.find(([re]) => re.test(String(p || '')));
  return hit ? hit[1] : 'config';
}
// 系统管理员最高权限：读写全开；其余角色默认全关，必须由上级逐项下发
function hasPerm(user, permKey, mode) {
  if (!user) return false;
  if (user.role === R.PLATFORM) return true;
  if (user.role !== R.HOSPITAL && user.role !== R.OPS) return false;
  const scope = user.role === R.HOSPITAL ? 'ALL' : (user.tenantId || '');
  const target = user.role === R.HOSPITAL ? R.HOSPITAL : R.OPS;
  const g = db.prepare('SELECT read_enabled,enabled FROM permission_grants WHERE scope_tenant_id=? AND target_role=? AND perm_key=?')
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
    if (adminApi && !platformOnly && !p.startsWith('/api/v1/auth/') && (u.role === R.HOSPITAL || u.role === R.OPS)) {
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
  const base = Number(tenant.base_fee) || 0;
  const threshold = Number(tenant.free_threshold) || 0;
  if (threshold > 0 && subtotal >= threshold) return 0;
  return base;
}

function genId(prefix) { return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }

// ============ 评审落地：支付渠道 / 床号规范 / 审计 ============
// 本期仅微信 + 支付宝；现金/饭卡/虚拟卡/支票/预交金只保留适配器接口，不实现、不对账
const PAYMENT_ADAPTERS = {
  wechat:      { label: '微信支付', enabled: true,  gateway: 'wechat-jsapi' },
  alipay:      { label: '支付宝',   enabled: true,  gateway: 'alipay-adapter' },
  cash:        { label: '现金',     enabled: false, gateway: 'adapter-stub' },
  meal_card:   { label: '饭卡',     enabled: false, gateway: 'adapter-stub' },
  virtual_card:{ label: '虚拟卡',   enabled: false, gateway: 'adapter-stub' },
  check:       { label: '支票',     enabled: false, gateway: 'adapter-stub' },
  prepay:      { label: '预交金',   enabled: false, gateway: 'adapter-stub' }
};
const PAY_CHANNEL_LABEL = { wechat: '微信支付（特约商户）', alipay: '支付宝（适配器）' };

// 床号规范：统一为「楼层-房号-床号」或「房号-床号」，禁止纯自由文本（评审文档 6.2）
function normalizeBedNo(raw) {
  const s = String(raw || '').trim().replace(/[\s床号]/g, '');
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
    db.prepare(`INSERT INTO audit_logs
      (tenant_id,actor,actor_role,action,target_type,target_id,detail,before_value,after_value,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(req.tid && req.tid !== 'ALL' ? req.tid : (req.user?.tenantId || ''),
        req.user?.name || 'system', req.user?.role || '', action, targetType || '', targetId || '',
        detail || '', extra.before ? JSON.stringify(extra.before) : '', extra.after ? JSON.stringify(extra.after) : '', fmt(new Date()));
  } catch (e) { console.error('audit write failed:', e.message); }
}
// ============ PRD v1.0：三维库存台账 / 支付流水 / 埋点 通用能力 ============
// 库存账按「院区 × 店铺 × 仓库」独立建账；products.stock 仍保留为兼容视图（可用量）。
const DEFAULT_WAREHOUSE = 'MAIN';
function invKey(tid, campusId, productId, merchantId = '', warehouse = DEFAULT_WAREHOUSE) {
  return [tid, campusId, productId, merchantId || '', warehouse || DEFAULT_WAREHOUSE];
}
function invRow(tid, campusId, productId, merchantId, warehouse) {
  return db.prepare(`SELECT * FROM inventory WHERE tenant_id=? AND campus_id=? AND product_id=? AND merchant_id=? AND warehouse_code=?`)
    .get(...invKey(tid, campusId, productId, merchantId, warehouse));
}
function invAvailable(r) { return r ? Math.max(0, Number(r.total_qty) - Number(r.locked_qty) - Number(r.sold_qty)) : 0; }
function invEnsure(tid, campusId, productId, merchantId, warehouse) {
  const key = invKey(tid, campusId, productId, merchantId, warehouse);
  db.prepare(`INSERT OR IGNORE INTO inventory
    (tenant_id,campus_id,merchant_id,warehouse_code,product_id,total_qty,locked_qty,sold_qty,safety_qty)
    VALUES (?,?,?,?,?,0,0,0,0)`).run(...key);
  return invRow(...key);
}
function writeStockLog(tid, productId, delta, after, operator, note, refType = '', refId = '') {
  const p = db.prepare('SELECT sku,name FROM products WHERE id=?').get(productId) || {};
  db.prepare(`INSERT INTO stock_logs
    (id,tenant_id,product_id,sku,product_name,delta,after_stock,operator,note,ref_type,ref_id,time)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(genId('sl_'), tid, productId, p.sku || '', p.name || '', delta, after, operator || 'system', note || '', refType, refId, fmt(new Date()));
}
// 下单预占：可用 = 总量 - 锁定 - 已售；不立即扣可用量
function invLock(tid, campusId, productId, merchantId, qty, ref, operator) {
  const r = invEnsure(tid, campusId, productId, merchantId);
  if (invAvailable(r) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty+?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET locked_stock=locked_stock+? WHERE id=?').run(qty, productId);
  writeStockLog(tid, productId, 0, invAvailable(invRow(tid, campusId, productId, merchantId)), operator, `下单预占 ${qty} 件`, 'order_lock', ref);
  return true;
}
// 取消 / 超时：释放预占
function invRelease(tid, campusId, productId, merchantId, qty, ref, operator) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r || Number(r.locked_qty) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty-?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET locked_stock=MAX(0,locked_stock-?) WHERE id=?').run(qty, productId);
  writeStockLog(tid, productId, 0, invAvailable(invRow(tid, campusId, productId, merchantId)), operator, `取消释放 ${qty} 件`, 'order_release', ref);
  return true;
}
// 支付成功：预占转已售
function invSell(tid, campusId, productId, merchantId, qty, ref) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r || Number(r.locked_qty) < qty) return false;
  db.prepare('UPDATE inventory SET locked_qty=locked_qty-?,sold_qty=sold_qty+?,updated_at=? WHERE id=?')
    .run(qty, qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET stock=MAX(0,stock-?),locked_stock=MAX(0,locked_stock-?),sold_count=sold_count+? WHERE id=?')
    .run(qty, qty, qty, productId);
  writeStockLog(tid, productId, -qty, invAvailable(invRow(tid, campusId, productId, merchantId)), 'payment', `支付转已售 ${qty} 件`, 'order_paid', ref);
  return true;
}
// 退款通过：已售回补，关联退款单
function invRefund(tid, campusId, productId, merchantId, qty, refundId) {
  const r = invRow(tid, campusId, productId, merchantId);
  if (!r) return false;
  db.prepare('UPDATE inventory SET sold_qty=MAX(0,sold_qty-?),updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET stock=stock+?,sold_count=MAX(0,sold_count-?) WHERE id=?').run(qty, qty, productId);
  writeStockLog(tid, productId, qty, invAvailable(invRow(tid, campusId, productId, merchantId)), 'refund_audit', `退款回补 ${qty} 件`, 'refund', refundId);
  return true;
}
// 手工补货：写入院区维度账，留痕操作人与备注
function invRestock(tid, campusId, productId, merchantId, qty, operator, note) {
  const r = invEnsure(tid, campusId, productId, merchantId);
  db.prepare('UPDATE inventory SET total_qty=total_qty+?,updated_at=? WHERE id=?').run(qty, fmt(new Date()), r.id);
  db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(qty, productId);
  writeStockLog(tid, productId, qty, invAvailable(invRow(tid, campusId, productId, merchantId)), operator, note || '手工补货', 'restock', productId);
}
// 支付流水：每笔订单可追溯，按日对账
function payTxWrite(order, channel, status, transactionId, amount) {
  const outTradeNo = order.transaction_id || order.id;
  const existing = db.prepare('SELECT * FROM payment_transactions WHERE tenant_id=? AND out_trade_no=?').get(order.tenant_id, outTradeNo);
  if (existing) {
    if (existing.status === status) return existing;
    db.prepare(`UPDATE payment_transactions SET status=?,transaction_id=?,amount=?,paid_at=?,raw=? WHERE id=?`)
      .run(status, transactionId || '', Number(amount ?? order.total_amount), status === 'success' ? fmt(new Date()) : '', JSON.stringify({ orderId: order.id }), existing.id);
    return db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(existing.id);
  }
  const id = genId('ptx_');
  db.prepare(`INSERT INTO payment_transactions
    (id,tenant_id,order_id,channel,out_trade_no,transaction_id,amount,status,paid_at,raw,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, order.tenant_id, order.id, channel, outTradeNo, transactionId || '',
      Number(amount ?? order.total_amount), status, status === 'success' ? fmt(new Date()) : '',
      JSON.stringify({ orderId: order.id }), fmt(new Date()));
  return db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(id);
}
// 关键行为埋点：不做个人画像，仅记录事件与业务参数
function trackEvent(tid, event, openid, params) {
  try {
    db.prepare('INSERT INTO analytics_events (tenant_id,event,openid,params,created_at) VALUES (?,?,?,?,?)')
      .run(tid || '', String(event || ''), openid || '', JSON.stringify(params || {}), fmt(new Date()));
  } catch (e) { console.error('analytics write failed:', e.message); }
}
// 15 分钟未支付自动关单并释放预占（启动时 + 每次请求惰性扫描）
function closeExpiredOrders() {
  try {
    // created_at 由 fmt() 写入北京时间，SQL 侧统一用 +8 hours 对齐，避免依赖服务器时区
    const expired = db.prepare(`SELECT * FROM orders WHERE pay_status='unpaid' AND status='pending_payment'
      AND created_at <= datetime('now','+8 hours','-15 minutes')`).all();
    for (const o of expired) {
      const tx = db.transaction(() => {
        const upd = db.prepare("UPDATE orders SET status='cancelled',auto_closed_at=? WHERE id=? AND status='pending_payment'").run(fmt(new Date()), o.id);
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
          if (p.goods_type === 'service') db.prepare('UPDATE products SET sold_count=MAX(0,sold_count-?) WHERE id=?').run(it.qty, it.product_id);
          else invRelease(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id, 'timeout_job');
        });
        payTxWrite(o, String(o.pay_channel || '').includes('支付宝') ? 'alipay' : 'wechat', 'closed', '', o.total_amount);
      });
      tx();
    }
    if (expired.length) console.log(`[auto-close] 已关闭 ${expired.length} 笔超时订单`);
  } catch (e) { console.error('auto close failed:', e.message); }
}

function jsonArray(v) { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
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
  return out.length ? out : (fallback || ['bed', 'pickup']);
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
    orderSeqCache = { day, last: max ? (parseInt(String(max).slice(11), 10) || 0) : 0 };
  }
  orderSeqCache.last += 1;
  return `ORD${day}${String(orderSeqCache.last).padStart(3, '0')}`;
}

// ================= 健康检查 =================
app.get('/api/v1/health', (req, res) => ok(res, { status: 'ok', time: new Date().toISOString() }));

// ================= 认证 =================
app.post('/api/v1/auth/login', (req, res) => {
  const { phone, password } = req.body || {};
  if (!phone || !password) return fail(res, '请输入手机号与密码');
  const pa = db.prepare('SELECT * FROM platform_accounts WHERE phone=?').get(String(phone).trim());
  if (pa) {
    if (!verifyPassword(password, pa.password)) return fail(res, '账号或密码错误', 401);
    const token = sign({ type: 'platform', id: pa.id, role: R.PLATFORM, name: pa.name, phone: pa.phone, tenantId: '' });
    return ok(res, { token, user: { id: pa.id, name: pa.name, phone: pa.phone, role: R.PLATFORM, tenantId: '', scopes: [] } });
  }
  const s = db.prepare('SELECT * FROM staff WHERE phone=?').get(String(phone).trim());
  if (!s) return fail(res, '该手机号不在白名单，无法登录', 401);
  if (s.status !== 'active') return fail(res, '该账号已停用，请联系医院管理员', 401);
  if (!verifyPassword(password, s.password)) return fail(res, '账号或密码错误', 401);
  const scopes = db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(s.id);
  const token = sign({ type: 'staff', id: s.id, role: s.role, name: s.name, phone: s.phone, tenantId: s.tenant_id });
  ok(res, { token, user: { id: s.id, name: s.name, phone: s.phone, role: s.role, tenantId: s.tenant_id, scopes } });
});

// 患者/家属：手机号 + 姓名即可（无需密码），订单按手机号归属
app.post('/api/v1/auth/patient-login', (req, res) => {
  if (process.env.DEMO_PATIENT_LOGIN !== 'true') {
    return fail(res, '生产环境已禁用免验证手机号登录，请使用微信授权登录', 403);
  }
  const { phone, name, appid } = req.body || {};
  if (!phone || !/^1\d{10}$/.test(String(phone))) return fail(res, '请输入正确的 11 位手机号');
  if (!name || String(name).trim().length < 1) return fail(res, '请输入姓名');
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(appid);
  if (!t) return fail(res, '未知租户', 404);
  const token = sign({ type: 'patient', id: 'pt_' + phone, role: R.USER, name: String(name).trim(), phone: String(phone), openid: 'ph_' + phone, tenantId: t.id });
  ok(res, { token, user: { id: 'pt_' + phone, name: String(name).trim(), phone: String(phone), role: R.USER, tenantId: t.id, openid: 'ph_' + phone, scopes: [] } });
});

// ================= 定位与院区匹配 =================
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function nearestCampus(tenantId, lat, lng) {
  const list = db.prepare('SELECT * FROM campuses WHERE tenant_id=? AND latitude!=0 AND longitude!=0').all(tenantId)
    .map(c => ({
      id: c.id, name: c.name, address: c.address,
      latitude: Number(c.latitude), longitude: Number(c.longitude),
      distanceKm: Math.round(haversineKm(lat, lng, Number(c.latitude), Number(c.longitude)) * 100) / 100,
      departments: db.prepare('SELECT id,name FROM departments WHERE campus_id=? ORDER BY sort').all(c.id)
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
  return list.length ? list[0] : null;
}

// 公开接口：登录前即可按定位匹配最近院区
app.get('/api/v1/mp/nearest-campus', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return fail(res, '缺少有效的经纬度');
  ok(res, {
    tenantId: t.id,
    nearest: nearestCampus(t.id, lat, lng),
    campuses: db.prepare('SELECT id,name,address FROM campuses WHERE tenant_id=? ORDER BY sort').all(t.id)
  });
});

// 微信授权登录：wx.login 的 code + 定位 → openid 身份 + 自动匹配院区
app.post('/api/v1/auth/wx-login', async (req, res) => {
  const { code, nickname, avatar, latitude, longitude, appid } = req.body || {};
  if (!code) return fail(res, '缺少微信登录凭证 code');
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(appid);
  if (!t) return fail(res, '未知租户', 404);

  let openid = '';
  let demo = true;
  if (process.env.WECHAT_APPID && process.env.WECHAT_SECRET) {
    // 生产模式：用 code 调微信 jscode2session 换取稳定 openid
    try {
      const url = 'https://api.weixin.qq.com/sns/jscode2session?appid=' + encodeURIComponent(process.env.WECHAT_APPID) +
        '&secret=' + encodeURIComponent(process.env.WECHAT_SECRET) +
        '&js_code=' + encodeURIComponent(code) + '&grant_type=authorization_code';
      const r = await fetch(url);
      const j = await r.json();
      if (!j || j.errcode || !j.openid) return fail(res, '微信登录失败：' + (j && j.errmsg ? j.errmsg : '无法换取 openid'), 401);
      openid = j.openid;
      demo = false;
    } catch (e) {
      return fail(res, '微信接口调用失败', 500);
    }
  } else {
    // 演示模式：未配置 AppID/Secret 时使用固定 openid，便于本地联调
    openid = 'wx_demo_patient';
  }

  const rawLat = latitude !== undefined && latitude !== null && String(latitude).trim() !== '';
  const rawLng = longitude !== undefined && longitude !== null && String(longitude).trim() !== '';
  const lat = rawLat ? Number(latitude) : NaN, lng = rawLng ? Number(longitude) : NaN;
  const hasGeo = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
  const matched = hasGeo ? nearestCampus(t.id, lat, lng) : null;
  const nick = String(nickname || '').trim() || '微信用户';

  db.prepare(`INSERT INTO patients (openid,tenant_id,nickname,avatar,latitude,longitude,campus_id,last_login_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(openid) DO UPDATE SET tenant_id=excluded.tenant_id, nickname=excluded.nickname, avatar=excluded.avatar,
      latitude=excluded.latitude, longitude=excluded.longitude, campus_id=excluded.campus_id, last_login_at=excluded.last_login_at`)
    .run(openid, t.id, nick, String(avatar || ''), hasGeo ? lat : 0, hasGeo ? lng : 0, matched ? matched.id : '', fmt(new Date()));

  const token = sign({ type: 'patient', id: 'pt_' + openid, role: R.USER, name: nick, phone: '', openid, tenantId: t.id });
  ok(res, {
    token, demo,
    user: { id: 'pt_' + openid, name: nick, phone: '', role: R.USER, tenantId: t.id, openid, avatar: String(avatar || ''), scopes: [] },
    matchedCampus: matched
  });
});

app.post('/api/v1/auth/sms/send', (req, res) => {
  const { phone } = req.body || {};
  if (!phone || !/^1\d{10}$/.test(String(phone))) return fail(res, '手机号格式不正确');
  const code = String(Math.floor(100000 + Math.random() * 900000));
  db.prepare('INSERT INTO sms_codes (phone,code,expires_at) VALUES (?,?,?) ON CONFLICT(phone) DO UPDATE SET code=excluded.code, expires_at=excluded.expires_at')
    .run(String(phone), code, Date.now() + 5 * 60 * 1000);
  // 演示环境直接回传验证码；生产接入真实短信网关后应移除 demoCode
  ok(res, { sent: true, expiresIn: 300, demoCode: code });
});

app.post('/api/v1/auth/password', auth, requireRole(...STAFF_ROLES), (req, res) => {
  const { oldPassword, newPassword, smsCode } = req.body || {};
  if (!oldPassword || !newPassword || !smsCode) return fail(res, '请完整填写原密码、新密码与验证码');
  if (String(newPassword).length < 6) return fail(res, '新密码至少 6 位');
  const table = req.user.type === 'platform' ? 'platform_accounts' : 'staff';
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.user.id);
  if (!row) return fail(res, '账号不存在', 404);
  if (!verifyPassword(oldPassword, row.password)) return fail(res, '原密码不正确');
  const sms = db.prepare('SELECT * FROM sms_codes WHERE phone=?').get(req.user.phone);
  if (!sms || sms.code !== String(smsCode)) return fail(res, '短信验证码不正确');
  if (sms.expires_at < Date.now()) return fail(res, '短信验证码已过期');
  db.prepare(`UPDATE ${table} SET password=? WHERE id=?`).run(hashPassword(newPassword), req.user.id);
  db.prepare('DELETE FROM sms_codes WHERE phone=?').run(req.user.phone);
  ok(res, { changed: true });
});

app.get('/api/v1/auth/me', auth, (req, res) => {
  const u = req.user;
  let scopes = [];
  if (u.type === 'staff') scopes = db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(u.id);
  // 系统管理员全开；其余角色按「读权限」决定菜单可见性，默认全关。
  // 患者 / 骑手的小程序业务菜单不受管理端下发影响。
  const guard = key => hasPerm(u, key, 'read');
  const perms = Object.fromEntries(CONFIG_MODULES.map(m => [m.key, guard(m.key)]));
  perms.orders = perms.orders || u.role === R.RIDER || u.role === R.USER;
  perms.returns = perms.returns || u.role === R.USER;
  perms.tenants = u.role === R.PLATFORM;
  perms.deliveries = perms.orders || u.role === R.RIDER;
  ok(res, { ...u, scopes, perms });
});

// ==================== 配置权逐级下发：平台→医院、医院→运营 ====================
app.get('/api/v1/permissions/grants', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const u = req.user;
  const view = u.role === R.PLATFORM ? 'platform' : u.role === R.HOSPITAL ? 'hospital' : 'ops';
  const scope = u.role === R.PLATFORM ? 'ALL' : (u.tenantId || '');
  const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
  const rows = db.prepare('SELECT perm_key,read_enabled,enabled FROM permission_grants WHERE scope_tenant_id=? AND target_role=?')
    .all(scope, target);
  const map = Object.fromEntries(rows.map(r => [r.perm_key, { read: !!r.read_enabled, write: !!r.enabled }]));
  ok(res, {
    view, scope, target,
    modules: CONFIG_MODULES.map(m => ({
      key: m.key, label: m.label,
      readEnabled: !!map[m.key]?.read, writeEnabled: !!map[m.key]?.write
    })),
    canManage: hasConfigPerm(u, 'grantManage')
  });
});

app.patch('/api/v1/permissions/grants', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), requireConfigPerm('grantManage'), (req, res) => {
  const u = req.user;
  if (u.role === R.OPS) return fail(res, '运营管理员无权配置权限下发', 403);
  const scope = u.role === R.PLATFORM ? 'ALL' : (u.tenantId || '');
  if (!scope || (u.role !== R.PLATFORM && scope === 'ALL')) return fail(res, '请先选择具体租户');
  const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const tx = db.transaction(() => {
    items.forEach(it => {
      const key = String(it?.key || '');
      if (!CONFIG_MODULES.some(m => m.key === key)) return;
      const read = it.read ? 1 : 0, write = it.write ? 1 : 0;
      const exists = db.prepare('SELECT id FROM permission_grants WHERE scope_tenant_id=? AND target_role=? AND perm_key=?')
        .get(scope, target, key);
      if (exists) {
        db.prepare('UPDATE permission_grants SET read_enabled=?,enabled=?,granted_by=?,granted_at=? WHERE id=?')
          .run(read, write, u.id, fmt(new Date()), exists.id);
      } else {
        db.prepare(`INSERT INTO permission_grants (id,scope_tenant_id,target_role,perm_key,read_enabled,enabled,granted_by,granted_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(genId('pg_'), scope, target, key, read, write, u.id, fmt(new Date()));
      }
    });
  });
  tx();
  recordAudit(req, 'permission_grant_update', 'permission', scope + ':' + target, `更新 ${items.length} 项权限下发（读/写）`);
  ok(res, { updated: items.length });
});

// ================= 租户 =================
app.get('/api/v1/tenant/resolve', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  ok(res, {
    tenantId: t.id, code: t.code, name: t.name,
    config: {
      brand: t.name, theme: t.ui_preset, bannerTitle: t.banner_title, bannerSub: t.banner_sub,
      serviceHours: t.service_hours, hotline: t.contact_phone,
      baseFee: Number(t.base_fee), freeThreshold: Number(t.free_threshold),
      notice: { enabled: !!t.notice_enabled, title: t.notice_title, items: JSON.parse(t.notice_items || '[]') }
    }
  });
});

function tenantConfigPayload(t) {
  const campuses = db.prepare('SELECT id,name,min_order_amount FROM campuses WHERE tenant_id=? ORDER BY sort').all(t.id)
    .map(c => ({
      id: c.id, name: c.name, minOrderAmount: Number(c.min_order_amount) || 0,
      departments: db.prepare("SELECT * FROM departments WHERE campus_id=? AND status='active' ORDER BY sort").all(c.id)
        .map(d => ({
          id: d.id, name: d.name, code: d.code, building: d.building, floor: d.floor,
          aliases: jsonArray(d.aliases), isIcu: !!d.is_icu, isIsolation: !!d.is_isolation,
          needNurseCollect: !!d.need_nurse_collect, deliveryWindow: d.delivery_window,
          nursePhone: d.nurse_phone, bedCount: d.bed_count, deliveryNotice: d.delivery_notice,
          deliveryGroup: d.delivery_group, version: d.version, effectiveFrom: d.effective_from
        }))
    }));
  return {
    id: t.id, name: t.name, code: t.code, appid: t.appid, subMchid: t.sub_mchid,
    contactPhone: t.contact_phone, serviceHours: t.service_hours,
    baseFee: Number(t.base_fee), freeThreshold: Number(t.free_threshold),
    pointsRate: Number(t.points_rate) || 1,
    rebateUnitPrice: Number(t.rebate_unit_price) || 0.01,
    audienceEnabled: !!t.audience_enabled,
    paymentAdapters: PAYMENT_ADAPTERS,
    uiPreset: t.ui_preset, bannerTitle: t.banner_title, bannerSub: t.banner_sub,
    notice: { enabled: !!t.notice_enabled, title: t.notice_title, items: jsonArray(t.notice_items) },
    // FR-DLV-004：配送说明按「时段 / 交接 / 费用 / 退换」四条下发，改后小程序即时生效
    deliveryNotice: {
      title: t.delivery_notice_title || t.notice_title || '',
      items: jsonArray(t.delivery_notice_items),
      version: Number(t.delivery_notice_version) || 1
    },
    autoPrint: !!t.auto_print,
    printCopies: Number(t.print_copies) || 1,
    subscription: (() => {
      const s = db.prepare(`SELECT s.*, p.name plan_name FROM tenant_subscriptions s
        JOIN plans p ON p.id=s.plan_id WHERE s.tenant_id=?`).get(t.id);
      if (!s) return null;
      const days = Math.ceil((new Date(s.expire_at).getTime() - Date.now()) / 86400000);
      return { ...camel(s), daysLeft: days, expiring: days <= 30 };
    })(),
    // 患者端订阅消息授权只需要模板 ID 与场景，不暴露后台维护字段
    messageTemplates: db.prepare("SELECT scene,template_id,enabled FROM message_templates WHERE tenant_id=? AND enabled=1").all(t.id)
      .map(m => ({ scene: m.scene, templateId: m.template_id, enabled: !!m.enabled })),
    campuses
  };
}

app.get('/api/v1/tenant/config', auth, tenant, (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const t = getTenantOrFail(req.tid);
  if (!t) return fail(res, '租户不存在', 404);
  ok(res, tenantConfigPayload(t));
});

app.get('/api/v1/tenants', auth, requireRole(R.PLATFORM), (req, res) => {
  const list = db.prepare('SELECT * FROM tenants ORDER BY created_at').all().map(t => ({
    id: t.id, name: t.name, code: t.code, appid: t.appid, subMchid: t.sub_mchid,
    contactPhone: t.contact_phone, serviceHours: t.service_hours,
    baseFee: Number(t.base_fee), freeThreshold: Number(t.free_threshold),
    staffCount: db.prepare('SELECT COUNT(*) c FROM staff WHERE tenant_id=?').get(t.id).c,
    productCount: db.prepare('SELECT COUNT(*) c FROM products WHERE tenant_id=?').get(t.id).c,
    orderCount: db.prepare('SELECT COUNT(*) c FROM orders WHERE tenant_id=?').get(t.id).c
  }));
  ok(res, list);
});

app.post('/api/v1/tenants', auth, requireRole(R.PLATFORM), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const code = String(b.code || '').trim().toUpperCase();
  if (!name || !code) return fail(res, '请填写医院名称与租户编码');
  if (db.prepare('SELECT 1 FROM tenants WHERE code=?').get(code)) return fail(res, '租户编码已存在');
  const baseFee = Number(b.baseFee ?? 3), freeThreshold = Number(b.freeThreshold ?? 38);
  if (!Number.isFinite(baseFee) || baseFee < 0 || !Number.isFinite(freeThreshold) || freeThreshold < 0) return fail(res, '配送费配置必须是非负数字');
  const campusName = String(b.campusName || '主院区').trim();
  const deptName = String(b.departmentName || '内科一病区').trim();
  if (!campusName || !deptName) return fail(res, '请填写首个院区与病区名称');
  const adminPhone = String(b.adminPhone || '').trim();
  if (adminPhone && !/^1\d{10}$/.test(adminPhone)) return fail(res, '管理员手机号格式不正确');
  if (adminPhone && db.prepare('SELECT 1 FROM staff WHERE phone=?').get(adminPhone)) return fail(res, '该手机号已在白名单中');

  const tid = genId('t_'), cid = genId('c_'), did = genId('d_');
  const appid = 'wx_' + code.toLowerCase().replace(/[^a-z0-9]/g, '') + '_' + Date.now().toString(36).slice(-4);
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO tenants (id,name,code,appid,sub_mchid,contact_phone,service_hours,base_fee,free_threshold,ui_preset,banner_title,banner_sub,notice_enabled,notice_title,notice_items)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(tid, name, code, appid, String(b.subMchid || ''),
      String(b.contactPhone || ''), String(b.serviceHours || '08:00 - 20:00'), baseFee, freeThreshold, 'medical_blue',
      name + ' · 住院生活物资院内直供', '下单后由院内配送员按病区床号配送至护士站或床旁', 1, '病区物资配送服务说明',
      JSON.stringify(['配送时段：' + (b.serviceHours || '08:00 - 20:00') + '，下单后预计 30-45 分钟内送达对应病区。',
        '交接规范：隔离病房及重症监护病区统一交由病区护士站代收转交。']));
    db.prepare('INSERT INTO campuses (id,tenant_id,name,sort) VALUES (?,?,?,1)').run(cid, tid, campusName);
    db.prepare('INSERT INTO departments (id,tenant_id,campus_id,name,sort) VALUES (?,?,?,?,1)').run(did, tid, cid, deptName);
    if (adminPhone) {
      const sid = genId('sw_');
      db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)')
        .run(sid, tid, String(b.adminName || '医院管理员'), adminPhone, hashPassword('123456'), R.HOSPITAL, 'active');
      db.prepare('INSERT INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)').run(sid, cid, did);
    }
  });
  tx();
  ok(res, { id: tid, appid, code, initialPassword: adminPhone ? '123456' : null });
});

app.patch('/api/v1/tenant/delivery-fee', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const baseFee = Number(req.body?.baseFee), freeThreshold = Number(req.body?.freeThreshold);
  if (!Number.isFinite(baseFee) || baseFee < 0) return fail(res, '配送费必须是非负数字');
  if (!Number.isFinite(freeThreshold) || freeThreshold < 0) return fail(res, '免配送费门槛必须是非负数字');
  db.prepare('UPDATE tenants SET base_fee=?, free_threshold=? WHERE id=?').run(baseFee, freeThreshold, req.tid);
  ok(res, { baseFee, freeThreshold });
});

// 科室业绩积分系数与返还单价：财务配置，不写死在代码中
app.patch('/api/v1/tenant/points-config', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const rate = Number(req.body?.pointsRate);
  const unit = Number(req.body?.rebateUnitPrice);
  if (!Number.isFinite(rate) || rate <= 0) return fail(res, '积分系数必须大于 0');
  if (!Number.isFinite(unit) || unit < 0) return fail(res, '返还单价必须是非负数字');
  db.prepare('UPDATE tenants SET points_rate=?,rebate_unit_price=? WHERE id=?').run(rate, unit, req.tid);
  recordAudit(req, 'points_config_update', 'tenant', req.tid, `积分系数 ${rate}，返还单价 ${unit}`);
  ok(res, { pointsRate: rate, rebateUnitPrice: unit });
});

app.patch('/api/v1/tenant/notice', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const title = String(req.body?.title || '').trim();
  const items = Array.isArray(req.body?.items) ? req.body.items.map(s => String(s).trim()).filter(Boolean) : [];
  if (!title) return fail(res, '弹窗标题不能为空');
  if (!items.length) return fail(res, '请至少填写一条说明条款');
  db.prepare('UPDATE tenants SET notice_title=?, notice_items=?, notice_enabled=1 WHERE id=?').run(title, JSON.stringify(items), req.tid);
  ok(res, { title, items });
});

app.patch('/api/v1/tenant/ui', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const cur = getTenantOrFail(req.tid);
  if (!cur) return fail(res, '租户不存在', 404);
  const preset = b.preset ? String(b.preset) : cur.ui_preset;
  const bt = b.bannerTitle !== undefined ? String(b.bannerTitle) : cur.banner_title;
  const bs = b.bannerSub !== undefined ? String(b.bannerSub) : cur.banner_sub;
  db.prepare('UPDATE tenants SET ui_preset=?, banner_title=?, banner_sub=? WHERE id=?').run(preset, bt, bs, req.tid);
  ok(res, { preset, bannerTitle: bt, bannerSub: bs });
});

// 自动打印设置：运营管理员开启后，前端轮询新订单自动打印并推进到备货
app.patch('/api/v1/tenant/print-config', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL, R.OPS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const autoPrint = req.body?.autoPrint ? 1 : 0;
  const copies = parseInt(req.body?.printCopies, 10);
  if (!Number.isInteger(copies) || copies < 1 || copies > 10) return fail(res, '打印份数需为 1-10 之间的整数');
  db.prepare('UPDATE tenants SET auto_print=?, print_copies=? WHERE id=?').run(autoPrint, copies, req.tid);
  ok(res, { autoPrint: !!autoPrint, printCopies: copies });
});

// ==================== 院区管理：新增 / 删减（仅系统管理员、医院管理员） ====================
app.get('/api/v1/tenant/campuses', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const list = db.prepare('SELECT * FROM campuses WHERE tenant_id=? ORDER BY sort,name').all(req.tid);
  ok(res, list.map(c => {
    const departmentCount = db.prepare('SELECT COUNT(*) c FROM departments WHERE campus_id=?').get(c.id).c;
    const orderCount = db.prepare('SELECT COUNT(*) c FROM orders WHERE campus_id=?').get(c.id).c;
    const perfCount = db.prepare('SELECT COUNT(*) c FROM dept_perf_daily WHERE campus_id=?').get(c.id).c
      + db.prepare('SELECT COUNT(*) c FROM dept_perf_month WHERE campus_id=?').get(c.id).c;
    return {
      id: c.id, name: c.name, address: c.address, latitude: Number(c.latitude) || 0,
      longitude: Number(c.longitude) || 0, minOrderAmount: Number(c.min_order_amount) || 0,
      departmentCount, orderCount, deletable: orderCount === 0 && perfCount === 0
    };
  }));
});

app.post('/api/v1/tenant/campuses', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return fail(res, '请填写院区名称');
  if (db.prepare('SELECT 1 FROM campuses WHERE tenant_id=? AND name=?').get(req.tid, name)) return fail(res, '该租户已存在同名院区');
  const lat = Number(b.latitude ?? 0), lng = Number(b.longitude ?? 0), min = Number(b.minOrderAmount ?? 0);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(min) || min < 0) return fail(res, '坐标或起送金额格式不正确');
  const id = genId('c_');
  const sort = db.prepare('SELECT COUNT(*) c FROM campuses WHERE tenant_id=?').get(req.tid).c + 1;
  db.prepare('INSERT INTO campuses (id,tenant_id,name,sort,latitude,longitude,address,min_order_amount) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, req.tid, name, sort, lat, lng, String(b.address || '').trim(), min);
  recordAudit(req, 'campus_create', 'campus', id, `新增院区 ${name}`);
  ok(res, { id, name });
});

app.delete('/api/v1/tenant/campuses/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const id = req.params.id;
  const c = db.prepare('SELECT * FROM campuses WHERE id=? AND tenant_id=?').get(id, req.tid);
  if (!c) return fail(res, '院区不存在', 404);
  const total = db.prepare('SELECT COUNT(*) c FROM campuses WHERE tenant_id=?').get(req.tid).c;
  if (total <= 1) return fail(res, '至少保留一个院区，不能删除最后一个院区');
  const orderCount = db.prepare('SELECT COUNT(*) c FROM orders WHERE campus_id=?').get(id).c;
  if (orderCount > 0) return fail(res, `该院区存在 ${orderCount} 笔历史订单，不能删除`);
  const perfCount = db.prepare('SELECT COUNT(*) c FROM dept_perf_daily WHERE campus_id=?').get(id).c
    + db.prepare('SELECT COUNT(*) c FROM dept_perf_month WHERE campus_id=?').get(id).c;
  if (perfCount > 0) return fail(res, '该院区已有科室业绩汇总，不能删除');
  const deptCount = db.prepare('SELECT COUNT(*) c FROM departments WHERE campus_id=?').get(id).c;
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM product_listings WHERE department_id IN (SELECT id FROM departments WHERE campus_id=?)').run(id);
    db.prepare('DELETE FROM staff_scopes WHERE department_id IN (SELECT id FROM departments WHERE campus_id=?)').run(id);
    db.prepare("UPDATE patients SET campus_id='', department_id='' WHERE campus_id=?").run(id);
    db.prepare('DELETE FROM departments WHERE campus_id=?').run(id);
    db.prepare('DELETE FROM product_listings WHERE campus_id=?').run(id);
    db.prepare('DELETE FROM staff_scopes WHERE campus_id=?').run(id);
    db.prepare('DELETE FROM shop_pages WHERE campus_id=?').run(id);
    db.prepare('DELETE FROM splash_screens WHERE campus_id=?').run(id);
    db.prepare('DELETE FROM campuses WHERE id=?').run(id);
  });
  tx();
  recordAudit(req, 'campus_delete', 'campus', id, `删除院区 ${c.name}（含 ${deptCount} 个病区）`);
  ok(res, { id, deletedDepartments: deptCount });
});

app.post('/api/v1/tenant/departments', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const campusId = String(req.body?.campusId || '');
  const name = String(req.body?.name || '').trim();
  if (!campusId || !name) return fail(res, '请选择院区并填写病区名称');
  const campus = db.prepare('SELECT * FROM campuses WHERE id=? AND tenant_id=?').get(campusId, req.tid);
  if (!campus) return fail(res, '院区不存在', 404);
  if (db.prepare('SELECT 1 FROM departments WHERE campus_id=? AND name=?').get(campusId, name)) return fail(res, '该院区已存在同名病区');
  const did = genId('d_');
  const sort = db.prepare('SELECT COUNT(*) c FROM departments WHERE campus_id=?').get(campusId).c + 1;
  db.prepare('INSERT INTO departments (id,tenant_id,campus_id,name,sort) VALUES (?,?,?,?,?)').run(did, req.tid, campusId, name, sort);
  ok(res, { id: did, name, campusId });
});

// 起送金额：按院区配置，未达不可下单（P1-3）
app.patch('/api/v1/tenant/campuses/:campusId/min-order', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const c = db.prepare('SELECT * FROM campuses WHERE id=? AND tenant_id=?').get(req.params.campusId, req.tid);
  if (!c) return fail(res, '院区不存在', 404);
  const amount = Number(req.body?.minOrderAmount);
  if (!Number.isFinite(amount) || amount < 0) return fail(res, '起送金额必须是非负数字');
  db.prepare('UPDATE campuses SET min_order_amount=? WHERE id=?').run(amount, c.id);
  recordAudit(req, 'campus_min_order_update', 'campus', c.id, `${c.name} 起送金额调整为 ${amount.toFixed(2)} 元`);
  ok(res, { campusId: c.id, minOrderAmount: amount });
});

// 病区主数据：四级编码 / 别名 / 业务属性 / 停用不删除 / 版本递增（评审文档 6.2）
app.patch('/api/v1/tenant/departments/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(req.params.id, req.tid);
  if (!d) return fail(res, '病区不存在', 404);
  const b = req.body || {};
  const code = b.code !== undefined ? String(b.code).trim() : d.code;
  if (code && db.prepare('SELECT 1 FROM departments WHERE tenant_id=? AND code=? AND id<>?').get(req.tid, code, d.id)) {
    return fail(res, '病区编码已存在');
  }
  const flag = (v, def) => v === undefined ? def : (v ? 1 : 0);
  const status = b.status && ['active', 'disabled'].includes(b.status) ? b.status : d.status;
  const nextVersion = (Number(d.version) || 1) + 1;
  db.prepare(`UPDATE departments SET code=?,building=?,floor=?,aliases=?,is_icu=?,is_isolation=?,
    need_nurse_collect=?,delivery_window=?,nurse_phone=?,bed_count=?,delivery_notice=?,delivery_group=?,
    status=?,version=? WHERE id=?`).run(
    code,
    b.building !== undefined ? String(b.building) : d.building,
    b.floor !== undefined ? String(b.floor) : d.floor,
    b.aliases !== undefined ? JSON.stringify(Array.isArray(b.aliases) ? b.aliases : []) : d.aliases,
    flag(b.isIcu, d.is_icu), flag(b.isIsolation, d.is_isolation), flag(b.needNurseCollect, d.need_nurse_collect),
    b.deliveryWindow !== undefined ? String(b.deliveryWindow) : d.delivery_window,
    b.nursePhone !== undefined ? String(b.nursePhone) : d.nurse_phone,
    b.bedCount !== undefined ? parseInt(b.bedCount, 10) || 0 : d.bed_count,
    b.deliveryNotice !== undefined ? String(b.deliveryNotice) : d.delivery_notice,
    b.deliveryGroup !== undefined ? String(b.deliveryGroup) : d.delivery_group,
    status, nextVersion, d.id
  );
  recordAudit(req, 'department_master_update', 'department', d.id, `${d.name} 主数据更新至 v${nextVersion}`);
  ok(res, { id: d.id, version: nextVersion });
});

// ============ 商品类目树：type / 资质 / 配送 / 院感 / 积分系数 ============
function categoryPayload(c) {
  return {
    ...camel(c),
    requiredCerts: jsonArray(c.required_certs), deliveryAttrs: jsonArray(c.delivery_attrs),
    infectionControl: jsonArray(c.infection_control), audienceScope: jsonArray(c.audience_scope)
  };
}
function validateCategoryBody(b, tid, excludeId = '') {
  const name = String(b.name || '').trim();
  const code = String(b.code || '').trim().toUpperCase();
  const type = String(b.type || 'goods');
  if (!name || !code) return { error: '请填写类目名称与编码' };
  if (!['goods', 'service', 'virtual', 'navigation'].includes(type)) return { error: '类目 type 只能是 goods / service / virtual / navigation' };
  const level = parseInt(b.level, 10);
  if (!Number.isInteger(level) || level < 1 || level > 3) return { error: '类目层级不得超过 3 级' };
  if (db.prepare('SELECT 1 FROM categories WHERE tenant_id=? AND code=? AND id<>?').get(tid, code, excludeId)) {
    return { error: '类目编码已存在' };
  }
  const parentId = String(b.parentId || '');
  if (parentId) {
    const parent = db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(parentId, tid);
    if (!parent) return { error: '父类目不存在' };
    if (parent.level >= level) return { error: '子类目层级必须大于父类目' };
  }
  return { name, code, type, level, parentId };
}
app.get('/api/v1/categories', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const { sql, args } = tenantClause(req.tid);
  const rows = db.prepare(`SELECT * FROM categories WHERE 1=1 ${sql} ORDER BY level,sort`).all(...args);
  ok(res, rows.map(categoryPayload));
});
app.post('/api/v1/categories', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const v = validateCategoryBody(b, req.tid);
  if (v.error) return fail(res, v.error);
  const id = genId('cat_');
  db.prepare(`INSERT INTO categories
    (id,tenant_id,parent_id,level,name,code,type,qualification_type,required_certs,delivery_attrs,
     refund_policy,infection_control,points_rate,audience_scope,sort,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active')`).run(
    id, req.tid, v.parentId, v.level, v.name, v.code, v.type,
    String(b.qualificationType || ''), JSON.stringify(Array.isArray(b.requiredCerts) ? b.requiredCerts : []),
    JSON.stringify(Array.isArray(b.deliveryAttrs) ? b.deliveryAttrs : []),
    String(b.refundPolicy || '未拆封可退'),
    JSON.stringify(Array.isArray(b.infectionControl) ? b.infectionControl : []),
    Number(b.pointsRate === undefined ? 1 : b.pointsRate) || 1,
    JSON.stringify(Array.isArray(b.audienceScope) ? b.audienceScope : ['patient', 'family']),
    parseInt(b.sort, 10) || 1
  );
  recordAudit(req, 'category_create', 'category', id, `${v.name}（${v.type}）`);
  ok(res, { id });
});
app.patch('/api/v1/categories/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const c = db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(req.params.id, req.tid);
  if (!c) return fail(res, '类目不存在', 404);
  const b = req.body || {};
  const v = validateCategoryBody({ ...camel(c), ...b }, req.tid, c.id);
  if (v.error) return fail(res, v.error);
  db.prepare(`UPDATE categories SET parent_id=?,level=?,name=?,code=?,type=?,qualification_type=?,
    required_certs=?,delivery_attrs=?,refund_policy=?,infection_control=?,points_rate=?,audience_scope=?,
    sort=?,status=? WHERE id=?`).run(
    v.parentId, v.level, v.name, v.code, v.type,
    b.qualificationType !== undefined ? String(b.qualificationType) : c.qualification_type,
    b.requiredCerts !== undefined ? JSON.stringify(b.requiredCerts) : c.required_certs,
    b.deliveryAttrs !== undefined ? JSON.stringify(b.deliveryAttrs) : c.delivery_attrs,
    b.refundPolicy !== undefined ? String(b.refundPolicy) : c.refund_policy,
    b.infectionControl !== undefined ? JSON.stringify(b.infectionControl) : c.infection_control,
    b.pointsRate !== undefined ? Number(b.pointsRate) || 1 : c.points_rate,
    b.audienceScope !== undefined ? JSON.stringify(b.audienceScope) : c.audience_scope,
    b.sort !== undefined ? parseInt(b.sort, 10) || 1 : c.sort,
    b.status !== undefined ? String(b.status) : c.status, c.id
  );
  recordAudit(req, 'category_update', 'category', c.id, `${v.name} 类目属性更新`);
  ok(res, { id: c.id });
});

// ================= 商品与库存 =================
// 商品范围条件片段（别名 p），供列表与看板复用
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

function scopedProducts(req) {
  const { sql, args } = productScopeClause(req);
  return { sql: `SELECT p.* FROM products p WHERE 1=1 ${sql}`, args };
}

function withListings(products) {
  return products.map(p => ({
    ...camel(p),
    price: Number(p.price),
    deliveryModes: normalizeDeliveryModes(p.delivery_modes),
    listings: db.prepare('SELECT campus_id campusId, department_id departmentId FROM product_listings WHERE product_id=?').all(p.id)
  }));
}

// 商品图上传：base64 直传，避免引入额外依赖；格式与大小双重校验
app.post('/api/v1/upload/image', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const data = String(req.body?.data || '');
  const m = data.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([\s\S]+)$/i);
  if (!m) return fail(res, '仅支持 JPG / PNG / WebP / GIF 图片');
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return fail(res, '图片内容为空');
  if (buf.length > 2 * 1024 * 1024) return fail(res, '图片不能超过 2MB');
  const magicOk = ext === 'jpg' ? (buf[0] === 0xff && buf[1] === 0xd8)
    : ext === 'png' ? buf.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : ext === 'gif' ? buf.slice(0, 4).toString() === 'GIF8'
        : buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  if (!magicOk) return fail(res, '图片内容与声明格式不符');
  const file = `${req.tid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
  recordAudit(req, 'image_upload', 'tenant', req.tid, `上传商品图片 ${file}（${buf.length} 字节）`);
  // 返回完整 URL，小程序 image 组件不能直接用相对路径
  const baseUrl = (req.protocol || 'http') + '://' + (req.get('host') || '127.0.0.1:8090');
  ok(res, { url: baseUrl + '/uploads/' + file, size: buf.length });
});

app.get('/api/v1/products', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const { sql, args } = scopedProducts(req);
  const q = String(req.query.keyword || '').trim().toLowerCase();
  const status = req.query.status;
  let list = db.prepare(sql + ' ORDER BY created_at DESC').all(...args);
  if (q) list = list.filter(p => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q));
  if (status) list = list.filter(p => p.status === status);
  ok(res, withListings(list));
});

app.post('/api/v1/products', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const name = String(b.name || '').trim(), sku = String(b.sku || '').trim();
  if (!name || !sku) return fail(res, '请填写商品名称与 SKU');
  if (db.prepare('SELECT 1 FROM products WHERE tenant_id=? AND sku=?').get(req.tid, sku)) return fail(res, '该租户下 SKU 已存在');
  const price = Number(b.price), stock = parseInt(b.stock, 10);
  if (!Number.isFinite(price) || price < 0) return fail(res, '单价必须是非负数字');
  if (!Number.isInteger(stock) || stock < 0) return fail(res, '初始库存必须是非负整数');
  // 分类绑定合规资质：必填证照未填不允许上架（评审文档 7.2 ②）
  const categoryId = String(b.categoryId || '');
  const cat = categoryId ? db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(categoryId, req.tid) : null;
  if (categoryId && !cat) return fail(res, '商品类目不存在', 404);
  if (cat && cat.type === 'navigation') return fail(res, '科室导航不是商品类目，不能上架商品');
  const requiredCerts = cat ? jsonArray(cat.required_certs) : [];
  const qualificationNo = String(b.qualificationNo || '').trim();
  if (requiredCerts.length && !qualificationNo) return fail(res, `该类目需填写资质证照编号：${requiredCerts.join('、')}`);
  const goodsType = cat ? cat.type : 'goods';
  // 配送标签：上架时必须至少支持一种，非法值一律拒绝
  const deliveryModes = normalizeDeliveryModes(b.deliveryModes, []);
  if (!deliveryModes.length) return fail(res, '请至少选择一种配送标签（配送到病床/快递到家/到店自取）');
  // 服务类商品无库存，按名额/次数控制
  const finalStock = goodsType === 'service' ? 0 : stock;
  const listings = Array.isArray(b.listings) ? b.listings : [];
  const sc = scopeOf(req);
  if (sc && listings.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
  for (const l of listings) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, req.tid);
    if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
    // 院感限制：类目标记禁入 ICU / 隔离 / 新生儿病区时，上架直接拦截（评审文档 9.3）
    const forbidden = cat ? jsonArray(cat.infection_control) : [];
    const blocked = forbidden.some(k =>
      (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal'));
    if (blocked) {
      return fail(res, `【${cat.name}】受院感限制，不可上架至【${d.name}】`);
    }
  }
  const id = genId('p_');
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO products
      (id,tenant_id,sku,name,category,spec,price,initial_stock,stock,sold_count,status,category_id,goods_type,qualification_no,image_url,delivery_modes)
      VALUES (?,?,?,?,?,?,?,?,?,0,'on_sale',?,?,?,?,?)`)
      .run(id, req.tid, sku, name, cat ? cat.name : String(b.category || ''), String(b.spec || ''), price,
        finalStock, finalStock, cat ? cat.id : '', goodsType, qualificationNo, String(b.imageUrl || ''), JSON.stringify(deliveryModes));
    const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    listings.forEach(l => ins.run(req.tid, id, l.campusId, l.departmentId));
    // FR-INV-001：新建商品即为每个上架院区建立独立库存账
    const camps = [...new Set(listings.map(l => l.campusId))];
    if (!camps.length) {
      const c = db.prepare('SELECT id FROM campuses WHERE tenant_id=? ORDER BY sort LIMIT 1').get(req.tid);
      if (c) camps.push(c.id);
    }
    const invIns = db.prepare(`INSERT OR IGNORE INTO inventory
      (tenant_id,campus_id,merchant_id,warehouse_code,product_id,total_qty,locked_qty,sold_qty,safety_qty)
      VALUES (?,?,?,?,?,?,0,0,0)`);
    camps.forEach(cid => invIns.run(req.tid, cid, '', 'MAIN', id, finalStock));
  });
  tx();
  ok(res, { id });
});

app.patch('/api/v1/products/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const sc = scopeOf(req);
  if (sc && !db.prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',') || "''"})`).get(p.id, ...sc.departmentIds)) {
    return fail(res, '无权限操作该商品', 403);
  }
  const b = req.body || {};
  const deliveryModes = b.deliveryModes !== undefined
    ? normalizeDeliveryModes(b.deliveryModes, [])
    : normalizeDeliveryModes(p.delivery_modes);
  if (!deliveryModes.length) return fail(res, '请至少选择一种配送标签（配送到病床/快递到家/到店自取）');
  const price = b.price === undefined ? Number(p.price) : Number(b.price);
  const stock = b.stock === undefined ? p.stock : parseInt(b.stock, 10);
  if (!Number.isFinite(price) || price < 0) return fail(res, '单价必须是非负数字');
  if (!Number.isInteger(stock) || stock < 0) return fail(res, '库存必须是非负整数');
  const status = b.status && ['on_sale', 'off_shelf'].includes(b.status) ? b.status : p.status;
  const categoryId = b.categoryId !== undefined ? String(b.categoryId) : p.category_id;
  const qualificationNo = b.qualificationNo !== undefined ? String(b.qualificationNo) : p.qualification_no;
  const cat = categoryId ? db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(categoryId, p.tenant_id) : null;
  if (categoryId && !cat) return fail(res, '商品类目不存在', 404);
  const requiredCerts = cat ? jsonArray(cat.required_certs) : [];
  // 资质只在上架 / 换类目 / 改资质本身时强校验；单纯改图片、价格、库存不应被历史缺证阻塞
  const certRelevant = (b.status === 'on_sale' && p.status !== 'on_sale')
    || (b.categoryId !== undefined && String(b.categoryId) !== p.category_id)
    || b.qualificationNo !== undefined;
  if (requiredCerts.length && !qualificationNo && certRelevant)
    return fail(res, `该类目需填写资质证照编号：${requiredCerts.join('、')}`);
  // 商品编辑改库存：先校验不能低于已预占，再同步三维库存账（否则下单仍按旧账）
  let stockSync = null;
  if (b.stock !== undefined && Number(stock) !== Number(p.stock) && p.goods_type !== 'service') {
    const campusId = db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? ORDER BY campus_id LIMIT 1').get(p.id)?.campus_id
      || db.prepare('SELECT id FROM campuses WHERE tenant_id=? ORDER BY sort LIMIT 1').get(p.tenant_id)?.id || '';
    if (campusId) {
      const r = invEnsure(p.tenant_id, campusId, p.id, p.merchant_id);
      if (Number(stock) < Number(r.locked_qty)) return fail(res, `库存不能低于已预占的 ${r.locked_qty} 件`);
      stockSync = { campusId, inv: r };
    }
  }
  db.prepare('UPDATE products SET name=?,category=?,spec=?,price=?,stock=?,status=?,category_id=?,qualification_no=?,image_url=?,delivery_modes=? WHERE id=?')
    .run(b.name ? String(b.name).trim() : p.name,
      b.category !== undefined ? String(b.category) : (cat ? cat.name : p.category),
      b.spec !== undefined ? String(b.spec) : p.spec, price, stock, status, categoryId, qualificationNo,
      b.imageUrl !== undefined ? String(b.imageUrl) : p.image_url, JSON.stringify(deliveryModes), p.id);
  if (stockSync) {
    // products.stock 语义为「未售出总量」，inventory.total = 已售 + 未售出
    const nextTotal = Number(stockSync.inv.sold_qty) + Number(stock);
    db.prepare('UPDATE inventory SET total_qty=?,updated_at=? WHERE id=?').run(nextTotal, fmt(new Date()), stockSync.inv.id);
    writeStockLog(p.tenant_id, p.id, nextTotal - Number(stockSync.inv.total_qty),
      invAvailable(invRow(p.tenant_id, stockSync.campusId, p.id, p.merchant_id)),
      req.user.name || 'system', '商品编辑调整库存', 'manual_adjust', p.id);
    recordAudit(req, 'product_stock_adjust', 'product', p.id,
      `库存 ${p.stock} → ${stock}（院区 ${stockSync.campusId}）`,
      { before: { stock: Number(p.stock) }, after: { stock: Number(stock) } });
  }
  if (b.deliveryModes !== undefined) {
    const before = normalizeDeliveryModes(p.delivery_modes);
    if (JSON.stringify(before) !== JSON.stringify(deliveryModes)) {
      recordAudit(req, 'product_delivery_modes_update', 'product', p.id,
        `配送标签 ${before.map(deliveryModeLabel).join('/')} → ${deliveryModes.map(deliveryModeLabel).join('/')}`,
        { before: { deliveryModes: before }, after: { deliveryModes } });
    }
  }
  if (b.price !== undefined && Number(b.price) !== Number(p.price)) {
    recordAudit(req, 'product_price_update', 'product', p.id, `单价 ${Number(p.price).toFixed(2)} → ${price.toFixed(2)}`,
      { before: { price: Number(p.price) }, after: { price } });
  }
  if (b.status !== undefined && status !== p.status) {
    recordAudit(req, 'product_status_update', 'product', p.id, `上架状态 ${p.status} → ${status}`,
      { before: { status: p.status }, after: { status } });
  }
  ok(res, { id: p.id });
});

app.post('/api/v1/products/:id/restock', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const sc = scopeOf(req);
  if (sc && (!sc.departmentIds.length || !db.prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})`).get(p.id, ...sc.departmentIds))) {
    return fail(res, '无权限操作该商品', 403);
  }
  const qty = parseInt(req.body?.qty, 10);
  if (!Number.isInteger(qty) || qty <= 0) return fail(res, '补货数量必须为正整数');
  const note = String(req.body?.note || '').trim() || '常规入库';
  const campusId = String(req.body?.campusId || '') ||
    (db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(p.id)?.campus_id || '');
  if (!campusId) return fail(res, '请先为商品配置上架院区');
  // FR-INV-001/003：补货写入院区维度账，并留痕操作人与备注
  invRestock(p.tenant_id, campusId, p.id, p.merchant_id, qty, req.user.name || '系统', note);
  const after = db.prepare('SELECT stock FROM products WHERE id=?').get(p.id).stock;
  ok(res, { id: p.id, campusId, stock: after });
});

app.get('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const sc = scopeOf(req);
  if (sc && (!sc.departmentIds.length || !db.prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})`).get(p.id, ...sc.departmentIds))) {
    return fail(res, '无权限查看该商品', 403);
  }
  ok(res, db.prepare('SELECT campus_id campusId, department_id departmentId FROM product_listings WHERE product_id=?').all(p.id));
});

app.put('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const pairs = Array.isArray(req.body?.listings) ? req.body.listings : [];
  const cat = p.category_id ? db.prepare('SELECT * FROM categories WHERE id=?').get(p.category_id) : null;
  const forbidden = cat ? jsonArray(cat.infection_control) : [];
  for (const l of pairs) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, p.tenant_id);
    if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
    const blocked = forbidden.some(k =>
      (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal'));
    if (blocked) {
      return fail(res, `【${cat.name}】受院感限制，不可上架至【${d.name}】`);
    }
  }
  const sc = scopeOf(req);
  if (sc && pairs.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM product_listings WHERE product_id=?').run(p.id);
    const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    pairs.forEach(l => ins.run(p.tenant_id, p.id, l.campusId, l.departmentId));
    if (p.goods_type !== 'service') {
      const camps = [...new Set(pairs.map(l => l.campusId))];
      camps.forEach(cid => invEnsure(p.tenant_id, cid, p.id, p.merchant_id));
    }
  });
  tx();
  ok(res, { id: p.id, count: pairs.length });
});

app.get('/api/v1/stock-logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  let sql = `SELECT * FROM stock_logs WHERE 1=1 ${tc.sql}`;
  const args = [...tc.args];
  const sc = scopeOf(req);
  if (sc) {
    if (!sc.departmentIds.length) return ok(res, []);
    const ph = sc.departmentIds.map(() => '?').join(',');
    sql += ` AND product_id IN (SELECT product_id FROM product_listings WHERE department_id IN (${ph}))`;
    args.push(...sc.departmentIds);
  }
  ok(res, db.prepare(sql + ' ORDER BY time DESC LIMIT 200').all(...args).map(camel));
});

// ================= 订单 =================
function orderScopeSql(req, alias = 'o') {
  const tc = tenantClause(req.tid, alias);
  let sql = tc.sql; const args = [...tc.args];
  if (req.user.role === R.OPS) {
    const sc = scopeOf(req);
    if (!sc.departmentIds.length) return { sql: sql + ' AND 1=0', args };
    sql += ` AND ${alias}.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
    args.push(...sc.departmentIds);
  } else if (req.user.role === R.RIDER) {
    sql += ` AND ${alias}.rider_id=?`; args.push(req.user.id);
  } else if (req.user.role === R.USER) {
    // 微信登录按 openid 归属，手机号登录按手机号归属
    if (req.user.openid) { sql += ` AND ${alias}.openid=?`; args.push(req.user.openid); }
    else { sql += ` AND ${alias}.contact_phone=?`; args.push(req.user.phone); }
  }
  return { sql, args };
}

function orderPayload(o) {
  return {
    ...camel(o),
    goodsAmount: Number(o.goods_amount), deliveryFee: Number(o.delivery_fee), totalAmount: Number(o.total_amount),
    items: db.prepare('SELECT product_id productId,name,qty,price FROM order_items WHERE order_id=?').all(o.id)
      .map(i => ({ ...i, price: Number(i.price) })),
    riderName: o.rider_source === 'third_party'
      ? (o.external_rider_name || '第三方配送')
      : (o.rider_id ? (db.prepare('SELECT name FROM staff WHERE id=?').get(o.rider_id)?.name || '') : ''),
    location: locationName(o.tenant_id, o.campus_id, o.department_id)
  };
}

function locationName(tenantId, campusId, deptId) {
  const c = db.prepare('SELECT name FROM campuses WHERE id=?').get(campusId);
  const d = db.prepare('SELECT name FROM departments WHERE id=?').get(deptId);
  if (!c) return '';
  return d ? `${c.name} · ${d.name}` : c.name;
}

app.get('/api/v1/orders', auth, tenant, requireRole(...STAFF_ROLES, R.USER), (req, res) => {
  if (req.user.role === R.USER && !req.tid) req.tid = req.user.tenantId;
  const { sql, args } = orderScopeSql(req);
  let list = db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${sql} ORDER BY o.created_at DESC LIMIT 300`).all(...args);
  const status = req.query.status;
  const q = String(req.query.keyword || '').trim().toLowerCase();
  if (status && status !== 'all') list = list.filter(o => o.status === status);
  if (q) list = list.filter(o => o.id.toLowerCase().includes(q) || (o.patient_name || '').toLowerCase().includes(q) ||
    (o.bed_no || '').toLowerCase().includes(q) || (o.contact_phone || '').includes(q));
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
  const tid = req.user.role === R.PLATFORM ? (b.tenantId || req.tid) : (req.user.tenantId || req.tid);
  if (!tid || tid === 'ALL') return fail(res, '请指定租户');
  const t = getTenantOrFail(tid);
  if (!t) return fail(res, '租户不存在', 404);
  // FR-TRD-002：幂等提交，重复点击不产生重复订单
  const idem = String(b.idempotencyKey || req.headers['idempotency-key'] || '').trim();
  if (idem) {
    const dup = db.prepare('SELECT * FROM orders WHERE tenant_id=? AND idempotency_key=?').get(tid, idem);
    if (dup) return ok(res, { id: dup.id, goodsAmount: dup.goods_amount, discount: dup.coupon_discount,
      deliveryFee: dup.delivery_fee, totalAmount: dup.total_amount, orderType: dup.order_type,
      serviceStatus: dup.service_status, duplicated: true });
  }
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return fail(res, '购物车为空');
  for (const it of items) {
    if (!Number.isInteger(it.qty) || it.qty <= 0) return fail(res, '商品数量必须是正整数');
  }
  const patientName = String(b.patientName || '').trim();
  const phone = String(b.contactPhone || '').trim();
  const bedRaw = String(b.bedNo || '').trim();
  const remark = String(b.remark || '').trim();
  if (!patientName || !phone || !bedRaw) return fail(res, '请填写姓名、联系电话与床号');
  if (patientName.length < 2 || patientName.length > 20) return fail(res, '收货人姓名需为 2–20 字符');
  if (!/^1\d{10}$/.test(phone)) return fail(res, '联系电话格式不正确');
  if (remark.length > 50) return fail(res, '备注不能超过 50 字');
  const bed = normalizeBedNo(bedRaw);
  if (!bed.ok) return fail(res, bed.message);
  const rawMode = b.deliveryMode;
  const mode = rawMode === undefined || rawMode === '' ? 'bed' : normalizeDeliveryMode(rawMode);
  if (!mode) return fail(res, '配送方式无效（配送到病床/快递到家/到店自取）');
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
    if (!db.prepare('SELECT 1 FROM product_listings WHERE product_id=? AND campus_id=? AND department_id=?').get(p.id, campusId, dept.id)) {
      return fail(res, `【${p.name}】未上架到该病区`);
    }
    // FR-GDS-005 / FR-STF-002：院感限制优先于人工白名单；人群可见性按 audience_scope 过滤
    const cat = p.category_id ? db.prepare('SELECT infection_control FROM categories WHERE id=?').get(p.category_id) : null;
    const flags = jsonArray(cat?.infection_control);
    const blocked = flags.some(k =>
      (!!dept.is_icu && k === 'icu') || (!!dept.is_isolation && k === 'isolation') || (/新生儿/.test(dept.name) && k === 'neonatal'));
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
  let discount = 0, userCouponId = '', templateCouponId = '';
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
    db.prepare(`INSERT INTO orders
      (id,tenant_id,campus_id,department_id,bed_no,patient_name,contact_phone,delivery_mode,status,rider_id,
       pay_channel,transaction_id,received_account_hint,openid,pay_status,prepay_id,pay_time,
       goods_amount,delivery_fee,total_amount,dept_snapshot,bed_no_std,audience_type,
       merchant_id,coupon_id,coupon_discount,order_type,service_status,created_at)
      VALUES (?,?,?,?,?,?,?,?,'pending_payment','','','','',?, 'unpaid','','',?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, tid, campusId, dept.id, bed.std, patientName, phone, mode, req.user.openid || '',
        payableGoods, deliveryFee, totalAmount, dept.name, bed.std, audienceType,
        merchantId, couponId, discount, orderType, serviceStatus, fmt(new Date()));
    db.prepare('UPDATE orders SET idempotency_key=?,remark=?,locked_at=? WHERE id=?')
      .run(idem, remark, fmt(new Date()), id);
    if (userCouponId) {
      db.prepare("UPDATE user_coupons SET status='used',used_at=?,order_id=? WHERE id=?")
        .run(fmt(new Date()), id, userCouponId);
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
      db.prepare(`INSERT INTO patients
        (openid,tenant_id,nickname,patient_name,phone,bed_no,department_id,campus_id,last_login_at)
        VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(openid) DO UPDATE SET
          tenant_id=excluded.tenant_id,
          patient_name=excluded.patient_name,
          phone=excluded.phone,
          bed_no=excluded.bed_no,
          department_id=excluded.department_id,
          campus_id=excluded.campus_id,
          last_login_at=excluded.last_login_at`)
        .run(req.user.openid, tid, req.user.name || '', patientName, phone, bed.std, dept.id, campusId, fmt(new Date()));
    }
  });
  tx();
  ok(res, { id, goodsAmount: payableGoods, discount, deliveryFee, totalAmount, orderType, serviceStatus });
});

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
    return ok(res, {
      mode: 'demo', channel, orderId: o.id, amountFen: totalFen,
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
        'Accept': 'application/json',
        'Authorization': wxAuthHeader('POST', '/v3/pay/transactions/jsapi', body),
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
      mode: 'wechat', orderId: o.id, amountFen: totalFen,
      payParams: { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign }
    });
  } catch (e) {
    console.error('wxpay unifiedorder error:', e);
    return fail(res, '微信支付接口调用失败', 500);
  }
});

// 演示模式确认支付（仅在未配置真实商户凭据时可用，防止生产绕过支付）
app.post('/api/v1/orders/:id/pay-confirm', auth, tenant, (req, res) => {
  if (WXPAY_ENABLED) return fail(res, '已启用真实微信支付，禁止模拟支付', 403);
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
  db.transaction(() => {
    db.prepare("UPDATE orders SET pay_status='paid', pay_time=?, status=?, transaction_id=?, pay_channel=? WHERE id=?")
      .run(fmt(new Date()), paidStatus, txn, channelLabel, o.id);
    const items = db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id);
    items.forEach(it => {
      const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
      if (p.goods_type !== 'service') invSell(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id);
    });
    payTxWrite({ ...o, transaction_id: txn }, channel, 'success', txn, o.total_amount);
  })();
  const paid = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  pushMessage('order_created', paid);
  trackEvent(o.tenant_id, 'payment_success', o.openid, { orderId: o.id, channel, amount: Number(o.total_amount), costMs: Date.now() - new Date(o.created_at).getTime() });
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
      if (p.goods_type === 'service') db.prepare('UPDATE products SET sold_count=MAX(0,sold_count-?) WHERE id=?').run(it.qty, it.product_id);
      else invRelease(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id, req.user.name || 'system');
    });
    payTxWrite(o, String(o.pay_channel || '').includes('支付宝') ? 'alipay' : 'wechat', 'closed', '', o.total_amount);
  });
  tx();
  ok(res, { id: o.id, status: 'cancelled' });
});

// 微信支付异步回调：验签 + 解密 + 幂等更新
app.post('/api/v1/payments/notify', (req, res) => {
  const raw = req.rawBody || '';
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
      db.transaction(() => {
        db.prepare("UPDATE orders SET pay_status='paid', pay_time=?, status=?, transaction_id=?, pay_channel=? WHERE id=? AND pay_status<>'paid'")
          .run(fmt(new Date()), paidStatus, payload.transaction_id || '', '微信支付', o.id);
        const items = db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id);
        items.forEach(it => {
          const p = db.prepare('SELECT merchant_id,goods_type FROM products WHERE id=?').get(it.product_id) || {};
          if (p.goods_type !== 'service') invSell(o.tenant_id, o.campus_id, it.product_id, p.merchant_id, it.qty, o.id);
        });
        payTxWrite({ ...o, transaction_id: payload.transaction_id || o.id }, 'wechat', 'success', payload.transaction_id || '', o.total_amount);
      })();
      const paid = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
      pushMessage('order_created', paid);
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
  const curIdx = ORDER_FLOW.indexOf(o.status), nextIdx = ORDER_FLOW.indexOf(next);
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
    db.prepare(`INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,location_name,note) VALUES (?,?,?,?,?)`)
      .run(o.tenant_id, o.id, o.rider_id || '', '已送达病区', '送达确认');
    recordAudit(req, 'order_delivered', 'order', o.id,
      `订单送达 ${o.bed_no || ''}，配送员 ${o.rider_id || 'system'}`,
      { before: { status: o.status }, after: { status: next } });
    pushMessage('order_delivered', o);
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
  recordAudit(req, first ? 'order_print' : 'order_reprint', 'order', o.id,
    `${first ? '打印配货单' : '补打配货单'} ${o.id}，打印人 ${who}，时间 ${at}`,
    { before: { status: o.status }, after: { status: first ? 'printed' : o.status } });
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
  const rider = db.prepare("SELECT * FROM staff WHERE id=? AND tenant_id=? AND role='rider' AND status='active'").get(riderId, o.tenant_id);
  if (!rider) return fail(res, '配送员不存在或已停用');
  if (rider.id === o.rider_id) return fail(res, '该订单已指派给此配送员');
  const sc = scopeOf(req);
  if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
  const prevRider = o.rider_id;
  db.prepare("UPDATE orders SET rider_id=?, status='assigned' WHERE id=?").run(rider.id, o.id);
  recordAudit(req, reassign ? 'order_reassign' : 'order_assign', 'order', o.id,
    reassign
      ? `改派 ${prevRider || '无'} → ${rider.name}（${rider.id}），原状态 ${o.status}，原因：${reason}`
      : `指派配送员 ${rider.name}（${rider.id}）`,
    { before: { riderId: prevRider, status: o.status }, after: { riderId: rider.id, status: 'assigned' } });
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
  recordAudit(req, 'order_reject', 'order', o.id,
    `配送员 ${req.user.name || req.user.id} 拒单，原因：${reason}`,
    { before: { riderId: o.rider_id, status: o.status }, after: { riderId: '', status: 'prepared' } });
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
    brand: t ? t.name : '', orderNo: o.id, bedNo: o.bed_no, patientName: o.patient_name,
    contactPhone: o.contact_phone, location: locationName(o.tenant_id, o.campus_id, o.department_id),
    deliveryMode: o.delivery_mode, goodsAmount: Number(o.goods_amount), deliveryFee: Number(o.delivery_fee),
    totalAmount: Number(o.total_amount), createdAt: o.created_at, printTime: fmt(new Date()),
    items: db.prepare('SELECT name,qty,price FROM order_items WHERE order_id=?').all(o.id).map(i => ({ ...i, price: Number(i.price) }))
  });
});

app.get('/api/v1/riders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const list = db.prepare("SELECT id,name,phone FROM staff WHERE tenant_id=? AND role='rider' AND status='active'").all(req.tid)
    .map(r => ({ ...r, departmentIds: db.prepare('SELECT department_id d FROM staff_scopes WHERE staff_id=?').all(r.id).map(x => x.d) }));
  ok(res, list);
});

// ================= 退货与原路退款 =================
function returnScopeSql(req, alias = 'r') {
  const tc = tenantClause(req.tid, alias);
  let sql = tc.sql; const args = [...tc.args];
  if (req.user.role === R.OPS) {
    const sc = scopeOf(req);
    if (!sc.departmentIds.length) return { sql: sql + ' AND 1=0', args };
    sql += ` AND ${alias}.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`;
    args.push(...sc.departmentIds);
  } else if (req.user.role === R.USER) {
    if (req.user.openid) { sql += ` AND ${alias}.openid=?`; args.push(req.user.openid); }
    else { sql += ` AND ${alias}.contact_phone=?`; args.push(req.user.phone); }
  } else if (req.user.role === R.RIDER) {
    sql += ' AND 1=0';
  }
  return { sql, args };
}

function returnPayload(r) {
  return { ...camel(r), refundAmount: Number(r.refund_amount), includeDeliveryFee: !!r.include_delivery_fee, location: locationName(r.tenant_id, r.campus_id, r.department_id) };
}

app.get('/api/v1/returns', auth, tenant, requireRole(...MANAGERS, R.USER), (req, res) => {
  const { sql, args } = returnScopeSql(req);
  ok(res, db.prepare(`SELECT r.* FROM returns r WHERE 1=1 ${sql} ORDER BY r.created_at DESC LIMIT 200`).all(...args).map(returnPayload));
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
  db.prepare(`INSERT INTO returns (id,tenant_id,order_id,campus_id,department_id,bed_no,patient_name,contact_phone,product_id,product_name,qty,refund_amount,include_delivery_fee,reason,status,pay_channel,transaction_id,openid,out_refund_no,channel_refund_id,received_account,fail_reason,refunded_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,'','',?,'','',?)`)
    .run(id, o.tenant_id, o.id, o.campus_id, o.department_id, o.bed_no, o.patient_name, o.contact_phone,
      item.product_id, item.name, qty, refundAmount, includeFee, reason, o.pay_channel, o.transaction_id,
      o.openid || req.user.openid || '', o.received_account_hint || '微信零钱', fmt(new Date()));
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
    db.prepare("UPDATE returns SET status='refund_processing', out_refund_no=?, fail_reason='', approve_reason=?, approve_by=?, approved_at=? WHERE id=?")
      .run(outRefundNo, approveReason, req.user.name || '', fmt(new Date()), r.id);
    // FR-PAY-004 / FR-INV-004：原路退款同时回补库存，并与退款单关联留痕
    if (r.product_id) {
      const p = db.prepare('SELECT merchant_id FROM products WHERE id=?').get(r.product_id) || {};
      invRefund(r.tenant_id, r.campus_id, r.product_id, p.merchant_id, r.qty, r.id);
    }
    db.prepare('UPDATE payment_transactions SET reconcile_note=? WHERE tenant_id=? AND order_id=?')
      .run(`退款单 ${r.id} / ${outRefundNo}`, r.tenant_id, r.order_id);
  });
  tx();
  recordAudit(req, 'refund_approve', 'return', r.id,
    `同意退款 ${Number(r.refund_amount).toFixed(2)} 元；原因：${approveReason}；退款单号 ${outRefundNo}`,
    { before: { status: 'pending', stockBackfilled: false },
      after: { status: 'refund_processing', outRefundNo, stockBackfilled: !!r.product_id } });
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
  db.prepare("UPDATE returns SET status='refund_succeeded', channel_refund_id=?, refunded_at=? WHERE id=?")
    .run('503' + Date.now(), fmt(new Date()), r.id);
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

// ================= 白名单授权 =================
function staffPayload(s) {
  return {
    id: s.id, tenantId: s.tenant_id, name: s.name, phone: s.phone, role: s.role, status: s.status,
    scopes: db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(s.id)
  };
}

app.get('/api/v1/staff', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return ok(res, db.prepare('SELECT * FROM staff ORDER BY created_at').all().map(staffPayload));
  ok(res, db.prepare('SELECT * FROM staff WHERE tenant_id=? ORDER BY created_at').all(req.tid).map(staffPayload));
});

app.post('/api/v1/staff', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const b = req.body || {};
  const tid = req.user.role === R.PLATFORM ? (b.tenantId || req.tid) : req.tid;
  if (!tid || tid === 'ALL') return fail(res, '请指定租户');
  const name = String(b.name || '').trim(), phone = String(b.phone || '').trim();
  const role = String(b.role || '');
  if (!name || !phone) return fail(res, '请填写姓名与手机号');
  if (!/^1\d{10}$/.test(phone)) return fail(res, '手机号格式不正确');
  if (db.prepare('SELECT 1 FROM staff WHERE phone=?').get(phone)) return fail(res, '该手机号已在白名单中');
  const allowed = req.user.role === R.PLATFORM ? [R.HOSPITAL, R.OPS, R.RIDER] : [R.OPS, R.RIDER];
  if (!allowed.includes(role)) return fail(res, '无权分配该角色', 403);
  const scopes = Array.isArray(b.scopes) ? b.scopes : [];
  for (const s of scopes) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(s.departmentId, tid);
    if (!d || d.campus_id !== s.campusId) return fail(res, '管辖范围无效');
  }
  const id = genId('sw_');
  const tx = db.transaction(() => {
    db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)')
      .run(id, tid, name, phone, hashPassword('123456'), role, 'active');
    const ins = db.prepare('INSERT OR IGNORE INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)');
    scopes.forEach(s => ins.run(id, s.campusId, s.departmentId));
  });
  tx();
  ok(res, { id, initialPassword: '123456' });
});

app.patch('/api/v1/staff/:id/scopes', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.params.id);
  if (!s || (req.user.role !== R.PLATFORM && s.tenant_id !== req.tid)) return fail(res, '人员不存在', 404);
  if (req.user.role !== R.PLATFORM && s.role === R.HOSPITAL) return fail(res, '无权修改同级或上级账号', 403);
  const scopes = Array.isArray(req.body?.scopes) ? req.body.scopes : [];
  for (const sc of scopes) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(sc.departmentId, s.tenant_id);
    if (!d || d.campus_id !== sc.campusId) return fail(res, '管辖范围无效');
  }
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM staff_scopes WHERE staff_id=?').run(s.id);
    const ins = db.prepare('INSERT OR IGNORE INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)');
    scopes.forEach(sc => ins.run(s.id, sc.campusId, sc.departmentId));
  });
  tx();
  ok(res, { id: s.id, count: scopes.length });
});

app.patch('/api/v1/staff/:id/status', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.params.id);
  if (!s || (req.user.role !== R.PLATFORM && s.tenant_id !== req.tid)) return fail(res, '人员不存在', 404);
  if (req.user.role !== R.PLATFORM && s.role === R.HOSPITAL) return fail(res, '无权操作同级或上级账号', 403);
  const status = req.body?.status === 'disabled' ? 'disabled' : 'active';
  if (status === 'disabled' && s.role === R.HOSPITAL &&
      db.prepare("SELECT COUNT(*) c FROM staff WHERE tenant_id=? AND role='hospital_admin' AND status='active'").get(s.tenant_id).c <= 1) {
    return fail(res, '每个租户至少保留一名启用状态的医院管理员');
  }
  db.prepare('UPDATE staff SET status=? WHERE id=?').run(status, s.id);
  ok(res, { id: s.id, status });
});

app.delete('/api/v1/staff/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.params.id);
  if (!s || (req.user.role !== R.PLATFORM && s.tenant_id !== req.tid)) return fail(res, '人员不存在', 404);
  if (req.user.role !== R.PLATFORM && s.role === R.HOSPITAL) return fail(res, '无权移除同级或上级账号', 403);
  if (s.role === R.HOSPITAL &&
      db.prepare("SELECT COUNT(*) c FROM staff WHERE tenant_id=? AND role='hospital_admin'").get(s.tenant_id).c <= 1) {
    return fail(res, '每个租户至少保留一名医院管理员');
  }
  db.prepare('DELETE FROM staff_scopes WHERE staff_id=?').run(s.id);
  db.prepare('DELETE FROM staff WHERE id=?').run(s.id);
  ok(res, { id: s.id, removed: true });
});

// ================= 看板 =================
function dashboardScope(req) {
  const { sql, args } = orderScopeSql(req);
  const { sql: rsql, args: rargs } = returnScopeSql(req);
  const { sql: psql, args: pargs } = productScopeClause(req);
  return { osql: sql, oargs: args, rsql, rargs, psql, pargs };
}

app.get('/api/v1/dashboard', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const s = dashboardScope(req);
  const gross = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s FROM orders o WHERE o.status!='cancelled' ${s.osql}`).get(...s.oargs).s;
  const refunded = db.prepare(`SELECT COALESCE(SUM(r.refund_amount),0) s FROM returns r WHERE r.status='refund_succeeded' ${s.rsql}`).get(...s.rargs).s;
  const orders = db.prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status!='cancelled' ${s.osql}`).get(...s.oargs).c;
  const pending = db.prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status NOT IN ('completed','cancelled') ${s.osql}`).get(...s.oargs).c;
  const products = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' ${s.psql}`).get(...s.pargs).c;
  const lowStock = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' AND p.stock<=15 ${s.psql}`).get(...s.pargs).c;
  const pendingReturns = db.prepare(`SELECT COUNT(*) c FROM returns r WHERE r.status IN ('pending','refund_failed') ${s.rsql}`).get(...s.rargs).c;
  const today = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s, COUNT(*) c FROM orders o WHERE o.status!='cancelled' AND date(o.created_at)=date('now','+8 hours') ${s.osql}`).get(...s.oargs);
  ok(res, {
    netRevenue: Math.max(0, Math.round((gross - refunded) * 100) / 100),
    grossRevenue: Math.round(gross * 100) / 100,
    refundedTotal: Math.round(refunded * 100) / 100,
    orders, pendingOrders: pending,
    products, lowStock,
    pendingReturns,
    todayRevenue: Math.round(today.s * 100) / 100, todayOrders: today.c,
    scope: req.tid
  });
});

app.get('/api/v1/dashboard/revenue', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const s = dashboardScope(req);
  const base = `FROM orders o WHERE o.status!='cancelled' ${s.osql}`;
  const today = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND date(o.created_at)=date('now','+8 hours')`).get(...s.oargs).s;
  const month = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y-%m',o.created_at)=strftime('%Y-%m','now','+8 hours')`).get(...s.oargs).s;
  const year = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y',o.created_at)=strftime('%Y','now','+8 hours')`).get(...s.oargs).s;
  const list = db.prepare(`SELECT o.* ${base} ORDER BY o.created_at DESC LIMIT 200`).all(...s.oargs).map(orderPayload);
  ok(res, { today, month, year, list });
});

app.get('/api/v1/dashboard/orders-dist', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const s = dashboardScope(req);
  const list = db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${s.osql}`).all(...s.oargs);
  const map = new Map();
  list.forEach(o => {
    const loc = locationName(o.tenant_id, o.campus_id, o.department_id) || '未分配病区';
    if (!map.has(loc)) map.set(loc, { location: loc, total: 0, completed: 0, active: 0, amount: 0 });
    const r = map.get(loc);
    r.total += 1;
    if (o.status === 'completed') r.completed += 1; else r.active += 1;
    r.amount = Math.round((r.amount + Number(o.total_amount)) * 100) / 100;
  });
  ok(res, [...map.values()].sort((a, b) => b.total - a.total));
});

app.get('/api/v1/dashboard/inventory-ledger', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const { sql, args } = scopedProducts(req);
  const products = db.prepare(sql + ' ORDER BY created_at DESC').all(...args).map(p => ({
    id: p.id, sku: p.sku, name: p.name, category: p.category,
    initialStock: p.initial_stock, soldCount: p.sold_count, stock: p.stock, price: Number(p.price),
    addedTotal: db.prepare('SELECT COALESCE(SUM(delta),0) s FROM stock_logs WHERE product_id=? AND delta>0').get(p.id).s
  }));
  const ids = products.map(p => p.id);
  const logs = ids.length
    ? db.prepare(`SELECT * FROM stock_logs WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY time DESC LIMIT 100`).all(...ids).map(camel)
    : [];
  ok(res, { products, logs });
});

// ============ 科室销售业绩报表（替代消费者积分，评审文档 6.3） ============
// 口径：归属按收货病区；金额按商品实付（不含配送费）；跨月退款冲减退款发生月；积分按月封账
app.get('/api/v1/dept-performance', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const month = String(req.query.month || '').trim() || fmt(new Date()).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, '月份格式应为 YYYY-MM');
  const campusId = String(req.query.campusId || '');
  const tc = tenantClause(req.tid);
  const extra = campusId ? ' AND campus_id=?' : '';
  const args = [...tc.args, month, ...(campusId ? [campusId] : [])];
  const sc = scopeOf(req);
  const scopeSql = sc ? (sc.departmentIds.length ? ` AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})` : ' AND 1=0') : '';
  const scopeArgs = sc ? [...sc.departmentIds] : [];

  const gmvRows = db.prepare(`SELECT department_id deptId, dept_snapshot deptName, campus_id campusId,
      COUNT(*) orderCnt, COALESCE(SUM(goods_amount),0) gmv
    FROM orders WHERE 1=1 ${tc.sql}${extra}${scopeSql}
      AND strftime('%Y-%m',created_at)=? AND pay_status='paid' AND status<>'cancelled'
    GROUP BY department_id`).all(...tc.args, ...(campusId ? [campusId] : []), ...scopeArgs, month);
  const refundScopeSql = sc ? (sc.departmentIds.length
    ? ` AND r.department_id IN (${sc.departmentIds.map(() => '?').join(',')})` : ' AND 1=0') : '';
  const refundRows = db.prepare(`SELECT r.department_id deptId,
      COALESCE(SUM(r.refund_amount - CASE WHEN r.include_delivery_fee=1 THEN COALESCE(o.delivery_fee,0) ELSE 0 END),0) refundAmt
    FROM returns r JOIN orders o ON o.id=r.order_id
    WHERE 1=1 ${tc.sql.replace(/tenant_id/g, 'r.tenant_id')}
      AND strftime('%Y-%m',r.created_at)=? ${campusId ? ' AND r.campus_id=?' : ''}${refundScopeSql}
      AND r.status IN ('refund_processing','refund_succeeded')
    GROUP BY r.department_id`)
    .all(...tc.args, month, ...(campusId ? [campusId] : []), ...(sc ? sc.departmentIds : []));
  const refundMap = new Map(refundRows.map(r => [r.deptId, Number(r.refundAmt) || 0]));

  // 上月 GMV 用于环比
  const prev = month.replace(/(\d{4})-(\d{2})/, (_, y, m) => m === '01' ? `${Number(y)-1}-12` : `${y}-${String(Number(m)-1).padStart(2,'0')}`);
  const prevRows = db.prepare(`SELECT department_id deptId, COALESCE(SUM(goods_amount),0) gmv
    FROM orders WHERE 1=1 ${tc.sql}${extra}${scopeSql} AND strftime('%Y-%m',created_at)=?
      AND pay_status='paid' AND status<>'cancelled' GROUP BY department_id`)
    .all(...tc.args, ...(campusId ? [campusId] : []), ...scopeArgs, prev);
  const prevMap = new Map(prevRows.map(r => [r.deptId, Number(r.gmv) || 0]));

  const list = gmvRows.map(r => {
    const t = db.prepare('SELECT points_rate,rebate_unit_price FROM tenants WHERE id=?').get(r.campusId ? (db.prepare('SELECT tenant_id FROM campuses WHERE id=?').get(r.campusId) || {}).tenant_id : '');
    const rate = Number(t?.points_rate) || 1;
    const rebateUnit = Number(t?.rebate_unit_price) || 0.01;
    const gmv = Math.round((Number(r.gmv) || 0) * 100) / 100;
    const refund = Math.round((refundMap.get(r.deptId) || 0) * 100) / 100;
    const net = Math.round((gmv - refund) * 100) / 100;
    const points = Math.round(net * rate * 100) / 100;
    const prevGmv = prevMap.get(r.deptId) || 0;
    const sealed = db.prepare('SELECT sealed FROM dept_perf_month WHERE tenant_id=? AND dept_id=? AND stat_month=?')
      .get(req.tid === 'ALL' ? '' : req.tid, r.deptId, month);
    return {
      deptId: r.deptId, deptName: r.deptName || r.deptId, campusId: r.campusId,
      orderCnt: r.orderCnt, gmv, refundAmt: refund, netGmv: net, points,
      mom: prevGmv > 0 ? Math.round(((gmv - prevGmv) / prevGmv) * 10000) / 100 : null,
      rebateAmount: Math.round(points * rebateUnit * 100) / 100,
      sealed: !!(sealed && sealed.sealed)
    };
  }).sort((a, b) => b.points - a.points);
  ok(res, { month, list, pointsRate: 1, note: '归属按收货病区；金额为商品实付不含配送费；退款冲减发生月；返还对象为科室活动经费，不是个人' });
});

// ==================== PRD v1.0 补齐接口 ====================
// FR-INV-001 / FR-INV-003：院区 × 店铺 × 仓库三维库存台账与低库存预警
app.get('/api/v1/inventory', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  let sql = `SELECT i.*,p.name product_name,p.sku,p.category,p.safety_stock p_safety,c.name campus_name,m.name merchant_name
    FROM inventory i JOIN products p ON p.id=i.product_id
    LEFT JOIN campuses c ON c.id=i.campus_id LEFT JOIN merchants m ON m.id=i.merchant_id
    WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'i.tenant_id')}`;
  const args = [...tc.args];
  if (req.query.campusId) { sql += ' AND i.campus_id=?'; args.push(req.query.campusId); }
  if (req.query.productId) { sql += ' AND i.product_id=?'; args.push(req.query.productId); }
  const rows = db.prepare(sql + ' ORDER BY i.campus_id,p.name').all(...args);
  ok(res, rows.map(r => ({
    ...camel(r),
    available: invAvailable(r),
    lowStock: invAvailable(r) <= Number(r.safety_qty || r.p_safety || 0)
  })));
});

app.get('/api/v1/inventory/alerts', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const rows = db.prepare(`SELECT i.*,p.name product_name,p.sku,c.name campus_name
    FROM inventory i JOIN products p ON p.id=i.product_id LEFT JOIN campuses c ON c.id=i.campus_id
    WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'i.tenant_id')}`).all(...tc.args)
    .filter(r => invAvailable(r) <= Number(r.safety_qty || 0))
    .sort((a, b) => invAvailable(a) - invAvailable(b));
  // 预警列表可直接跳转补货：带 productId / campusId
  ok(res, rows.map(r => ({ productId: r.product_id, campusId: r.campus_id, productName: r.product_name,
    sku: r.sku, campusName: r.campus_name, available: invAvailable(r), safety: Number(r.safety_qty || 0) })));
});

// FR-PAY-003：支付流水独立成表，按日对账，差异进入异常列表
app.get('/api/v1/payments/transactions', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const rows = db.prepare(`SELECT * FROM payment_transactions WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
  ok(res, rows.map(camel));
});

app.get('/api/v1/payments/reconcile', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const date = String(req.query.date || fmt(new Date()).slice(0, 10));
  const tc = tenantClause(req.tid);
  const orders = db.prepare(`SELECT id,tenant_id,total_amount,pay_time FROM orders
    WHERE 1=1 ${tc.sql} AND pay_status='paid' AND substr(COALESCE(pay_time,created_at),1,10)=?`).all(...tc.args, date);
  const txs = db.prepare(`SELECT * FROM payment_transactions
    WHERE 1=1 ${tc.sql} AND status='success' AND substr(COALESCE(paid_at,created_at),1,10)=?`).all(...tc.args, date);
  const txByOrder = new Map(txs.map(t => [t.order_id, t]));
  const orderIds = new Set(orders.map(o => o.id));
  const exceptions = [];
  for (const o of orders) {
    const tx = txByOrder.get(o.id);
    if (!tx) exceptions.push({ type: 'missing_transaction', orderId: o.id, amount: Number(o.total_amount) });
    else if (Math.abs(Number(tx.amount) - Number(o.total_amount)) > 0.01) {
      exceptions.push({ type: 'amount_mismatch', orderId: o.id, txId: tx.id,
        orderAmount: Number(o.total_amount), txAmount: Number(tx.amount) });
      db.prepare("UPDATE payment_transactions SET reconcile_status='exception' WHERE id=?").run(tx.id);
    } else {
      db.prepare("UPDATE payment_transactions SET reconcile_status='matched',reconcile_note='' WHERE id=? AND reconcile_status<>'resolved'").run(tx.id);
    }
  }
  for (const t of txs) {
    if (!orderIds.has(t.order_id)) {
      exceptions.push({ type: 'missing_order', orderId: t.order_id, txId: t.id, amount: Number(t.amount) });
      db.prepare("UPDATE payment_transactions SET reconcile_status='exception' WHERE id=?").run(t.id);
    }
  }
  ok(res, { date, orderCount: orders.length, txCount: txs.length,
    matched: orders.length - exceptions.filter(e => e.type !== 'missing_order').length,
    exceptionCount: exceptions.length, exceptions });
});

app.post('/api/v1/payments/reconcile/:id/resolve', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tx = db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(req.params.id);
  if (!tx || (req.tid !== 'ALL' && tx.tenant_id !== req.tid)) return fail(res, '流水不存在', 404);
  const note = String(req.body?.note || '').trim();
  if (!note) return fail(res, '请填写差异处理说明');
  db.prepare("UPDATE payment_transactions SET reconcile_status='resolved',reconcile_note=? WHERE id=?").run(note, tx.id);
  recordAudit(req, 'reconcile_resolve', 'payment_transaction', tx.id, `对账差异处理：${note}`);
  ok(res, { id: tx.id, reconcileStatus: 'resolved', note });
});

// FR-RCD-001：病区推荐映射配置（专属商品 / 科室标签 / 场景包），权重与排序可维护
app.get('/api/v1/recommendation-rules', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  let sql = `SELECT r.*,d.name department_name FROM recommendation_rules r
    LEFT JOIN departments d ON d.id=r.department_id WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'r.tenant_id')}`;
  const args = [...tc.args];
  if (req.query.departmentId) { sql += ' AND r.department_id=?'; args.push(req.query.departmentId); }
  ok(res, db.prepare(sql + ' ORDER BY r.department_id,r.sort DESC,r.weight DESC').all(...args).map(camel));
});

app.post('/api/v1/recommendation-rules', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(b.departmentId, req.tid);
  if (!dept) return fail(res, '病区不存在', 404);
  const type = String(b.ruleType || '');
  if (!['specific_product', 'dept_tag', 'scene_pack'].includes(type)) return fail(res, '规则类型无效');
  const refId = String(b.refId || '').trim(), refValue = String(b.refValue || '').trim();
  if (type === 'specific_product') {
    const p = db.prepare('SELECT 1 FROM products WHERE id=? AND tenant_id=?').get(refId, req.tid);
    if (!p) return fail(res, '推荐商品不存在', 404);
  } else if (!refValue) return fail(res, '请填写标签或场景包名称');
  const id = genId('rr_');
  db.prepare(`INSERT INTO recommendation_rules
    (id,tenant_id,department_id,rule_type,ref_id,ref_value,weight,sort,status)
    VALUES (?,?,?,?,?,?,?,?,'active')`)
    .run(id, req.tid, dept.id, type, refId, refValue, parseInt(b.weight, 10) || 0, parseInt(b.sort, 10) || 0);
  recordAudit(req, 'recommend_rule_create', 'recommendation_rule', id, `${dept.name} 新增 ${type} 规则`);
  ok(res, { id });
});

app.patch('/api/v1/recommendation-rules/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const r = db.prepare('SELECT * FROM recommendation_rules WHERE id=?').get(req.params.id);
  if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '规则不存在', 404);
  const b = req.body || {};
  const before = { status: r.status, weight: r.weight, sort: r.sort, refId: r.ref_id, refValue: r.ref_value };
  db.prepare(`UPDATE recommendation_rules SET ref_id=?,ref_value=?,weight=?,sort=?,status=? WHERE id=?`)
    .run(b.refId !== undefined ? String(b.refId) : r.ref_id,
      b.refValue !== undefined ? String(b.refValue) : r.ref_value,
      b.weight !== undefined ? parseInt(b.weight, 10) || 0 : r.weight,
      b.sort !== undefined ? parseInt(b.sort, 10) || 0 : r.sort,
      b.status !== undefined ? String(b.status) : r.status, r.id);
  recordAudit(req, 'recommend_rule_update', 'recommendation_rule', r.id, `更新病区推荐规则 ${r.id}`,
    { before, after: { status: b.status ?? r.status, weight: b.weight ?? r.weight, sort: b.sort ?? r.sort } });
  ok(res, { id: r.id, updated: true });
});

app.delete('/api/v1/recommendation-rules/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const r = db.prepare('SELECT * FROM recommendation_rules WHERE id=?').get(req.params.id);
  if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '规则不存在', 404);
  db.prepare('DELETE FROM recommendation_rules WHERE id=?').run(r.id);
  recordAudit(req, 'recommend_rule_delete', 'recommendation_rule', r.id, `删除病区推荐规则 ${r.id}`,
    { before: { ruleType: r.rule_type, refId: r.ref_id, refValue: r.ref_value }, after: null });
  ok(res, { id: r.id, deleted: true });
});

// FR-DLV-004：配送说明按四条结构化配置，版本递增驱动小程序首次弹窗
app.patch('/api/v1/tenant/delivery-notice', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const keys = ['time', 'handover', 'fee', 'refund'];
  const labels = { time: '配送时段', handover: '交接规范', fee: '配送费用', refund: '退换政策' };
  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) return fail(res, '弹窗标题不能为空');
  const items = keys.map(k => ({ key: k, label: labels[k], content: String(b.items?.[k] || b[k] || '').trim() }));
  if (items.some(i => !i.content)) return fail(res, '配送说明四条款均需填写');
  const t = getTenantOrFail(req.tid);
  db.prepare(`UPDATE tenants SET delivery_notice_title=?,delivery_notice_items=?,delivery_notice_version=delivery_notice_version+1 WHERE id=?`)
    .run(title, JSON.stringify(items), req.tid);
  const after = { title, items, version: Number(t?.delivery_notice_version || 1) + 1 };
  recordAudit(req, 'delivery_notice_update', 'tenant', req.tid, '更新配送说明四条配置',
    { before: { title: t?.delivery_notice_title, version: t?.delivery_notice_version }, after });
  ok(res, after);
});

// FR-RPT-004：月结积分 → 财务审核 → 返还单 → 打款/挂账 → 科室使用登记
app.get('/api/v1/rebate-bills', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  let sql = `SELECT b.*,d.name department_name FROM rebate_bills b
    LEFT JOIN departments d ON d.id=b.department_id WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'b.tenant_id')}`;
  const args = [...tc.args];
  if (req.query.month) { sql += ' AND b.month=?'; args.push(req.query.month); }
  ok(res, db.prepare(sql + ' ORDER BY b.month DESC,b.created_at DESC').all(...args).map(camel));
});

app.post('/api/v1/rebate-bills/generate', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const month = String(req.body?.month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, '月份格式应为 YYYY-MM');
  const t = getTenantOrFail(req.tid);
  if (!t) return fail(res, '租户不存在', 404);
  const rows = db.prepare(`SELECT o.department_id deptId,d.name deptName,
    COALESCE(SUM(o.goods_amount),0) gmv
    FROM orders o LEFT JOIN departments d ON d.id=o.department_id
    WHERE o.tenant_id=? AND o.pay_status='paid' AND o.status<>'cancelled'
      AND strftime('%Y-%m',o.created_at)=?
    GROUP BY o.department_id`).all(req.tid, month);
  const refunds = db.prepare(`SELECT r.department_id deptId,
      COALESCE(SUM(r.refund_amount - CASE WHEN r.include_delivery_fee=1 THEN COALESCE(o.delivery_fee,0) ELSE 0 END),0) amt
    FROM returns r LEFT JOIN orders o ON o.id=r.order_id
    WHERE r.tenant_id=? AND strftime('%Y-%m',r.created_at)=? AND r.status IN ('refund_processing','refund_succeeded')
    GROUP BY r.department_id`).all(req.tid, month);
  const refundMap = new Map(refunds.map(r => [r.deptId, Number(r.amt) || 0]));
  const rate = Number(t.points_rate) || 1, unit = Number(t.rebate_unit_price) || 0.01;
  const created = [];
  const tx = db.transaction(() => {
    for (const r of rows) {
      const net = Math.max(0, Math.round((Number(r.gmv) - (refundMap.get(r.deptId) || 0)) * 100) / 100);
      const points = Math.round(net * rate * 100) / 100;
      const amount = Math.round(points * unit * 100) / 100;
      const id = genId('rb_');
      const info = db.prepare(`INSERT OR IGNORE INTO rebate_bills
        (id,tenant_id,month,department_id,points,amount,status) VALUES (?,?,?,?,?,?,'draft')`)
        .run(id, req.tid, month, r.deptId, points, amount);
      if (info.changes) created.push({ id, deptId: r.deptId, deptName: r.deptName, points, amount });
    }
  });
  tx();
  recordAudit(req, 'rebate_generate', 'rebate_bill', month, `生成 ${month} 科室返还单 ${created.length} 份`);
  ok(res, { month, created });
});

app.patch('/api/v1/rebate-bills/:id/review', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
  if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
  if (b.status !== 'draft') return fail(res, '当前状态不可审核');
  if (!String(req.body?.approve || '').trim()) return fail(res, '请填写财务审核意见');
  db.prepare("UPDATE rebate_bills SET status='approved',finance_reviewer=?,reviewed_at=? WHERE id=?")
    .run(req.body.approve, fmt(new Date()), b.id);
  recordAudit(req, 'rebate_review', 'rebate_bill', b.id, `财务审核通过：${req.body.approve}`,
    { before: { status: b.status }, after: { status: 'approved' } });
  ok(res, { id: b.id, status: 'approved' });
});

app.patch('/api/v1/rebate-bills/:id/pay', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
  if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
  if (b.status !== 'approved') return fail(res, '请先完成财务审核');
  if (b.payment_status !== 'unpaid') return fail(res, '该返还单已完成打款或挂账');
  const mode = String(req.body?.mode || 'paid');
  if (!['paid', 'on_account', '挂在账'].includes(mode)) return fail(res, '处理方式无效');
  const normMode = mode === 'on_account' || mode === '挂在账' ? 'on_account' : 'paid';
  db.prepare("UPDATE rebate_bills SET payment_status=?,paid_at=? WHERE id=?")
    .run(normMode, fmt(new Date()), b.id);
  recordAudit(req, 'rebate_pay', 'rebate_bill', b.id, `返还处理：${normMode}`,
    { before: { paymentStatus: b.payment_status }, after: { paymentStatus: normMode } });
  ok(res, { id: b.id, paymentStatus: normMode });
});

app.patch('/api/v1/rebate-bills/:id/usage', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
  if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
  if (b.payment_status === 'unpaid') return fail(res, '尚未完成返还，不能登记使用');
  const note = String(req.body?.note || '').trim();
  if (!note) return fail(res, '请填写科室活动使用登记');
  db.prepare('UPDATE rebate_bills SET usage_note=? WHERE id=?').run(note, b.id);
  recordAudit(req, 'rebate_usage', 'rebate_bill', b.id, `科室活动使用登记：${note}`,
    { before: { usageNote: b.usage_note }, after: { usageNote: note } });
  ok(res, { id: b.id, usageNote: note });
});

// 第 7 章埋点：小程序上报 + 后台查询；只记录业务参数，不做个人画像
app.post('/api/v1/mp/analytics', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.body?.appid || req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  const event = String(req.body?.event || '');
  const allowed = ['home_view', 'scene_click', 'product_view', 'product_click', 'add_to_cart',
    'checkout_fail', 'payment_success', 'payment_fail', 'delivery_duration', 'refund'];
  if (!allowed.includes(event)) return fail(res, '埋点事件未定义');
  trackEvent(t.id, event, req.body?.openid || '', req.body?.params || {});
  ok(res, { recorded: true });
});

app.get('/api/v1/analytics/events', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  let sql = `SELECT * FROM analytics_events WHERE 1=1 ${tc.sql}`;
  const args = [...tc.args];
  if (req.query.event) { sql += ' AND event=?'; args.push(req.query.event); }
  const rows = db.prepare(sql + ' ORDER BY created_at DESC,id DESC LIMIT ' + limit).all(...args)
    .map(r => { let params = {}; try { params = JSON.parse(r.params || '{}'); } catch {} return { ...camel(r), params }; });
  ok(res, rows);
});

// FR-STF-003：接口定义保留，本期不开放职工身份额度
app.get('/api/v1/audience/quota', auth, (req, res) =>
  ok(res, { enabled: false, quota: 0, message: '职工身份额度接口已预留，本期未开放' }));

// 操作审计日志（P0-5）
app.get('/api/v1/audit-logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  const rows = db.prepare(`SELECT * FROM audit_logs WHERE 1=1 ${tc.sql} ORDER BY created_at DESC, id DESC LIMIT ${limit}`).all(...tc.args);
  ok(res, rows.map(camel));
});

// ============ 职工专区：本期只预留接口与字段，前台不开放（评审文档 10.5） ============
app.get('/api/v1/audience/list', auth, (req, res) => {
  ok(res, { enabled: false, items: [
    { code: 'patient', name: '患者' }, { code: 'family', name: '家属' },
    { code: 'staff', name: '职工', enabled: false }, { code: 'medical', name: '医护', enabled: false }
  ], message: '职工专区已预留，本期不开放' });
});
app.post('/api/v1/audience/bind', auth, (req, res) => fail(res, '职工身份绑定接口已预留，本期未开放', 501));
app.get('/api/v1/audience/verify', auth, (req, res) => ok(res, { enabled: false, isStaff: false, message: '职工身份校验接口已预留，本期未开放' }));

// ============ 病区自动推荐：优先级命中即返回（评审文档 11.1） ============
function recommendForDept(t, dept) {
  const restricted = !!(dept.is_icu || dept.is_isolation || /新生儿/.test(dept.name));
  const rows = db.prepare(`SELECT p.id,p.name,p.spec,p.price,p.stock,p.category,p.sold_count,p.image_url,c.infection_control
    FROM products p JOIN product_listings l ON l.product_id=p.id
    LEFT JOIN categories c ON c.id=p.category_id
    WHERE p.tenant_id=? AND p.status='on_sale' AND l.campus_id=? AND l.department_id=?`)
    .all(t.id, dept.campus_id, dept.id);
  const allowed = rows.filter(p => !restricted || !jsonArray(p.infection_control).some(k => ['icu', 'isolation', 'neonatal'].includes(k)));
  const slim = p => ({ id: p.id, name: p.name, spec: p.spec, price: Number(p.price), stock: p.stock, category: p.category, imageUrl: p.image_url || '' });
  // 1) 可配置映射：病区专属商品 / 科室标签 / 场景包，按权重与排序命中
  const configured = db.prepare(`SELECT * FROM recommendation_rules
    WHERE tenant_id=? AND department_id=? AND status='active' ORDER BY weight DESC,sort DESC`)
    .all(t.id, dept.id);
  for (const r of configured) {
    const matched = r.rule_type === 'specific_product'
      ? allowed.filter(p => p.id === r.ref_id)
      : allowed.filter(p => p.category === r.ref_value || (p.category || '').includes(r.ref_value || '\u0000'));
    if (matched.length) {
      return { source: r.rule_type, rule: r.ref_value || r.ref_id, products: matched.slice(0, 8).map(slim) };
    }
  }
  // 2) 兼容早期关键词映射：病区名称 → 关联品类
  const rules = [
    { kw: '骨科', cat: '术后康复' }, { kw: '康复', cat: '术后康复' },
    { kw: '产科', cat: '妇幼专护' }, { kw: '儿科', cat: '住院日用' },
    { kw: '肿瘤', cat: '临床营养' }, { kw: '心血管', cat: '临床护理' }
  ];
  const hit = rules.find(r => dept.name.includes(r.kw));
  if (hit) {
    const matched = allowed.filter(p => p.category === hit.cat).sort((a, b) => b.sold_count - a.sold_count);
    if (matched.length) return { source: 'dept_mapping', rule: hit.cat, products: matched.slice(0, 8).map(slim) };
  }
  // 3) 病区可售范围内按销量补充（院感限制已过滤）
  if (allowed.length) {
    return { source: 'campus_hot', products: allowed.sort((a, b) => b.sold_count - a.sold_count).slice(0, 8).map(slim) };
  }
  // 4) 兜底：入院必备通用清单
  const fallback = allowed.filter(p => (p.category || '').includes('入院必备')).slice(0, 8).map(slim);
  return { source: 'fallback', products: fallback };
}
app.get('/api/v1/mp/recommendations', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  // 未选病区仍可浏览：返回入院必备通用清单，不报错
  if (!req.query.departmentId) {
    const rows = db.prepare(`SELECT id,name,spec,price,stock,category,image_url FROM products
      WHERE tenant_id=? AND status='on_sale' AND (category LIKE '%入院必备%' OR category LIKE '%住院日用%')
      ORDER BY sold_count DESC LIMIT 8`).all(t.id);
    return ok(res, { departmentId: '', departmentName: '', source: 'fallback',
      products: rows.map(p => ({ id: p.id, name: p.name, spec: p.spec, price: Number(p.price), stock: p.stock, category: p.category, imageUrl: p.image_url || '' })) });
  }
  const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(req.query.departmentId, t.id);
  if (!dept) return fail(res, '病区无效', 404);
  ok(res, { departmentId: dept.id, departmentName: dept.name, ...recommendForDept(t, dept) });
});

// ================= 小程序端 =================
app.get('/api/v1/mp/products', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  const deptId = req.query.departmentId;
  if (!deptId) return fail(res, '请选择病区');
  const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(deptId, t.id);
  if (!d) return fail(res, '病区无效', 404);
  const minOrderAmount = Number(db.prepare('SELECT min_order_amount FROM campuses WHERE id=?').get(d.campus_id)?.min_order_amount) || 0;
  const audience = String(req.query.audience || 'patient');
  const restricted = !!(d.is_icu || d.is_isolation || /新生儿/.test(d.name));
  // FR-GDS-005：不可售商品不隐藏，前端展示「本病区暂不可配送」且禁止加购
  const list = db.prepare(`SELECT p.* FROM products p
    WHERE p.tenant_id=? AND p.status='on_sale' ORDER BY p.category, p.name`).all(t.id)
    .map(p => {
      const cat = p.category_id ? db.prepare('SELECT * FROM categories WHERE id=?').get(p.category_id) : null;
      const flags = jsonArray(cat?.infection_control);
      const infectionBlocked = restricted && flags.some(k =>
        (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal'));
      const scopes = jsonArray(p.audience_scope);
      const audienceBlocked = scopes.length > 0 && !scopes.includes(audience);
      const listed = !!db.prepare('SELECT 1 FROM product_listings WHERE product_id=? AND campus_id=? AND department_id=?')
        .get(p.id, d.campus_id, d.id);
      const available = invAvailable(invRow(t.id, d.campus_id, p.id, p.merchant_id));
      let unavailableReason = '';
      if (!listed) unavailableReason = '本病区暂不可配送';
      else if (infectionBlocked) unavailableReason = '本病区院感限制，暂不可配送';
      else if (audienceBlocked) unavailableReason = '当前人群不可见';
      else if (p.goods_type !== 'service' && available <= 0) unavailableReason = '本病区暂无库存';
      return {
        id: p.id, sku: p.sku, name: p.name, category: p.category, spec: p.spec,
        imageUrl: p.image_url || '',
        deliveryModes: normalizeDeliveryModes(p.delivery_modes),
        price: Number(p.price), stock: p.goods_type === 'service' ? 0 : available,
        saleable: !unavailableReason, unavailableReason,
        goodsType: p.goods_type || 'goods', categoryType: cat ? cat.type : 'goods',
        deliveryAttrs: jsonArray(cat?.delivery_attrs), refundPolicy: cat?.refund_policy || '未拆封可退',
        infectionControl: flags
      };
    });
  ok(res, { tenantId: t.id, campusId: d.campus_id, departmentId: d.id, minOrderAmount, products: list });
});

// 患者档案：首次下单的姓名/手机号/床号自动落库，前端据此自动填充
app.get('/api/v1/mp/profile', auth, requireRole(R.USER), (req, res) => {
  const openid = req.user.openid;
  const p = openid ? db.prepare('SELECT * FROM patients WHERE openid=?').get(openid) : null;
  const dept = p && p.department_id ? db.prepare('SELECT id,name,campus_id FROM departments WHERE id=?').get(p.department_id) : null;
  const campus = dept ? db.prepare('SELECT id,name FROM campuses WHERE id=?').get(dept.campus_id) : null;
  ok(res, {
    name: p && p.patient_name ? p.patient_name : (req.user.name || ''),
    phone: p && p.phone ? p.phone : (req.user.phone || ''),
    bedNo: p ? p.bed_no || '' : '',
    departmentId: p ? p.department_id || '' : '',
    campusId: p && p.campus_id ? p.campus_id : (dept ? dept.campus_id : ''),
    departmentName: dept ? dept.name : '',
    campusName: campus ? campus.name : '',
    nickname: p ? p.nickname || '' : (req.user.name || ''),
    avatar: p ? p.avatar || '' : '',
    hasProfile: !!(p && p.patient_name)
  });
});

app.get('/api/v1/mp/orders', auth, (req, res) => {
  if (req.user.role !== R.USER) return fail(res, '仅患者端可用', 403);
  // 微信登录按 openid 归属，手机号登录按手机号归属
  const byOpenid = !!req.user.openid;
  const list = db.prepare(`SELECT * FROM orders WHERE tenant_id=? AND ${byOpenid ? 'openid' : 'contact_phone'}=? ORDER BY created_at DESC LIMIT 100`)
    .all(req.user.tenantId, byOpenid ? req.user.openid : req.user.phone).map(orderPayload);
  ok(res, list);
});

// ==================== 多商户与结算（P1-1） ====================
app.get('/api/v1/merchants', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const list = db.prepare(`SELECT * FROM merchants WHERE 1=1 ${tc.sql} ORDER BY type,created_at`).all(...tc.args);
  ok(res, list.map(m => ({ ...camel(m),
    productCount: db.prepare('SELECT COUNT(*) c FROM products WHERE merchant_id=?').get(m.id).c,
    orderCount: db.prepare('SELECT COUNT(*) c FROM orders WHERE merchant_id=?').get(m.id).c
  })));
});
app.post('/api/v1/merchants', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return fail(res, '请填写店铺名称');
  const type = b.type === 'partner' ? 'partner' : 'self';
  if (type === 'self' && db.prepare("SELECT 1 FROM merchants WHERE tenant_id=? AND type='self'").get(req.tid)) {
    return fail(res, '每个租户只能有一个自营店铺');
  }
  const rate = Number(b.commissionRate) || 0;
  if (rate < 0 || rate > 100) return fail(res, '分成比例应在 0-100 之间');
  const id = genId('m_');
  db.prepare(`INSERT INTO merchants (id,tenant_id,name,type,level,contact_name,contact_phone,commission_rate,settlement_cycle,status)
    VALUES (?,?,?,?,?,?,?,?,?,'active')`).run(id, req.tid, name, type,
    String(b.level || 'standard'), String(b.contactName || ''), String(b.contactPhone || ''), rate,
    b.settlementCycle === 'weekly' ? 'weekly' : 'monthly');
  recordAudit(req, 'merchant_create', 'merchant', id, `${name}（${type === 'self' ? '自营' : '入驻'}）`);
  ok(res, { id });
});
app.patch('/api/v1/merchants/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const m = db.prepare('SELECT * FROM merchants WHERE id=?').get(req.params.id);
  if (!m || (req.tid !== 'ALL' && m.tenant_id !== req.tid)) return fail(res, '店铺不存在', 404);
  const b = req.body || {};
  const rate = b.commissionRate === undefined ? Number(m.commission_rate) : Number(b.commissionRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return fail(res, '分成比例应在 0-100 之间');
  db.prepare(`UPDATE merchants SET name=?,level=?,contact_name=?,contact_phone=?,commission_rate=?,settlement_cycle=?,status=? WHERE id=?`)
    .run(b.name ? String(b.name).trim() : m.name, b.level || m.level,
      b.contactName !== undefined ? String(b.contactName) : m.contact_name,
      b.contactPhone !== undefined ? String(b.contactPhone) : m.contact_phone,
      rate, b.settlementCycle || m.settlement_cycle, b.status || m.status, m.id);
  recordAudit(req, 'merchant_update', 'merchant', m.id, `店铺 ${m.name} 配置更新`);
  ok(res, { id: m.id });
});

app.get('/api/v1/settlements', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const period = String(req.query.period || '').trim();
  const rows = db.prepare(`SELECT * FROM settlement_bills WHERE 1=1 ${tc.sql}${period ? ' AND period=?' : ''} ORDER BY period DESC`).all(...tc.args, ...(period ? [period] : []));
  ok(res, rows.map(camel));
});
// 生成月结账单：按店铺汇总订单商品实付与退款，扣除平台分成（自营分成 0）
app.post('/api/v1/settlements/generate', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const period = String(req.body?.period || '').trim();
  if (!/^\d{4}-\d{2}$/.test(period)) return fail(res, '账期格式应为 YYYY-MM');
  const merchants = db.prepare("SELECT * FROM merchants WHERE tenant_id=? AND status='active'").all(req.tid);
  let created = 0;
  const tx = db.transaction(() => {
    for (const m of merchants) {
      const o = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(goods_amount),0) g
        FROM orders WHERE tenant_id=? AND merchant_id=? AND pay_status='paid' AND status<>'cancelled'
          AND strftime('%Y-%m',created_at)=?`).get(req.tid, m.id, period);
      const r = db.prepare(`SELECT COALESCE(SUM(refund_amount),0) a FROM returns
        WHERE tenant_id=? AND status IN ('refund_processing','refund_succeeded')
          AND strftime('%Y-%m',created_at)=? AND order_id IN (SELECT id FROM orders WHERE merchant_id=?)`)
        .get(req.tid, period, m.id);
      const gmv = Math.round(Number(o.g) * 100) / 100;
      const refundAmt = Math.round(Number(r.a) * 100) / 100;
      const commission = Math.round(gmv * (Number(m.commission_rate) || 0) / 100 * 100) / 100;
      const net = Math.round((gmv - refundAmt - commission) * 100) / 100;
      db.prepare(`INSERT INTO settlement_bills
        (id,tenant_id,merchant_id,period,order_cnt,gmv,refund_amt,commission,settlement_amount,status)
        VALUES (?,?,?,?,?,?,?,?,?,'pending')
        ON CONFLICT(tenant_id,merchant_id,period) DO UPDATE SET
          order_cnt=excluded.order_cnt,gmv=excluded.gmv,refund_amt=excluded.refund_amt,
          commission=excluded.commission,settlement_amount=excluded.settlement_amount`)
        .run(genId('st_'), req.tid, m.id, period, o.c, gmv, refundAmt, commission, net);
      created++;
    }
  });
  tx();
  recordAudit(req, 'settlement_generate', 'tenant', req.tid, `${period} 账期生成 ${created} 张结算单`);
  ok(res, { period, created });
});
app.patch('/api/v1/settlements/:id/confirm', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const b = db.prepare('SELECT * FROM settlement_bills WHERE id=?').get(req.params.id);
  if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '结算单不存在', 404);
  if (b.status !== 'pending') return fail(res, '仅待确认结算单可确认');
  db.prepare("UPDATE settlement_bills SET status='confirmed', confirmed_at=? WHERE id=?").run(fmt(new Date()), b.id);
  recordAudit(req, 'settlement_confirm', 'settlement', b.id, `确认账期 ${b.period} 结算金额 ${b.settlement_amount}`);
  ok(res, { id: b.id, status: 'confirmed' });
});
app.patch('/api/v1/settlements/:id/pay', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const b = db.prepare("SELECT * FROM settlement_bills WHERE id=? AND status='confirmed'").get(req.params.id);
  if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '仅已确认结算单可打款', 404);
  db.prepare("UPDATE settlement_bills SET status='paid', paid_at=? WHERE id=?").run(fmt(new Date()), b.id);
  recordAudit(req, 'settlement_pay', 'settlement', b.id, `账期 ${b.period} 打款 ${b.settlement_amount}`);
  ok(res, { id: b.id, status: 'paid' });
});

// ==================== 供应链：供应商 / 入库单 / 盘点（P1-2） ====================
app.get('/api/v1/suppliers', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM suppliers WHERE 1=1 ${tc.sql} ORDER BY created_at`).all(...tc.args).map(camel));
});
app.post('/api/v1/suppliers', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const name = String(req.body?.name || '').trim();
  if (!name) return fail(res, '请填写供应商名称');
  const id = genId('sup_');
  const b = req.body || {};
  db.prepare(`INSERT INTO suppliers (id,tenant_id,name,contact_name,contact_phone,qualification_no,status)
    VALUES (?,?,?,?,?,?,'active')`).run(id, req.tid, name, String(b.contactName || ''),
    String(b.contactPhone || ''), String(b.qualificationNo || ''));
  recordAudit(req, 'supplier_create', 'supplier', id, name);
  ok(res, { id });
});
app.get('/api/v1/purchase-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const list = db.prepare(`SELECT * FROM purchase_orders WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
  ok(res, list.map(p => ({ ...camel(p),
    items: db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id=?').all(p.id).map(camel),
    supplierName: db.prepare('SELECT name FROM suppliers WHERE id=?').get(p.supplier_id)?.name || ''
  })));
});
app.post('/api/v1/purchase-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(b.supplierId, req.tid);
  if (!supplier) return fail(res, '供应商不存在', 404);
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return fail(res, '请至少添加一条入库明细');
  let total = 0;
  const pairs = [];
  for (const it of items) {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(it.productId, req.tid);
    if (!p) return fail(res, '部分商品不存在', 404);
    const qty = parseInt(it.qty, 10), cost = Number(it.unitCost);
    if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) return fail(res, '入库数量或单价不合法');
    total += qty * cost;
    pairs.push({ productId: p.id, productName: p.name, qty, unitCost: cost, amount: Math.round(qty * cost * 100) / 100 });
  }
  const id = genId('po_');
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO purchase_orders (id,tenant_id,supplier_id,campus_id,status,total_amount,operator,note)
      VALUES (?,?,?,?,'draft',?,?,?)`).run(id, req.tid, supplier.id, String(b.campusId || ''),
      Math.round(total * 100) / 100, req.user.name || '', String(b.note || ''));
    const ins = db.prepare(`INSERT INTO purchase_order_items (purchase_order_id,product_id,product_name,qty,unit_cost,amount) VALUES (?,?,?,?,?,?)`);
    pairs.forEach(x => ins.run(id, x.productId, x.productName, x.qty, x.unitCost, x.amount));
    // 三维库存：在途库存增加
    pairs.forEach(x => db.prepare('UPDATE products SET transit_stock=transit_stock+? WHERE id=?').run(x.qty, x.productId));
  });
  tx();
  ok(res, { id, totalAmount: Math.round(total * 100) / 100 });
});
app.post('/api/v1/purchase-orders/:id/receive', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id=?').get(req.params.id);
  if (!po || (req.tid !== 'ALL' && po.tenant_id !== req.tid)) return fail(res, '入库单不存在', 404);
  if (po.status !== 'draft') return fail(res, '该入库单已处理');
  const tx = db.transaction(() => {
    db.prepare("UPDATE purchase_orders SET status='received', received_at=? WHERE id=?").run(fmt(new Date()), po.id);
    const items = db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id=?').all(po.id);
    for (const it of items) {
      db.prepare('UPDATE products SET transit_stock=MAX(0,transit_stock-?) WHERE id=?').run(it.qty, it.product_id);
      const p = db.prepare('SELECT merchant_id FROM products WHERE id=?').get(it.product_id) || {};
      const campusId = po.campus_id || (db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(it.product_id)?.campus_id || '');
      if (campusId) invRestock(po.tenant_id, campusId, it.product_id, p.merchant_id, it.qty, req.user.name || '系统', '供应商入库单 ' + po.id);
      else db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(it.qty, it.product_id);
    }
  });
  tx();
  recordAudit(req, 'purchase_receive', 'purchase_order', po.id, `入库单 ${po.id} 确认收货`);
  ok(res, { id: po.id, status: 'received' });
});
app.get('/api/v1/stock-checks', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM stock_checks WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args).map(camel));
});
app.post('/api/v1/stock-checks', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(b.productId, req.tid);
  if (!p) return fail(res, '商品不存在', 404);
  const actual = parseInt(b.actualStock, 10);
  if (!Number.isInteger(actual) || actual < 0) return fail(res, '实盘数量必须是非负整数');
  const diff = actual - Number(p.stock);
  const id = genId('sc_');
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO stock_checks (id,tenant_id,campus_id,product_id,product_name,book_stock,actual_stock,difference,note,operator)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, req.tid, String(b.campusId || ''), p.id, p.name, p.stock, actual, diff,
      String(b.note || ''), req.user.name || '');
    db.prepare('UPDATE products SET stock=? WHERE id=?').run(actual, p.id);
    const campusId = String(b.campusId || '') || (db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(p.id)?.campus_id || '');
    const inv = campusId ? invRow(req.tid, campusId, p.id, p.merchant_id) : null;
    if (inv) {
      const total = Math.max(0, actual + Number(inv.locked_qty) + Number(inv.sold_qty));
      db.prepare('UPDATE inventory SET total_qty=?,updated_at=? WHERE id=?').run(total, fmt(new Date()), inv.id);
    }
  });
  tx();
  recordAudit(req, 'stock_check', 'product', p.id, `盘点 ${p.name}：账面 ${p.stock}，实盘 ${actual}，差异 ${diff}`,
    { before: { stock: p.stock }, after: { stock: actual, difference: diff } });
  ok(res, { id, difference: diff });
});

// ==================== 订阅消息推送（P0-4） ====================
function pushMessage(scene, order, extra = {}) {
  try {
    const tpl = db.prepare('SELECT * FROM message_templates WHERE tenant_id=? AND scene=?').get(order.tenant_id, scene);
    const titles = { order_created: '下单成功通知', order_accepted: '配送员已接单', order_delivered: '物资已送达', refund_success: '退款到账通知' };
    const contents = {
      order_created: `订单 ${order.id} 已支付，预计 30 分钟内送达`,
      order_accepted: `订单 ${order.id} 已由 ${extra.riderName || '配送员'} 接单`,
      order_delivered: `订单 ${order.id} 已送达 ${order.bed_no || ''}，请查收`,
      refund_success: `退款 ${extra.amount || ''} 元已原路退回原支付账户`
    };
    db.prepare(`INSERT INTO message_logs (tenant_id,scene,openid,order_id,title,content,status) VALUES (?,?,?,?,?,?,?)`)
      .run(order.tenant_id, scene, order.openid || '', order.id, titles[scene] || scene, contents[scene] || '',
        tpl && tpl.enabled ? 'enabled' : 'mock');
    return true;
  } catch (e) { console.error('pushMessage error:', e.message); return false; }
}
app.get('/api/v1/message/templates', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM message_templates WHERE 1=1 ${tc.sql} ORDER BY scene`).all(...tc.args).map(camel));
});
app.patch('/api/v1/message/templates/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(req.params.id);
  if (!t || (req.tid !== 'ALL' && t.tenant_id !== req.tid)) return fail(res, '消息模板不存在', 404);
  db.prepare('UPDATE message_templates SET template_id=?,enabled=? WHERE id=?')
    .run(req.body?.templateId !== undefined ? String(req.body.templateId) : t.template_id,
      req.body?.enabled ? 1 : 0, t.id);
  ok(res, { id: t.id });
});
app.get('/api/v1/message/logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const list = db.prepare(`SELECT * FROM message_logs WHERE 1=1 ${tc.sql} ORDER BY created_at DESC LIMIT 200`).all(...tc.args);
  ok(res, list.map(camel));
});

// ==================== 可视化装修（P2-1） ====================
app.get('/api/v1/decoration/schemas', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM page_schemas WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args).map(c => ({
    ...camel(c), components: jsonArray(c.schema_json)
  })));
});
app.post('/api/v1/decoration/schemas', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const name = String(b.name || '未命名页面').trim();
  const id = genId('ps_');
  db.prepare(`INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,status) VALUES (?,?,?,?,?,'draft')`)
    .run(id, req.tid, String(b.pageKey || 'home'), name, JSON.stringify(Array.isArray(b.components) ? b.components : []));
  ok(res, { id });
});
app.patch('/api/v1/decoration/schemas/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
  if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
  const b = req.body || {};
  db.prepare('UPDATE page_schemas SET name=?,schema_json=?,page_key=? WHERE id=?')
    .run(b.name !== undefined ? String(b.name) : s.name,
      b.components !== undefined ? JSON.stringify(b.components) : s.schema_json,
      b.pageKey !== undefined ? String(b.pageKey) : s.page_key, s.id);
  ok(res, { id: s.id });
});
app.post('/api/v1/decoration/schemas/:id/publish', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
  if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
  const tx = db.transaction(() => {
    db.prepare("UPDATE page_schemas SET status='published', published_at=? WHERE id=?").run(fmt(new Date()), s.id);
    db.prepare("UPDATE page_schemas SET status='draft' WHERE tenant_id=? AND page_key=? AND id<>? AND status='published'").run(s.tenant_id, s.page_key, s.id);
    // 按院区投放：未指定则投放全院
    const campusId = String(req.body?.campusId || '');
    db.prepare(`INSERT INTO shop_pages (id,tenant_id,campus_id,page_key,schema_id,status) VALUES (?,?,?,?,?,'active')
      ON CONFLICT(tenant_id,campus_id,page_key) DO UPDATE SET schema_id=excluded.schema_id,status='active'`)
      .run(genId('sp_'), s.tenant_id, campusId, s.page_key, s.id);
  });
  tx();
  recordAudit(req, 'decoration_publish', 'page_schema', s.id, `发布 ${s.page_key} 页面${req.body?.campusId ? '（指定院区）' : '（全院）'}`);
  ok(res, { id: s.id, status: 'published' });
});
app.post('/api/v1/decoration/schemas/:id/copy', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
  if (!s || (req.tid !== 'ALL' && s.tenant_id !== req.tid)) return fail(res, '页面方案不存在', 404);
  const id = genId('ps_');
  db.prepare(`INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,status) VALUES (?,?,?,?,?,'draft')`)
    .run(id, s.tenant_id, s.page_key, s.name + '（副本）', s.schema_json);
  ok(res, { id });
});
app.get('/api/v1/mp/decoration', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  const campusId = String(req.query.campusId || '');
  let sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId);
  if (!sp) sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
  if (!sp) return ok(res, { components: [], source: 'none' });
  const s = db.prepare("SELECT * FROM page_schemas WHERE id=? AND status='published'").get(sp.schema_id);
  if (!s) return ok(res, { components: [], source: 'none' });
  ok(res, { pageKey: s.page_key, name: s.name, components: jsonArray(s.schema_json), source: 'published' });
});

// ==================== 小程序店面管理 ====================
const STOREFRONT_COMPONENTS = [
  { type: 'hero', title: '品牌头部（本院 · 店名 · Logo）', enabled: true },
  { type: 'search', title: '搜索框', enabled: true },
  { type: 'banner', title: '运营 Banner', enabled: true },
  { type: 'categories', title: '分类宫格', enabled: true },
  { type: 'recommend', title: '专属推荐', enabled: true },
  { type: 'departments', title: '科室导航', enabled: true },
  { type: 'coupons', title: '优惠券', enabled: true },
  { type: 'goods', title: '精选热卖', enabled: true }
];
const STOREFRONT_CATEGORIES = [
  { label: '职工专区', icon: '👔', scene: '全部', hl: true },
  { label: '住院必需', icon: '🛏', scene: '入院必备' },
  { label: '特殊食品', icon: '🥛', scene: '住院期间' },
  { label: '药食同源', icon: '🌿', scene: '住院期间' },
  { label: '康复保健', icon: '🩺', scene: '术后康复' },
  { label: '科室导航', icon: '🏥', scene: '科室导航' },
  { label: '食品饮料', icon: '🥤', scene: '住院期间' },
  { label: '日用百货', icon: '🧻', scene: '入院必备' },
  { label: '水果鲜花', icon: '🍎', scene: '住院期间' },
  { label: '快递到家', icon: '📦', scene: '居家管理', hl: true }
];
const COMPONENT_ALIAS = { wardbar: 'hero', scenes: 'categories', notice: 'notice' };

function storefrontActiveComponents(t, campusId) {
  const row = db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '') ||
    db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
  const custom = row ? jsonArray(row.components_json) : [];
  if (custom.length) return { list: custom.map(c => ({ ...c, type: COMPONENT_ALIAS[c.type] || c.type })), source: 'storefront' };
  // 兼容已发布的可视化装修方案
  let sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '');
  if (!sp) sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
  if (sp) {
    const s = db.prepare("SELECT * FROM page_schemas WHERE id=? AND status='published'").get(sp.schema_id);
    if (s) {
      const list = jsonArray(s.schema_json).filter(c => c.enabled !== false)
        .map(c => ({ ...c, type: COMPONENT_ALIAS[c.type] || c.type }));
      if (list.length) return { list, source: 'decoration' };
    }
  }
  return { list: STOREFRONT_COMPONENTS, source: 'default' };
}

function storefrontPayload(t, campusId) {
  const row = db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '') ||
    db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
  const active = storefrontActiveComponents(t, campusId);
  const cats = row ? jsonArray(row.categories_json) : [];
  return {
    tenantId: t.id,
    campusId: campusId || '',
    storeName: (row && row.store_name) || t.name,
    logoUrl: (row && row.logo_url) || '',
    bannerTitle: (row && row.banner_title) || t.banner_title || '新品推荐',
    bannerSub: (row && row.banner_sub) || t.banner_sub || '',
    bannerImage: (row && row.banner_image) || '',
    noticeTitle: (row && row.notice_title) || '',
    noticeContent: (row && row.notice_content) || '',
    themePrimary: (row && row.theme_primary) || '',
    themeSecondary: (row && row.theme_secondary) || '',
    categories: cats.length ? cats : STOREFRONT_CATEGORIES,
    components: active.list,
    componentSource: active.source,
    updatedAt: (row && row.updated_at) || '',
    updatedBy: (row && row.updated_by) || ''
  };
}

app.get('/api/v1/tenant/storefront', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const rows = db.prepare('SELECT * FROM storefront_configs WHERE tenant_id=? ORDER BY campus_id').all(req.tid);
  ok(res, rows.map(r => ({
    ...camel(r), categories: jsonArray(r.categories_json), components: jsonArray(r.components_json)
  })));
});

app.patch('/api/v1/tenant/storefront', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const campusId = String(b.campusId || '');
  if (campusId && !db.prepare('SELECT 1 FROM campuses WHERE id=? AND tenant_id=?').get(campusId, req.tid))
    return fail(res, '院区不存在', 404);
  const colors = [['themePrimary', b.themePrimary], ['themeSecondary', b.themeSecondary]];
  for (const [label, val] of colors) {
    if (val && !/^#[0-9a-fA-F]{6}$/.test(String(val))) return fail(res, label + ' 必须是 #RRGGBB 格式');
  }
  const vals = [
    String(b.storeName || '').trim(), String(b.logoUrl || '').trim(),
    String(b.bannerTitle || '').trim(), String(b.bannerSub || '').trim(), String(b.bannerImage || '').trim(),
    String(b.noticeTitle || '').trim(), String(b.noticeContent || '').trim(),
    String(b.themePrimary || '').trim(), String(b.themeSecondary || '').trim(),
    JSON.stringify(Array.isArray(b.categories) ? b.categories : []),
    JSON.stringify(Array.isArray(b.components) ? b.components : []),
    fmt(new Date()), req.user.name || req.user.id || ''
  ];
  const cur = db.prepare('SELECT id FROM storefront_configs WHERE tenant_id=? AND campus_id=?').get(req.tid, campusId);
  if (cur) {
    db.prepare(`UPDATE storefront_configs SET store_name=?,logo_url=?,banner_title=?,banner_sub=?,banner_image=?,
      notice_title=?,notice_content=?,theme_primary=?,theme_secondary=?,categories_json=?,components_json=?,
      updated_at=?,updated_by=? WHERE id=?`).run(...vals, cur.id);
  } else {
    db.prepare(`INSERT INTO storefront_configs
      (tenant_id,campus_id,store_name,logo_url,banner_title,banner_sub,banner_image,notice_title,notice_content,
       theme_primary,theme_secondary,categories_json,components_json,updated_at,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.tid, campusId, ...vals);
  }
  recordAudit(req, 'storefront_update', 'tenant', req.tid,
    `更新${campusId ? '院区' : '全院'}小程序店面配置（店名/展示样式/组件编排）`);
  ok(res, storefrontPayload(getTenantOrFail(req.tid), campusId));
});

app.delete('/api/v1/tenant/storefront', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const campusId = String(req.query.campusId || '');
  const r = db.prepare('DELETE FROM storefront_configs WHERE tenant_id=? AND campus_id=?').run(req.tid, campusId);
  if (!r.changes) return fail(res, '该配置不存在', 404);
  recordAudit(req, 'storefront_delete', 'tenant', req.tid, `删除${campusId ? '院区' : '全院'}小程序店面配置，恢复默认`);
  ok(res, { deleted: true });
});

app.get('/api/v1/mp/storefront', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  ok(res, storefrontPayload(t, String(req.query.campusId || '')));
});

// ==================== 优惠券营销（P2-2） ====================
function couponDiscount(coupon, goodsAmount) {
  if (!coupon || Number(coupon.threshold) > goodsAmount) return 0;
  const type = coupon.type === 'discount' ? 'discount' : 'full_reduce';
  const val = Number(coupon.amount);
  const raw = type === 'discount' ? (val > 0 && val < 1 ? goodsAmount * (1 - val) : 0) : Math.max(0, val);
  return Math.min(goodsAmount, Math.round(raw * 100) / 100);
}
app.get('/api/v1/coupons', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM coupons WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args).map(camel));
});
app.post('/api/v1/coupons', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const threshold = Number(b.threshold), amount = Number(b.amount);
  if (!name) return fail(res, '请填写优惠券名称');
  if (!Number.isFinite(threshold) || threshold < 0 || !Number.isFinite(amount) || amount < 0) return fail(res, '门槛与优惠金额必须是非负数字');
  if (b.type === 'discount' && (amount <= 0 || amount >= 1)) return fail(res, '折扣券折扣率需在 0 到 1 之间（如 0.85 表示 85 折）');
  const id = genId('cp_');
  db.prepare(`INSERT INTO coupons (id,tenant_id,name,type,threshold,amount,total,valid_from,valid_to,scope,scope_value,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'active')`).run(id, req.tid, name,
    b.type === 'discount' ? 'discount' : 'full_reduce', threshold, amount, parseInt(b.total, 10) || 100,
    String(b.validFrom || ''), String(b.validTo || ''), String(b.scope || 'all'), String(b.scopeValue || ''));
  recordAudit(req, 'coupon_create', 'coupon', id, `${name}，门槛 ${threshold}，优惠 ${amount}`);
  ok(res, { id });
});
app.patch('/api/v1/coupons/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const c = db.prepare('SELECT * FROM coupons WHERE id=?').get(req.params.id);
  if (!c || (req.tid !== 'ALL' && c.tenant_id !== req.tid)) return fail(res, '优惠券不存在', 404);
  const b = req.body || {};
  db.prepare('UPDATE coupons SET name=?,threshold=?,amount=?,total=?,valid_from=?,valid_to=?,status=? WHERE id=?')
    .run(b.name !== undefined ? String(b.name) : c.name,
      b.threshold !== undefined ? Number(b.threshold) : c.threshold,
      b.amount !== undefined ? Number(b.amount) : c.amount,
      b.total !== undefined ? parseInt(b.total, 10) || c.total : c.total,
      b.validFrom !== undefined ? String(b.validFrom) : c.valid_from,
      b.validTo !== undefined ? String(b.validTo) : c.valid_to,
      b.status || c.status, c.id);
  ok(res, { id: c.id });
});
app.get('/api/v1/mp/coupons', auth, requireRole(R.USER), (req, res) => {
  const tid = req.user.tenantId;
  const list = db.prepare("SELECT * FROM coupons WHERE tenant_id=? AND status='active' ORDER BY threshold").all(tid);
  // claimed 保留为「已领取总数」，是否领过用独立字段，避免前端展示剩余张数时把布尔当数字
  ok(res, list.map(c => ({ ...camel(c), claimedByMe: db.prepare('SELECT 1 FROM user_coupons WHERE coupon_id=? AND openid=?').get(c.id, req.user.openid) ? true : false })));
});
app.post('/api/v1/mp/coupons/:id/claim', auth, requireRole(R.USER), (req, res) => {
  const c = db.prepare("SELECT * FROM coupons WHERE id=? AND tenant_id=? AND status='active'").get(req.params.id, req.user.tenantId);
  if (!c) return fail(res, '优惠券不存在', 404);
  if (db.prepare('SELECT 1 FROM user_coupons WHERE coupon_id=? AND openid=?').get(c.id, req.user.openid)) return fail(res, '已领取该优惠券');
  const todayStr = fmt(new Date()).slice(0, 10);
  if (c.valid_to && todayStr > c.valid_to) return fail(res, '优惠券已过期');
  if (Number(c.claimed) >= Number(c.total)) return fail(res, '优惠券已领完');
  let okClaim = false;
  const tx = db.transaction(() => {
    const upd = db.prepare('UPDATE coupons SET claimed=claimed+1 WHERE id=? AND claimed < total').run(c.id);
    if (!upd.changes) return;
    db.prepare('INSERT INTO user_coupons (id,coupon_id,tenant_id,openid) VALUES (?,?,?,?)')
      .run(genId('uc_'), c.id, c.tenant_id, req.user.openid);
    okClaim = true;
  });
  tx();
  if (!okClaim) return fail(res, '优惠券已领完');
  ok(res, { couponId: c.id });
});
app.get('/api/v1/mp/my-coupons', auth, requireRole(R.USER), (req, res) => {
  const list = db.prepare(`SELECT uc.*, c.name, c.type, c.threshold, c.amount, c.valid_from, c.valid_to
    FROM user_coupons uc JOIN coupons c ON c.id=uc.coupon_id
    WHERE uc.openid=? ORDER BY uc.claimed_at DESC`).all(req.user.openid);
  ok(res, list.map(camel));
});

// ==================== 租户自助计费（P2-4） ====================
app.get('/api/v1/plans', auth, (req, res) => {
  ok(res, db.prepare("SELECT * FROM plans WHERE status='active' ORDER BY price_monthly").all().map(p => ({ ...camel(p), features: jsonArray(p.features) })));
});
app.get('/api/v1/subscription', auth, tenant, (req, res) => {
  if (req.tid === 'ALL' || !req.tid) return fail(res, '请先选择具体租户');
  const sub = db.prepare(`SELECT s.*, p.name plan_name, p.price_monthly, p.features
    FROM tenant_subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.tenant_id=?`).get(req.tid);
  if (!sub) return ok(res, null);
  const days = Math.ceil((new Date(sub.expire_at).getTime() - Date.now()) / 86400000);
  ok(res, { ...camel(sub), features: jsonArray(sub.features), daysLeft: days, expiring: days <= 30 });
});
app.post('/api/v1/subscription/subscribe', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL' || !req.tid) return fail(res, '请先选择具体租户');
  const p = db.prepare("SELECT * FROM plans WHERE id=? AND status='active'").get(req.body?.planId);
  if (!p) return fail(res, '套餐不存在', 404);
  const start = fmt(new Date()).slice(0, 10);
  const d = new Date(); d.setFullYear(d.getFullYear() + 1);
  const expire = fmt(d).slice(0, 10);
  const tx = db.transaction(() => {
    const exists = db.prepare('SELECT 1 FROM tenant_subscriptions WHERE tenant_id=?').get(req.tid);
    if (exists) {
      db.prepare("UPDATE tenant_subscriptions SET plan_id=?,start_at=?,expire_at=?,status='active' WHERE tenant_id=?")
        .run(p.id, start, expire, req.tid);
    } else {
      db.prepare(`INSERT INTO tenant_subscriptions (id,tenant_id,plan_id,start_at,expire_at,status,auto_renew)
        VALUES (?,?,?,?,?,'active',1)`).run(genId('sub_'), req.tid, p.id, start, expire);
    }
    db.prepare(`INSERT INTO billing_records (id,tenant_id,subscription_id,amount,period,status,paid_at)
      VALUES (?,?,?,?,?,'paid',?)`).run(genId('br_'), req.tid, p.id, Number(p.price_monthly), start.slice(0, 7), fmt(new Date()));
  });
  tx();
  recordAudit(req, 'subscription_change', 'tenant', req.tid, `订阅套餐 ${p.name}`);
  ok(res, { planId: p.id, expireAt: expire });
});
app.get('/api/v1/billing-records', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM billing_records WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args).map(camel));
});

// ==================== 服务包履约：开通 / 预约 / 随访 / 协议 ====================
const SERVICE_FLOW = ['pending_payment', 'pending_activate', 'pending_booking', 'in_service', 'completed'];
app.get('/api/v1/service/orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const list = db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${tc.sql} AND o.order_type='service' ORDER BY o.created_at DESC`).all(...tc.args);
  ok(res, list.map(o => ({ ...orderPayload(o),
    bookings: db.prepare('SELECT * FROM service_bookings WHERE order_id=?').all(o.id).map(camel),
    visitCount: db.prepare('SELECT COUNT(*) c FROM service_visits WHERE order_id=?').get(o.id).c,
    agreementSigned: !!db.prepare('SELECT 1 FROM service_agreements WHERE order_id=? AND signed_at<>?').get(o.id, '')
  })));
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
  ok(res, db.prepare(`SELECT b.*, o.patient_name, o.contact_phone, o.bed_no FROM service_bookings b
    JOIN orders o ON o.id=b.order_id WHERE 1=1 ${tc.sql.replace(/tenant_id/g, 'b.tenant_id')} ORDER BY b.service_date`).all(...tc.args).map(camel));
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
    db.prepare(`INSERT INTO service_bookings (id,tenant_id,order_id,openid,service_date,service_time,staff_name,address,note)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id, o.tenant_id, o.id, o.openid, String(b.serviceDate), String(b.serviceTime),
      String(b.staffName || ''), String(b.address || ''), String(b.note || ''));
    db.prepare("UPDATE orders SET service_status='in_service' WHERE id=?").run(o.id);
  });
  tx();
  ok(res, { id });
});
app.patch('/api/v1/service/bookings/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const bk = db.prepare('SELECT * FROM service_bookings WHERE id=?').get(req.params.id);
  if (!bk || (req.tid !== 'ALL' && bk.tenant_id !== req.tid)) return fail(res, '预约不存在', 404);
  db.prepare('UPDATE service_bookings SET staff_name=?,status=?,note=? WHERE id=?')
    .run(req.body?.staffName !== undefined ? String(req.body.staffName) : bk.staff_name,
      req.body?.status || bk.status, req.body?.note !== undefined ? String(req.body.note) : bk.note, bk.id);
  ok(res, { id: bk.id });
});
app.get('/api/v1/service/visits', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  ok(res, db.prepare(`SELECT * FROM service_visits WHERE 1=1 ${tc.sql} ORDER BY visit_date DESC`).all(...tc.args).map(camel));
});
app.post('/api/v1/service/visits', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const o = db.prepare("SELECT * FROM orders WHERE id=? AND tenant_id=? AND order_type='service'").get(b.orderId, req.tid);
  if (!o) return fail(res, '服务订单不存在', 404);
  const content = String(b.content || '').trim();
  if (!content) return fail(res, '请填写随访记录');
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO service_visits (tenant_id,order_id,booking_id,visit_date,content,staff_name,next_plan)
      VALUES (?,?,?,?,?,?,?)`).run(req.tid, o.id, String(b.bookingId || ''), String(b.visitDate || fmt(new Date()).slice(0, 10)),
      content, req.user.name || '', String(b.nextPlan || ''));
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
  db.prepare(`INSERT INTO service_agreements (id,tenant_id,order_id,openid,agreement_text,signed_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .run(genId('sa_'), o.tenant_id, o.id, o.openid, text, fmt(new Date()));
  ok(res, { orderId: o.id, signedAt: fmt(new Date()) });
});
app.get('/api/v1/mp/service/orders', auth, requireRole(R.USER), (req, res) => {
  const list = db.prepare(`SELECT * FROM orders WHERE tenant_id=? AND openid=? AND order_type='service' ORDER BY created_at DESC`)
    .all(req.user.tenantId, req.user.openid);
  ok(res, list.map(o => ({ ...orderPayload(o),
    bookings: db.prepare('SELECT * FROM service_bookings WHERE order_id=?').all(o.id).map(camel),
    visits: db.prepare('SELECT * FROM service_visits WHERE order_id=? ORDER BY visit_date').all(o.id).map(camel),
    agreement: db.prepare('SELECT signed_at FROM service_agreements WHERE order_id=?').get(o.id) || null
  })));
});
app.get('/api/v1/mp/service/visits', auth, requireRole(R.USER), (req, res) => {
  ok(res, db.prepare(`SELECT v.* FROM service_visits v JOIN orders o ON o.id=v.order_id
    WHERE o.tenant_id=? AND o.openid=? ORDER BY v.visit_date DESC`).all(req.user.tenantId, req.user.openid).map(camel));
});

// ==================== 独立骑手端：接单 / 轨迹 / 送达 ====================
app.get('/api/v1/rider/available-orders', auth, tenant, requireRole(R.RIDER), (req, res) => {
  const deptIds = db.prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?').all(req.user.id).map(r => r.department_id);
  const rows = db.prepare(`SELECT o.* FROM orders o WHERE o.tenant_id=? AND o.status='prepared'
    AND o.rider_id='' AND o.delivery_mode IN ('bed','delivery') ORDER BY o.created_at`).all(req.user.tenantId);
  ok(res, rows.filter(o => !deptIds.length || deptIds.includes(o.department_id)).map(orderPayload));
});
app.post('/api/v1/orders/:id/accept', auth, tenant, requireRole(R.RIDER), (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o || o.tenant_id !== req.user.tenantId) return fail(res, '订单不存在', 404);
  if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，不可接单');
  if (o.status !== 'prepared' || o.rider_id) return fail(res, '当前订单不可接单');
  if (o.rider_source === 'third_party') return fail(res, '第三方配送订单不可由院内配送员抢单', 409);
  if (normalizeDeliveryMode(o.delivery_mode) !== 'bed') return fail(res, '仅配送到病床订单可由院内配送员接单', 409);
  const deptIds = db.prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?').all(req.user.id).map(r => r.department_id);
  if (deptIds.length && !deptIds.includes(o.department_id)) return fail(res, '不在您的管辖范围内', 403);
  const riderName = db.prepare('SELECT name FROM staff WHERE id=?').get(req.user.id)?.name || req.user.name || '配送员';
  let accepted = false;
  const tx = db.transaction(() => {
    const upd = db.prepare("UPDATE orders SET rider_id=?,status='assigned',accepted_at=? WHERE id=? AND status='prepared' AND rider_id=''").run(req.user.id, fmt(new Date()), o.id);
    if (!upd.changes) return;
    db.prepare(`INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,location_name,note) VALUES (?,?,?,?,?)`)
      .run(o.tenant_id, o.id, req.user.id, '配送员已接单', '接单');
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
  db.prepare(`INSERT INTO delivery_tracks (tenant_id,order_id,rider_id,latitude,longitude,location_name,note)
    VALUES (?,?,?,?,?,?,?)`).run(o.tenant_id, o.id, req.user.id, Number(b.latitude) || 0, Number(b.longitude) || 0,
    String(b.locationName || ''), String(b.note || ''));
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

// ==================== 外部配送系统对接 ====================
function providerView(p, exposeKey = false) {
  const v = {
    id: p.id, tenantId: p.tenant_id, code: p.code, name: p.name, baseUrl: p.base_url,
    dispatchPath: p.dispatch_path, timeoutMs: Number(p.timeout_ms), retryMax: Number(p.retry_max),
    enabled: !!p.enabled, createdAt: p.created_at
  };
  if (exposeKey) v.appKey = p.app_key;
  return v;
}
function validProviderInput(b, partial = false) {
  if (!partial || b.code !== undefined) {
    if (!/^[A-Z0-9_-]{2,32}$/.test(String(b.code || '').trim().toUpperCase())) return '服务方编码需为 2-32 位大写字母/数字/下划线/连字符';
  }
  if (!partial || b.name !== undefined) if (!String(b.name || '').trim()) return '服务方名称不能为空';
  if (!partial || b.baseUrl !== undefined) {
    const u = String(b.baseUrl || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/i.test(u)) return 'baseUrl 必须是合法 http(s) 地址';
  }
  if (!partial || b.appKey !== undefined) if (String(b.appKey || '').trim().length < 4) return 'appKey 至少 4 位';
  if (!partial || b.appSecret !== undefined) if (String(b.appSecret || '').trim().length < 8) return 'appSecret 至少 8 位';
  if (b.dispatchPath !== undefined && !/^\/[^\s]*$/.test(String(b.dispatchPath))) return 'dispatchPath 必须以 / 开头';
  if (b.timeoutMs !== undefined && (!Number.isInteger(Number(b.timeoutMs)) || Number(b.timeoutMs) < 1000 || Number(b.timeoutMs) > 30000)) return 'timeoutMs 需在 1000-30000 之间';
  if (b.retryMax !== undefined && (!Number.isInteger(Number(b.retryMax)) || Number(b.retryMax) < 0 || Number(b.retryMax) > 5)) return 'retryMax 需在 0-5 之间';
  return '';
}

app.get('/api/v1/delivery/providers', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const tc = tenantClause(req.tid);
  const rows = db.prepare(`SELECT * FROM delivery_providers WHERE 1=1 ${tc.sql} ORDER BY created_at`).all(...tc.args);
  ok(res, rows.map(p => providerView(p, true)));
});
app.post('/api/v1/delivery/providers', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
  const b = req.body || {};
  const invalid = validProviderInput(b);
  if (invalid) return fail(res, invalid);
  const code = String(b.code).trim().toUpperCase();
  if (db.prepare('SELECT 1 FROM delivery_providers WHERE tenant_id=? AND code=?').get(req.tid, code)) return fail(res, '服务方编码已存在');
  const id = genId('dp_');
  db.prepare(`INSERT INTO delivery_providers
    (id,tenant_id,code,name,base_url,app_key,app_secret,dispatch_path,timeout_ms,retry_max,enabled)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, req.tid, code, String(b.name).trim(),
    String(b.baseUrl).trim().replace(/\/+$/, ''), String(b.appKey).trim(), String(b.appSecret).trim(),
    String(b.dispatchPath || '/orders'), Number(b.timeoutMs ?? 5000), Number(b.retryMax ?? 2), b.enabled === false ? 0 : 1);
  recordAudit(req, 'delivery_provider_create', 'delivery_provider', id, `新增外部配送服务方 ${code}`);
  ok(res, { id });
});
app.patch('/api/v1/delivery/providers/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '服务方不存在', 404);
  const b = req.body || {};
  const invalid = validProviderInput(b, true);
  if (invalid) return fail(res, invalid);
  const v = k => b[k] !== undefined ? k : null;
  db.prepare(`UPDATE delivery_providers SET code=?,name=?,base_url=?,app_key=?,app_secret=?,dispatch_path=?,timeout_ms=?,retry_max=?,enabled=? WHERE id=?`)
    .run(v('code') ? String(b.code).trim().toUpperCase() : p.code,
      v('name') ? String(b.name).trim() : p.name,
      v('baseUrl') ? String(b.baseUrl).trim().replace(/\/+$/, '') : p.base_url,
      v('appKey') ? String(b.appKey).trim() : p.app_key,
      v('appSecret') ? String(b.appSecret).trim() : p.app_secret,
      v('dispatchPath') ? String(b.dispatchPath) : p.dispatch_path,
      v('timeoutMs') ? Number(b.timeoutMs) : p.timeout_ms,
      v('retryMax') ? Number(b.retryMax) : p.retry_max,
      b.enabled === undefined ? p.enabled : (b.enabled ? 1 : 0), p.id);
  recordAudit(req, 'delivery_provider_update', 'delivery_provider', p.id, `更新外部配送服务方 ${p.code}`);
  ok(res, { id: p.id });
});
app.delete('/api/v1/delivery/providers/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
  const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '服务方不存在', 404);
  const used = db.prepare("SELECT COUNT(*) c FROM orders WHERE delivery_provider_id=? AND status NOT IN ('completed','cancelled')").get(p.id).c;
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
  db.prepare("UPDATE orders SET rider_source='third_party',delivery_provider_id=?,dispatch_status='pending' WHERE id=?")
    .run(p.id, o.id);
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
  const items = db.prepare('SELECT name,qty,price FROM order_items WHERE order_id=?').all(o.id)
    .map(i => ({ name: i.name, qty: i.qty, price: Number(i.price) }));
  const payload = {
    eventId: genId('evt_'),
    orderId: o.id, externalOrderId: o.external_order_id || '',
    recipient: { name: o.patient_name, phone: maskPhone(o.contact_phone), bedNo: o.bed_no },
    location: { campusId: o.campus_id, departmentId: o.department_id },
    goods: items, amount: Number(o.total_amount),
    callbackPath: '/api/v1/delivery/callback/' + p.id
  };
  const body = JSON.stringify(payload);
  const url = p.base_url.replace(/\/+$/, '') + (p.dispatch_path || '/orders');
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch (e) { return fail(res, '服务方地址无效'); }
  const signer = (headers) => buildAuthHeaders({ appKey: p.app_key, secret: p.app_secret, method: 'POST', path: pathname, body });
  const r = await requestWithRetry({
    url, method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    timeoutMs: Number(p.timeout_ms), retryMax: Number(p.retry_max), signer, logger: deliveryLog
  });
  db.prepare(`INSERT INTO delivery_dispatch_logs
    (id,tenant_id,order_id,provider_id,action,request_url,request_body,response_body,http_status,external_code,success,attempts,duration_ms,error_code,error_message)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(genId('dl_'), o.tenant_id, o.id, p.id, 'dispatch',
    url, body, r.code === 0 ? JSON.stringify(r.data || {}) : '', r.httpStatus || 0, r.externalCode || 0,
    r.code === 0 ? 1 : 0, r.attempts || 0, r.durationMs || 0, r.code === 0 ? '' : String(r.code), r.message || '');
  if (r.code !== 0) {
    db.prepare("UPDATE orders SET dispatch_status='failed',dispatch_attempts=?,dispatch_error=? WHERE id=?")
      .run(r.attempts || 0, String(r.message || '').slice(0, 200), o.id);
    recordAudit(req, 'delivery_dispatch_failed', 'order', o.id, `外部配送下发失败：${r.message}（${r.attempts} 次尝试）`);
    deliveryLog({ level: 'error', orderId: o.id, provider: p.code, errorCode: r.code, attempts: r.attempts });
    return fail(res, '外部配送下发失败：' + r.message, 502);
  }
  const externalId = String(r.data?.externalOrderId || r.data?.orderId || '');
  db.prepare("UPDATE orders SET dispatch_status='success',dispatch_attempts=?,dispatch_error='',external_order_id=? WHERE id=?")
    .run(r.attempts || 0, externalId || o.external_order_id || '', o.id);
  recordAudit(req, 'delivery_dispatch_success', 'order', o.id, `外部配送下发成功，外部单号 ${externalId || '-'}`);
  ok(res, { id: o.id, dispatchStatus: 'success', externalOrderId: externalId, attempts: r.attempts });
});

// 外部系统回调：HMAC 签名 + 时间戳偏差 + nonce 防重放 + 事件幂等
const DELIVERY_STATUS_MAP = {
  accepted: 'assigned', assigned: 'assigned', picked: 'delivering', picking: 'delivering',
  delivering: 'delivering', delivered: 'delivered', rejected: 'prepared', cancelled: 'prepared'
};
app.post('/api/v1/delivery/callback/:providerId', (req, res) => {
  const p = db.prepare('SELECT * FROM delivery_providers WHERE id=?').get(req.params.providerId);
  if (!p || !p.enabled) return res.status(403).json({ code: ERROR_CODES.PROVIDER_DISABLED, message: ERROR_MESSAGES[ERROR_CODES.PROVIDER_DISABLED], timestamp: fmt(new Date()) });
  const raw = req.rawBody || JSON.stringify(req.body || {});
  const check = verifyCallback({ headers: req.headers, rawBody: raw, path: req.path, secret: p.app_secret, seenNonces: deliveryCallbackNonces });
  if (check.code !== 0) {
    deliveryLog({ level: 'warn', action: 'callback', provider: p.code, errorCode: check.code, message: check.message });
    return res.status(check.code === ERROR_CODES.SIGNATURE_FAILED ? 401 : 400)
      .json({ code: check.code, message: check.message, timestamp: fmt(new Date()) });
  }
  const b = req.body || {};
  const orderId = String(b.orderId || ''), eventId = String(b.eventId || '');
  if (!orderId || !eventId) return res.status(400).json({ code: ERROR_CODES.INVALID_PARAM, message: 'orderId 与 eventId 必填', timestamp: fmt(new Date()) });
  const o = db.prepare('SELECT * FROM orders WHERE id=? AND tenant_id=?').get(orderId, p.tenant_id);
  if (!o) return res.status(404).json({ code: ERROR_CODES.ORDER_NOT_FOUND, message: ERROR_MESSAGES[ERROR_CODES.ORDER_NOT_FOUND], timestamp: fmt(new Date()) });
  if (db.prepare('SELECT 1 FROM delivery_callback_events WHERE provider_id=? AND event_id=?').get(p.id, eventId)) {
    deliveryLog({ level: 'info', action: 'callback', provider: p.code, orderId, eventId, idempotent: true });
    return ok(res, { idempotent: true, orderId });
  }
  if (['completed', 'cancelled'].includes(o.status)) {
    return res.status(409).json({ code: ERROR_CODES.STATUS_CONFLICT, message: ERROR_MESSAGES[ERROR_CODES.STATUS_CONFLICT], timestamp: fmt(new Date()) });
  }
  const next = DELIVERY_STATUS_MAP[String(b.status || '').toLowerCase()];
  if (!next) return res.status(400).json({ code: ERROR_CODES.INVALID_PARAM, message: '未知配送状态：' + b.status, timestamp: fmt(new Date()) });
  const rider = b.rider || {};
  const loc = b.location || {};
  const tx = db.transaction(() => {
    db.prepare('INSERT INTO delivery_callback_events (tenant_id,provider_id,event_id) VALUES (?,?,?)').run(p.tenant_id, p.id, eventId);
    db.prepare(`UPDATE orders SET status=?,rider_source='third_party',external_order_id=?,external_rider_id=?,external_rider_name=?,delivered_at=CASE WHEN ?='delivered' THEN ? ELSE delivered_at END
      WHERE id=?`).run(next, String(b.externalOrderId || o.external_order_id || ''), String(rider.id || ''), String(rider.name || ''), next, fmt(new Date()), o.id);
    if (loc.latitude !== undefined || loc.longitude !== undefined || loc.name) {
      db.prepare(`INSERT INTO delivery_tracks
        (tenant_id,order_id,rider_id,latitude,longitude,location_name,note,source,provider_id,external_track_id)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(o.tenant_id, o.id, String(rider.id || ''), Number(loc.latitude) || 0,
        Number(loc.longitude) || 0, String(loc.name || ''), String(b.note || ''), 'third_party', p.id, String(b.trackId || eventId));
    }
  });
  tx();
  if (next === 'delivered') pushMessage('order_delivered', o);
  recordAudit({ tid: p.tenant_id, user: { name: p.name, role: 'external_provider' } }, 'delivery_callback', 'order', o.id,
    `外部配送状态回传 ${b.status} → ${next}，骑手 ${rider.name || '-'}，事件 ${eventId}`);
  deliveryLog({ level: 'info', action: 'callback', provider: p.code, orderId, eventId, status: next });
  ok(res, { id: o.id, status: next, riderSource: 'third_party' });
});

app.get('/api/v1/orders/:id/delivery-status', auth, tenant, requireRole(...STAFF_ROLES, R.USER), (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
  const { sql, args } = orderScopeSql(req);
  const visible = db.prepare(`SELECT 1 x FROM orders o WHERE o.id=? ${sql}`).get(o.id, ...args);
  if (!visible) return fail(res, '无权限查看该订单配送状态', 403);
  const logs = db.prepare("SELECT action,http_status,external_code,success,attempts,duration_ms,error_code,error_message,created_at FROM delivery_dispatch_logs WHERE order_id=? ORDER BY created_at DESC LIMIT 20").all(o.id).map(camel);
  const tracks = db.prepare("SELECT source,provider_id,latitude,longitude,location_name,note,created_at FROM delivery_tracks WHERE order_id=? ORDER BY created_at").all(o.id).map(camel);
  ok(res, {
    id: o.id, status: o.status, riderSource: o.rider_source || 'self_operated',
    providerId: o.delivery_provider_id || '', externalOrderId: o.external_order_id || '',
    externalRiderId: o.external_rider_id || '', externalRiderName: o.external_rider_name || '',
    dispatchStatus: o.dispatch_status || '', dispatchAttempts: Number(o.dispatch_attempts || 0),
    dispatchError: o.dispatch_error || '', logs, tracks
  });
});

// ================= 错误处理 =================
app.use((req, res) => fail(res, '接口不存在', 404));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ code: 500, message: '服务器内部错误', data: null });
});

// FR-PAY-002 / FR-INV-002：15 分钟未支付自动关单并释放预占库存
closeExpiredOrders();
setInterval(closeExpiredOrders, 60 * 1000).unref();

const PORT = process.env.PORT || 8090;
app.listen(PORT, () => console.log(`saas-mall API running on http://127.0.0.1:${PORT}`));
