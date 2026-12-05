const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { db, hashPassword, verifyPassword, fmt } = require('./db');

const app = express();
const SECRET = process.env.JWT_SECRET || 'saas-mall-dev-secret-change-in-prod';
app.use(cors());
// 保留原始报文，供微信支付回调验签使用
app.use(express.json({
  limit: '1mb',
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
  try { req.user = jwt.verify(h.slice(7), SECRET); next(); }
  catch (e) { return res.status(401).json({ code: 401, message: '登录已过期，请重新登录', data: null }); }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return fail(res, '无权限执行该操作', 403);
    next();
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

// 数据库 snake_case → 接口 camelCase
function camel(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return out;
}

function orderSeq(tenantId) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const like = `ORD${day}%`;
  const c = db.prepare('SELECT COUNT(*) c FROM orders WHERE id LIKE ?').get(like).c;
  return `ORD${day}${String(c + 1).padStart(3, '0')}`;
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

  const lat = Number(latitude), lng = Number(longitude);
  const hasGeo = Number.isFinite(lat) && Number.isFinite(lng);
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
  const perms = {
    dashboard: MANAGERS.includes(u.role),
    products: MANAGERS.includes(u.role),
    orders: STAFF_ROLES.includes(u.role) || u.role === R.USER,
    returns: MANAGERS.includes(u.role) || u.role === R.USER,
    whitelist: [R.PLATFORM, R.HOSPITAL].includes(u.role),
    config: MANAGERS.includes(u.role),
    tenants: u.role === R.PLATFORM,
    deliveries: STAFF_ROLES.includes(u.role)
  };
  ok(res, { ...u, scopes, perms });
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
  const campuses = db.prepare('SELECT id,name FROM campuses WHERE tenant_id=? ORDER BY sort').all(t.id)
    .map(c => ({ id: c.id, name: c.name, departments: db.prepare('SELECT id,name FROM departments WHERE campus_id=? ORDER BY sort').all(c.id) }));
  return {
    id: t.id, name: t.name, code: t.code, appid: t.appid, subMchid: t.sub_mchid,
    contactPhone: t.contact_phone, serviceHours: t.service_hours,
    baseFee: Number(t.base_fee), freeThreshold: Number(t.free_threshold),
    uiPreset: t.ui_preset, bannerTitle: t.banner_title, bannerSub: t.banner_sub,
    notice: { enabled: !!t.notice_enabled, title: t.notice_title, items: JSON.parse(t.notice_items || '[]') },
    autoPrint: !!t.auto_print,
    printCopies: Number(t.print_copies) || 1,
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
    listings: db.prepare('SELECT campus_id campusId, department_id departmentId FROM product_listings WHERE product_id=?').all(p.id)
  }));
}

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
  const listings = Array.isArray(b.listings) ? b.listings : [];
  const sc = scopeOf(req);
  if (sc && listings.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
  for (const l of listings) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, req.tid);
    if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
  }
  const id = genId('p_');
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO products (id,tenant_id,sku,name,category,spec,price,initial_stock,stock,sold_count,status)
      VALUES (?,?,?,?,?,?,?,?,?,0,'on_sale')`).run(id, req.tid, sku, name, String(b.category || ''), String(b.spec || ''), price, stock, stock);
    const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    listings.forEach(l => ins.run(req.tid, id, l.campusId, l.departmentId));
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
  const price = b.price === undefined ? Number(p.price) : Number(b.price);
  const stock = b.stock === undefined ? p.stock : parseInt(b.stock, 10);
  if (!Number.isFinite(price) || price < 0) return fail(res, '单价必须是非负数字');
  if (!Number.isInteger(stock) || stock < 0) return fail(res, '库存必须是非负整数');
  const status = b.status && ['on_sale', 'off_shelf'].includes(b.status) ? b.status : p.status;
  db.prepare('UPDATE products SET name=?,category=?,spec=?,price=?,stock=?,status=? WHERE id=?')
    .run(b.name ? String(b.name).trim() : p.name, b.category !== undefined ? String(b.category) : p.category,
      b.spec !== undefined ? String(b.spec) : p.spec, price, stock, status, p.id);
  ok(res, { id: p.id });
});

app.post('/api/v1/products/:id/restock', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const qty = parseInt(req.body?.qty, 10);
  if (!Number.isInteger(qty) || qty <= 0) return fail(res, '补货数量必须为正整数');
  const note = String(req.body?.note || '').trim() || '常规入库';
  const after = p.stock + qty;
  const tx = db.transaction(() => {
    db.prepare('UPDATE products SET stock=? WHERE id=?').run(after, p.id);
    db.prepare('INSERT INTO stock_logs (id,tenant_id,product_id,sku,product_name,delta,after_stock,operator,note,time) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(genId('sl_'), p.tenant_id, p.id, p.sku, p.name, qty, after, req.user.name || '系统', note, fmt(new Date()));
  });
  tx();
  ok(res, { id: p.id, stock: after });
});

app.get('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  ok(res, db.prepare('SELECT campus_id campusId, department_id departmentId FROM product_listings WHERE product_id=?').all(p.id));
});

app.put('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
  const pairs = Array.isArray(req.body?.listings) ? req.body.listings : [];
  for (const l of pairs) {
    const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, p.tenant_id);
    if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
  }
  const sc = scopeOf(req);
  if (sc && pairs.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM product_listings WHERE product_id=?').run(p.id);
    const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    pairs.forEach(l => ins.run(p.tenant_id, p.id, l.campusId, l.departmentId));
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
    riderName: o.rider_id ? (db.prepare('SELECT name FROM staff WHERE id=?').get(o.rider_id)?.name || '') : '',
    location: locationName(o.tenant_id, o.campus_id, o.department_id)
  };
}

function locationName(tenantId, campusId, deptId) {
  const c = db.prepare('SELECT name FROM campuses WHERE id=?').get(campusId);
  const d = db.prepare('SELECT name FROM departments WHERE id=?').get(deptId);
  if (!c) return '';
  return d ? `${c.name} · ${d.name}` : c.name;
}

app.get('/api/v1/orders', auth, tenant, (req, res) => {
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

app.get('/api/v1/orders/:id', auth, tenant, (req, res) => {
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
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return fail(res, '购物车为空');
  for (const it of items) {
    if (!Number.isInteger(it.qty) || it.qty <= 0) return fail(res, '商品数量必须是正整数');
  }
  const patientName = String(b.patientName || '').trim();
  const phone = String(b.contactPhone || '').trim();
  const bedNo = String(b.bedNo || '').trim();
  if (!patientName || !phone || !bedNo) return fail(res, '请填写姓名、联系电话与床号');
  if (!/^1\d{10}$/.test(phone)) return fail(res, '联系电话格式不正确');
  const mode = b.deliveryMode === 'pickup' ? 'pickup' : 'delivery';
  const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(b.departmentId, tid);
  if (!dept) return fail(res, '配送病区无效');
  const campusId = dept.campus_id;

  const ids = [...new Set(items.map(i => i.productId))];
  const ph = ids.map(() => '?').join(',');
  const prods = db.prepare(`SELECT * FROM products WHERE tenant_id=? AND status='on_sale' AND id IN (${ph})`).all(tid, ...ids);
  if (prods.length !== ids.length) return fail(res, '部分商品不存在或已下架');
  const merged = new Map();
  for (const it of items) {
    const p = prods.find(x => x.id === it.productId);
    if (!p) return fail(res, '部分商品不存在或已下架');
    // 校验该商品是否上架到目标病区
    if (!db.prepare('SELECT 1 FROM product_listings WHERE product_id=? AND campus_id=? AND department_id=?').get(p.id, campusId, dept.id)) {
      return fail(res, `【${p.name}】未上架到该病区`);
    }
    merged.set(p.id, (merged.get(p.id) || 0) + it.qty);
  }
  for (const [pid, qty] of merged) {
    const p = prods.find(x => x.id === pid);
    if (p.stock < qty) return fail(res, `【${p.name}】库存不足，仅剩 ${p.stock} 件`);
  }
  let goodsAmount = 0;
  const rows = [];
  for (const [pid, qty] of merged) {
    const p = prods.find(x => x.id === pid);
    goodsAmount += Number(p.price) * qty;
    rows.push({ pid, name: p.name, qty, price: Number(p.price) });
  }
  goodsAmount = Math.round(goodsAmount * 100) / 100;
  const deliveryFee = calcDeliveryFee(t, goodsAmount, mode);
  const totalAmount = Math.round((goodsAmount + deliveryFee) * 100) / 100;
  const id = orderSeq(tid);

  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO orders (id,tenant_id,campus_id,department_id,bed_no,patient_name,contact_phone,delivery_mode,status,rider_id,pay_channel,transaction_id,received_account_hint,openid,pay_status,prepay_id,pay_time,goods_amount,delivery_fee,total_amount,created_at)
      VALUES (?,?,?,?,?,?,?,?,'pending_payment','','','','',?, 'unpaid','','',?,?,?,?)`)
      .run(id, tid, campusId, dept.id, bedNo, patientName, phone, mode, req.user.openid || '',
        goodsAmount, deliveryFee, totalAmount, fmt(new Date()));
    const ins = db.prepare('INSERT INTO order_items (order_id,product_id,name,qty,price) VALUES (?,?,?,?,?)');
    const dec = db.prepare('UPDATE products SET stock=stock-?, sold_count=sold_count+? WHERE id=?');
    rows.forEach(r => { ins.run(id, r.pid, r.name, r.qty, r.price); dec.run(r.qty, r.qty, r.pid); });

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
        .run(req.user.openid, tid, req.user.name || '', patientName, phone, bedNo, dept.id, campusId, fmt(new Date()));
    }
  });
  tx();
  ok(res, { id, goodsAmount, deliveryFee, totalAmount });
});

