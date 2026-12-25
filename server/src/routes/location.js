'use strict';
/**
 * 定位与院区匹配领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
const crypto = require('crypto');
const { DEMO_MODE, SMS, SMS_ENABLED, ALLOW_BOOTSTRAP_AUTH } = require('../config');

module.exports = function locationRoutes(app, ctx) {
  // 初始引导阶段仅白名单账号可用演练验证码，普通手机号不开放。
  const isWhitelistedPhone = phone =>
    !!(
      db.prepare('SELECT 1 FROM staff WHERE phone=?').get(String(phone)) ||
      db.prepare('SELECT 1 FROM platform_accounts WHERE phone=?').get(String(phone))
    );

  const {
    db,
    hashPassword,
    verifyPassword,
    fmt,
    R,
    STAFF_ROLES,
    ok,
    fail,
    sign,
    auth,
    CONFIG_MODULES,
    hasPerm,
    requireRole,
    nearestCampus
  } = ctx;

  // ================= 定位与院区匹配 =================

  // 公开接口：登录前即可按定位匹配最近院区
  app.get('/api/v1/mp/nearest-campus', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    const lat = Number(req.query.lat),
      lng = Number(req.query.lng);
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
        const url =
          'https://api.weixin.qq.com/sns/jscode2session?appid=' +
          encodeURIComponent(process.env.WECHAT_APPID) +
          '&secret=' +
          encodeURIComponent(process.env.WECHAT_SECRET) +
          '&js_code=' +
          encodeURIComponent(code) +
          '&grant_type=authorization_code';
        const r = await fetch(url);
        const j = await r.json();
        if (!j || j.errcode || !j.openid) return fail(res, '微信登录失败：' + (j && j.errmsg ? j.errmsg : '无法换取 openid'), 401);
        openid = j.openid;
        demo = false;
      } catch (e) {
        return fail(res, '微信接口调用失败', 500);
      }
    } else if (DEMO_MODE) {
      // 演示模式：未配置 AppID/Secret 时使用固定 openid，便于本地联调
      openid = 'wx_demo_patient';
    } else {
      // 生产环境不允许所有患者共用同一个 openid（会互相看到订单与地址）
      return fail(res, '微信登录未配置（WECHAT_APPID / WECHAT_SECRET）', 503);
    }

    const rawLat = latitude !== undefined && latitude !== null && String(latitude).trim() !== '';
    const rawLng = longitude !== undefined && longitude !== null && String(longitude).trim() !== '';
    const lat = rawLat ? Number(latitude) : NaN,
      lng = rawLng ? Number(longitude) : NaN;
    const hasGeo = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
    const matched = hasGeo ? nearestCampus(t.id, lat, lng) : null;
    const nick = String(nickname || '').trim() || '微信用户';

    db.prepare(
      `INSERT INTO patients (openid,tenant_id,nickname,avatar,latitude,longitude,campus_id,last_login_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(openid) DO UPDATE SET tenant_id=excluded.tenant_id, nickname=excluded.nickname, avatar=excluded.avatar,
      latitude=excluded.latitude, longitude=excluded.longitude, campus_id=excluded.campus_id, last_login_at=excluded.last_login_at`
    ).run(openid, t.id, nick, String(avatar || ''), hasGeo ? lat : 0, hasGeo ? lng : 0, matched ? matched.id : '', fmt(new Date()));

    const token = sign({ type: 'patient', id: 'pt_' + openid, role: R.USER, name: nick, phone: '', openid, tenantId: t.id });
    ok(res, {
      token,
      demo,
      user: { id: 'pt_' + openid, name: nick, phone: '', role: R.USER, tenantId: t.id, openid, avatar: String(avatar || ''), scopes: [] },
      matchedCampus: matched
    });
  });

  app.post('/api/v1/auth/sms/send', async (req, res) => {
    const { phone } = req.body || {};
    if (!phone || !/^1\d{10}$/.test(String(phone))) return fail(res, '手机号格式不正确');
    const TTL = 5 * 60 * 1000;
    // 同一手机号 60 秒内只能发送一次（由上次过期时间反推发送时间）
    const prev = db.prepare('SELECT expires_at FROM sms_codes WHERE phone=?').get(String(phone));
    if (!DEMO_MODE && prev && Number(prev.expires_at) - TTL > Date.now() - 60 * 1000) {
      return fail(res, '验证码发送过于频繁，请 60 秒后重试', 429);
    }
    if (!DEMO_MODE && !SMS_ENABLED && !ALLOW_BOOTSTRAP_AUTH) {
      // 生产环境必须经真实短信网关下发；网关接入前拒绝服务，绝不在响应中回传验证码。
      return fail(res, '短信通道未接入，请使用微信手机号一键登录或账号密码登录', 503);
    }
    if (!DEMO_MODE && ALLOW_BOOTSTRAP_AUTH && !isWhitelistedPhone(phone)) {
      return fail(res, '短信通道未接入，演练验证码仅面向白名单账号', 503);
    }

    // 演示/初始引导阶段使用固定演练码；接入网关后由密码学安全随机数生成，且响应中绝不回传。
    const code = DEMO_MODE || ALLOW_BOOTSTRAP_AUTH ? '654321' : String(crypto.randomInt(100000, 1000000));
    if (!DEMO_MODE && !ALLOW_BOOTSTRAP_AUTH) {
      try {
        const r = await fetch(SMS.GATEWAY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + SMS.GATEWAY_TOKEN
          },
          body: JSON.stringify({
            phone: String(phone),
            code,
            signName: SMS.SIGN_NAME,
            templateId: SMS.TEMPLATE_ID,
            expiresIn: 300
          })
        });
        if (!r.ok) return fail(res, '短信发送失败，请稍后重试', 502);
      } catch (e) {
        return fail(res, '短信网关不可用，请稍后重试', 502);
      }
    }
    db.prepare(
      'INSERT INTO sms_codes (phone,code,expires_at) VALUES (?,?,?) ON CONFLICT(phone) DO UPDATE SET code=excluded.code, expires_at=excluded.expires_at'
    ).run(String(phone), code, Date.now() + TTL);
    const payload = { sent: true, expiresIn: 300 };
    // 仅演示/初始引导阶段回显演练码；接入网关后绝不回传验证码本身。
    if (DEMO_MODE || ALLOW_BOOTSTRAP_AUTH) payload.demoCode = code;
    ok(res, payload);
  });

  app.post('/api/v1/auth/password', auth, requireRole(...STAFF_ROLES, R.DOCTOR), (req, res) => {
    const { oldPassword, newPassword, smsCode } = req.body || {};
    // 演示环境或已接入短信网关时必须提供验证码；生产未接网关时凭原密码修改即可。
    const needSms = DEMO_MODE || SMS_ENABLED;
    if (!oldPassword || !newPassword || (needSms && !smsCode))
      return fail(res, needSms ? '请完整填写原密码、新密码与验证码' : '请填写原密码与新密码');
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,32}$/.test(String(newPassword)))
      return fail(res, '新密码需为 8–32 位且同时包含字母与数字（FR-SEC-002）');
    const table = req.user.type === 'platform' ? 'platform_accounts' : 'staff';
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.user.id);
    if (!row) return fail(res, '账号不存在', 404);
    if (!verifyPassword(oldPassword, row.password)) return fail(res, '原密码不正确');
    if (needSms) {
      const sms = db.prepare('SELECT * FROM sms_codes WHERE phone=?').get(req.user.phone);
      if (!sms) return fail(res, '短信验证码不正确');
      if (sms.expires_at < Date.now()) return fail(res, '短信验证码已过期');
      if (sms.code !== String(smsCode).trim()) {
        if (!DEMO_MODE) db.prepare('DELETE FROM sms_codes WHERE phone=?').run(req.user.phone);
        return fail(res, '短信验证码不正确');
      }
    }
    db.prepare(`UPDATE ${table} SET password=? WHERE id=?`).run(hashPassword(newPassword), req.user.id);
    db.prepare('DELETE FROM sms_codes WHERE phone=?').run(req.user.phone);
    ok(res, { changed: true });
  });

  app.get('/api/v1/auth/me', auth, (req, res) => {
    const u = req.user;
    let scopes = [];
    if (u.type === 'staff')
      scopes = db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(u.id);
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
};