// ================= 支付 =================
function canPayOrder(req, o) {
  if (req.user.role === R.USER) {
    const own = req.user.openid ? o.openid === req.user.openid : o.contact_phone === req.user.phone;
    return own && o.tenant_id === req.user.tenantId;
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

  const t = getTenantOrFail(o.tenant_id);
  const totalFen = Math.round(Number(o.total_amount) * 100);
  if (totalFen <= 0) return fail(res, '订单金额无效');

  if (!WXPAY_ENABLED) {
    return ok(res, {
      mode: 'demo', orderId: o.id, amountFen: totalFen,
      message: '未配置微信支付商户凭据，当前为演示模式'
    });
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
  db.prepare("UPDATE orders SET pay_status='paid', pay_time=?, status='pending_print', transaction_id=?, pay_channel=? WHERE id=?")
    .run(fmt(new Date()), 'DEMO' + Date.now(), '微信支付（演示模式）', o.id);
  ok(res, { id: o.id, payStatus: 'paid', status: 'pending_print' });
});

// 取消未支付订单并回补库存
app.post('/api/v1/orders/:id/cancel', auth, tenant, (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o) return fail(res, '订单不存在', 404);
  if (!canPayOrder(req, o)) return fail(res, '无权限操作该订单', 403);
  if (o.pay_status === 'paid') return fail(res, '已支付订单不可取消，请申请退货');
  if (o.status !== 'pending_payment') return fail(res, '当前订单状态不可取消');
  const tx = db.transaction(() => {
    db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(o.id);
    const items = db.prepare('SELECT product_id, qty FROM order_items WHERE order_id=?').all(o.id);
    const back = db.prepare('UPDATE products SET stock=stock+?, sold_count=MAX(0,sold_count-?) WHERE id=?');
    items.forEach(it => back.run(it.qty, it.qty, it.product_id));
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
    if (o && o.pay_status !== 'paid') {
      db.prepare("UPDATE orders SET pay_status='paid', pay_time=?, status='pending_print', transaction_id=?, pay_channel=? WHERE id=?")
        .run(fmt(new Date()), payload.transaction_id || '', '微信支付', o.id);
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
  // 配送员只能推进自己负责的订单
  if (req.user.role === R.RIDER && o.rider_id !== req.user.id) return fail(res, '不是你的配送任务', 403);
  if (next === 'delivering' && !o.rider_id) return fail(res, '尚未指派配送员');
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(next, o.id);
  ok(res, { id: o.id, status: next });
});

app.post('/api/v1/orders/:id/print-and-advance', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
  if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，无法履约');
  if (o.status !== 'pending_print') return fail(res, '仅「待打印」订单可执行打印配货');
  db.prepare("UPDATE orders SET status='printed' WHERE id=?").run(o.id);
  ok(res, { id: o.id, status: 'printed' });
});

app.post('/api/v1/orders/:id/assign', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
  if (o.pay_status !== 'paid') return fail(res, '订单尚未支付，无法履约');
  if (o.status !== 'prepared') return fail(res, '仅「配货完成·待指派」订单可指派配送员');
  if (o.delivery_mode === 'pickup') return fail(res, '自取订单无需指派配送员');
  const riderId = String(req.body?.riderId || '');
  const rider = db.prepare("SELECT * FROM staff WHERE id=? AND tenant_id=? AND role='rider' AND status='active'").get(riderId, o.tenant_id);
  if (!rider) return fail(res, '配送员不存在或已停用');
  const sc = scopeOf(req);
  if (sc && !sc.departmentIds.includes(o.department_id)) return fail(res, '无权限操作该订单', 403);
  db.prepare("UPDATE orders SET rider_id=?, status='assigned' WHERE id=?").run(rider.id, o.id);
  ok(res, { id: o.id, riderId: rider.id, riderName: rider.name, status: 'assigned' });
});

app.get('/api/v1/orders/:id/print', auth, tenant, requireRole(...STAFF_ROLES), (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o || (req.tid !== 'ALL' && o.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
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

app.get('/api/v1/returns', auth, tenant, (req, res) => {
  const { sql, args } = returnScopeSql(req);
  ok(res, db.prepare(`SELECT r.* FROM returns r WHERE 1=1 ${sql} ORDER BY r.created_at DESC LIMIT 200`).all(...args).map(returnPayload));
});

app.post('/api/v1/returns', auth, tenant, (req, res) => {
  const b = req.body || {};
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(b.orderId);
  if (!o) return fail(res, '订单不存在', 404);
  if (req.user.role === R.USER) {
    const own = req.user.openid ? o.openid === req.user.openid : o.contact_phone === req.user.phone;
    if (!own || o.tenant_id !== req.user.tenantId) return fail(res, '无权限申请该订单退货', 403);
  }
  if (req.tid !== 'ALL' && o.tenant_id !== req.tid) return fail(res, '订单不存在', 404);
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
  const outRefundNo = 'RF' + Date.now();
  const tx = db.transaction(() => {
    db.prepare("UPDATE returns SET status='refund_processing', out_refund_no=?, fail_reason='' WHERE id=?").run(outRefundNo, r.id);
    // 原路退款同时回补库存
    if (r.product_id) {
      db.prepare('UPDATE products SET stock=stock+?, sold_count=MAX(0,sold_count-?) WHERE id=?').run(r.qty, r.qty, r.product_id);
    }
  });
  tx();
  ok(res, { id: r.id, status: 'refund_processing', outRefundNo });
});

app.post('/api/v1/returns/:id/reject', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
  if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
  if (r.status !== 'pending') return fail(res, '该退货单已处理');
  const sc = scopeOf(req);
  if (sc && !sc.departmentIds.includes(r.department_id)) return fail(res, '无权限操作该退货单', 403);
  db.prepare("UPDATE returns SET status='rejected' WHERE id=?").run(r.id);
  ok(res, { id: r.id, status: 'rejected' });
});

// 模拟支付渠道异步回调（演示用；生产由支付网关回调触发）
app.post('/api/v1/returns/:id/callback-success', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
  if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
  if (r.status !== 'refund_processing') return fail(res, '当前状态不可接收渠道回调');
  db.prepare("UPDATE returns SET status='refund_succeeded', channel_refund_id=?, refunded_at=? WHERE id=?")
    .run('503' + Date.now(), fmt(new Date()), r.id);
  ok(res, { id: r.id, status: 'refund_succeeded' });
});

app.post('/api/v1/returns/:id/retry', auth, tenant, requireRole(...MANAGERS), (req, res) => {
  const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
  if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '退货单不存在', 404);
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
  const gross = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s FROM orders o WHERE 1=1 ${s.osql}`).get(...s.oargs).s;
  const refunded = db.prepare(`SELECT COALESCE(SUM(r.refund_amount),0) s FROM returns r WHERE r.status='refund_succeeded' ${s.rsql}`).get(...s.rargs).s;
  const orders = db.prepare(`SELECT COUNT(*) c FROM orders o WHERE 1=1 ${s.osql}`).get(...s.oargs).c;
  const pending = db.prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status!='completed' ${s.osql}`).get(...s.oargs).c;
  const products = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' ${s.psql}`).get(...s.pargs).c;
  const lowStock = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' AND p.stock<=15 ${s.psql}`).get(...s.pargs).c;
  const pendingReturns = db.prepare(`SELECT COUNT(*) c FROM returns r WHERE r.status IN ('pending','refund_failed') ${s.rsql}`).get(...s.rargs).c;
  const today = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s, COUNT(*) c FROM orders o WHERE date(o.created_at)=date('now','localtime') ${s.osql}`).get(...s.oargs);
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
  const base = `FROM orders o WHERE 1=1 ${s.osql}`;
  const today = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND date(o.created_at)=date('now','localtime')`).get(...s.oargs).s;
  const month = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y-%m',o.created_at)=strftime('%Y-%m','now','localtime')`).get(...s.oargs).s;
  const year = db.prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y',o.created_at)=strftime('%Y','now','localtime')`).get(...s.oargs).s;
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
    addedTotal: db.prepare('SELECT COALESCE(SUM(delta),0) s FROM stock_logs WHERE product_id=?').get(p.id).s
  }));
  const ids = products.map(p => p.id);
  const logs = ids.length
    ? db.prepare(`SELECT * FROM stock_logs WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY time DESC LIMIT 100`).all(...ids).map(camel)
    : [];
  ok(res, { products, logs });
});

// ================= 小程序端 =================
app.get('/api/v1/mp/products', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
  if (!t) return fail(res, '未知租户', 404);
  const deptId = req.query.departmentId;
  if (!deptId) return fail(res, '请选择病区');
  const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(deptId, t.id);
  if (!d) return fail(res, '病区无效', 404);
  const list = db.prepare(`SELECT p.* FROM products p
    JOIN product_listings l ON l.product_id=p.id
    WHERE p.tenant_id=? AND p.status='on_sale' AND l.campus_id=? AND l.department_id=?
    ORDER BY p.category, p.name`).all(t.id, d.campus_id, d.id)
    .map(p => ({ id: p.id, sku: p.sku, name: p.name, category: p.category, spec: p.spec, price: Number(p.price), stock: p.stock }));
  ok(res, { tenantId: t.id, campusId: d.campus_id, departmentId: d.id, products: list });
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

// ================= 错误处理 =================
app.use((req, res) => fail(res, '接口不存在', 404));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ code: 500, message: '服务器内部错误', data: null });
});

const PORT = process.env.PORT || 8090;
app.listen(PORT, () => console.log(`saas-mall API running on http://127.0.0.1:${PORT}`));
