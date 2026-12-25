'use strict';
/**
 * 认证与登录领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
const { DEMO_MODE, PRODUCTION, ALLOW_BOOTSTRAP_AUTH } = require('../config');

module.exports = function authRoutes(app, ctx) {
  const { db, fmt, hashPassword, verifyPassword, R, ok, fail, sign, auth, bindPatientToDoctorFirstWins } = ctx;

  // 生产环境禁止使用仓库种子里的初始密码 123456 登录。
  function isDefaultPassword(row) {
    return !!row && verifyPassword('123456', row.password);
  }
  function isStrongPassword(p) {
    return /^(?=.*[A-Za-z])(?=.*\d).{8,32}$/.test(String(p || ''));
  }

  function isAccountLocked(phone) {
    try {
      const cnt = db
        .prepare(
          `SELECT COUNT(*) c FROM login_logs
           WHERE phone=? AND success=0 AND created_at >= datetime('now','+8 hours','-15 minutes')`
        )
        .get(String(phone || '')).c;
      return cnt >= 5;
    } catch {
      return false;
    }
  }

  function recordLogin(req, { tenantId = '', accountId = '', phone = '', role = '', success = 1, message = '' }) {
    try {
      db.prepare(
        'INSERT INTO login_logs (tenant_id,account_id,phone,role,ip,user_agent,success,message,created_at) VALUES (?,?,?,?,?,?,?,?,?)'
      ).run(
        tenantId,
        accountId,
        String(phone || ''),
        role,
        req.ip || req.headers['x-forwarded-for'] || '',
        String(req.headers['user-agent'] || '').slice(0, 200),
        success ? 1 : 0,
        message,
        fmt(new Date())
      );
    } catch {}
  }

  function verifySmsCode(phone, smsCode) {
    if (!smsCode) return { ok: false, message: '请输入短信验证码' };
    const row = db.prepare('SELECT * FROM sms_codes WHERE phone=?').get(String(phone));
    if (!row) return { ok: false, message: '短信验证码不正确' };
    if (Number(row.expires_at) < Date.now()) return { ok: false, message: '短信验证码已过期，请重新获取' };
    if (row.code !== String(smsCode).trim()) {
      // 生产环境：输错一次即作废，防止 6 位验证码被暴力枚举
      if (!DEMO_MODE) db.prepare('DELETE FROM sms_codes WHERE phone=?').run(String(phone));
      return { ok: false, message: '短信验证码不正确' };
    }
    // 生产环境：验证码一次性使用
    if (!DEMO_MODE) db.prepare('DELETE FROM sms_codes WHERE phone=?').run(String(phone));
    return { ok: true };
  }

  async function resolveWechatPhone(wxPhoneCode) {
    if (!wxPhoneCode || !process.env.WECHAT_APPID || !process.env.WECHAT_SECRET) return null;
    try {
      const tkRes = await fetch(
        'https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=' +
          encodeURIComponent(process.env.WECHAT_APPID) +
          '&secret=' +
          encodeURIComponent(process.env.WECHAT_SECRET)
      );
      const tk = await tkRes.json();
      if (!tk || !tk.access_token) return null;
      const phRes = await fetch(
        'https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=' + encodeURIComponent(tk.access_token),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: wxPhoneCode })
        }
      );
      const ph = await phRes.json();
      const num = ph && ph.phone_info && (ph.phone_info.purePhoneNumber || ph.phone_info.phoneNumber);
      return num ? String(num).replace(/^\+?86/, '') : null;
    } catch {
      return null;
    }
  }

  // ================= 认证 =================
  app.post('/api/v1/auth/login', (req, res) => {
    const { phone, password } = req.body || {};
    if (!phone || !password) return fail(res, '请输入手机号与密码');
    if (isAccountLocked(String(phone).trim())) return fail(res, '连续登录失败已达 5 次，账号已临时锁定 15 分钟（FR-SEC-002）', 429);
    const pa = db.prepare('SELECT * FROM platform_accounts WHERE phone=?').get(String(phone).trim());
    if (pa) {
      if (!verifyPassword(password, pa.password)) {
        recordLogin(req, { accountId: pa.id, phone: pa.phone, role: R.PLATFORM, success: 0, message: '密码错误' });
        return fail(res, '账号或密码错误', 401);
      }
      if (PRODUCTION && !ALLOW_BOOTSTRAP_AUTH && isDefaultPassword(pa))
        return fail(res, '当前仍在使用初始密码，请先通过 /auth/password/bootstrap 修改为强密码后再登录', 403);
      const token = sign({
        type: 'platform',
        id: pa.id,
        role: R.PLATFORM,
        name: pa.name,
        phone: pa.phone,
        openid: 'ph_' + pa.phone,
        tenantId: '',
        isStaff: true
      });
      recordLogin(req, { accountId: pa.id, phone: pa.phone, role: R.PLATFORM, success: 1, message: '登录成功' });
      return ok(res, {
        token,
        user: {
          id: pa.id,
          name: pa.name,
          phone: pa.phone,
          role: R.PLATFORM,
          staffRole: R.PLATFORM,
          isStaff: true,
          openid: 'ph_' + pa.phone,
          tenantId: '',
          scopes: []
        }
      });
    }
    const s = db.prepare('SELECT * FROM staff WHERE phone=?').get(String(phone).trim());
    if (!s) return fail(res, '该手机号不在白名单，无法登录', 401);
    if (s.status !== 'active') return fail(res, '该账号已停用，请联系医院管理员', 401);
    if (!verifyPassword(password, s.password)) {
      recordLogin(req, { tenantId: s.tenant_id, accountId: s.id, phone: s.phone, role: s.role, success: 0, message: '密码错误' });
      return fail(res, '账号或密码错误', 401);
    }
    if (PRODUCTION && !ALLOW_BOOTSTRAP_AUTH && isDefaultPassword(s))
      return fail(res, '当前仍在使用初始密码，请先通过 /auth/password/bootstrap 修改为强密码后再登录', 403);
    const scopes = db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(s.id);
    const token = sign({
      type: 'staff',
      id: s.id,
      role: s.role,
      name: s.name,
      phone: s.phone,
      openid: 'ph_' + s.phone,
      tenantId: s.tenant_id,
      isStaff: true
    });
    recordLogin(req, { tenantId: s.tenant_id, accountId: s.id, phone: s.phone, role: s.role, success: 1, message: '登录成功' });
    ok(res, {
      token,
      user: {
        id: s.id,
        name: s.name,
        phone: s.phone,
        role: s.role,
        staffRole: s.role,
        isStaff: true,
        openid: 'ph_' + s.phone,
        tenantId: s.tenant_id,
        scopes
      }
    });
  });

  // 微信小程序统一手机号认证：手机号作为唯一系统关联认证，自动识别普通用户与医院工作人员
  app.post('/api/v1/auth/phone-login', async (req, res) => {
    const body = req.body || {};
    const { smsCode, password, name, wxPhoneCode, appid } = body;
    let phone = String(body.phone || '').trim();
    let verifiedByWechat = false;

    if (wxPhoneCode) {
      const wxNum = await resolveWechatPhone(wxPhoneCode);
      if (wxNum) {
        phone = wxNum;
        verifiedByWechat = true;
      }
    }
    if (!phone || !/^1\d{10}$/.test(phone)) return fail(res, '请输入正确的 11 位手机号');

    const t = appid
      ? db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(appid)
      : db.prepare('SELECT * FROM tenants WHERE status=1 ORDER BY created_at LIMIT 1').get();
    if (!t) return fail(res, '未知租户', 404);

    if (isAccountLocked(phone)) {
      return fail(res, '连续登录失败已达 5 次，账号已临时锁定 15 分钟（FR-SEC-002）', 429);
    }

    const openid = 'ph_' + phone;

    // 1. 先按手机号匹配系统总管理员
    const pa = db.prepare('SELECT * FROM platform_accounts WHERE phone=?').get(phone);
    if (pa) {
      if (!verifiedByWechat) {
        if (smsCode) {
          const chk = verifySmsCode(phone, smsCode);
          if (!chk.ok) {
            recordLogin(req, { accountId: pa.id, phone, role: R.PLATFORM, success: 0, message: chk.message });
            return fail(res, chk.message, 401);
          }
        } else if (password) {
          if (!verifyPassword(password, pa.password)) {
            recordLogin(req, { accountId: pa.id, phone, role: R.PLATFORM, success: 0, message: '密码错误' });
            return fail(res, '账号或密码错误', 401);
          }
          if (PRODUCTION && !ALLOW_BOOTSTRAP_AUTH && isDefaultPassword(pa))
            return fail(res, '当前仍在使用初始密码，请先完成初始密码修改', 403);
        } else {
          return fail(res, '工作人员手机号请通过短信验证码或登录密码完成认证', 401);
        }
      }
      const token = sign({ type: 'platform', id: pa.id, role: R.PLATFORM, name: pa.name, phone, openid, tenantId: '', isStaff: true });
      recordLogin(req, { accountId: pa.id, phone, role: R.PLATFORM, success: 1, message: '小程序手机号认证登录' });
      return ok(res, {
        token,
        user: { id: pa.id, name: pa.name, phone, role: R.PLATFORM, staffRole: R.PLATFORM, isStaff: true, tenantId: '', openid, scopes: [] }
      });
    }

    // 2. 再按手机号匹配医院工作人员（仅在登录其所属医院小程序时启用工作台，跨院小程序自动降级为普通用户商城）
    const s = db.prepare('SELECT * FROM staff WHERE phone=?').get(phone);
    const crossTenantStaff = !!(s && appid && s.tenant_id && s.tenant_id !== t.id);
    const crossHomeTenantName = crossTenantStaff
      ? db.prepare('SELECT name FROM tenants WHERE id=?').get(s.tenant_id)?.name || '所属医院'
      : '';
    if (s && !crossTenantStaff) {
      if (s.status !== 'active') return fail(res, '该工作人员账号已停用，请联系医院管理员', 401);
      if (!verifiedByWechat) {
        if (smsCode) {
          const chk = verifySmsCode(phone, smsCode);
          if (!chk.ok) {
            recordLogin(req, { tenantId: s.tenant_id, accountId: s.id, phone, role: s.role, success: 0, message: chk.message });
            return fail(res, chk.message, 401);
          }
        } else if (password) {
          if (!verifyPassword(password, s.password)) {
            recordLogin(req, { tenantId: s.tenant_id, accountId: s.id, phone, role: s.role, success: 0, message: '密码错误' });
            return fail(res, '账号或密码错误', 401);
          }
          if (PRODUCTION && !ALLOW_BOOTSTRAP_AUTH && isDefaultPassword(s))
            return fail(res, '当前仍在使用初始密码，请先完成初始密码修改', 403);
        } else {
          return fail(res, '工作人员手机号请通过短信验证码或登录密码完成认证', 401);
        }
      }
      const scopes = db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(s.id);
      const token = sign({ type: 'staff', id: s.id, role: s.role, name: s.name, phone, openid, tenantId: s.tenant_id, isStaff: true });
      recordLogin(req, { tenantId: s.tenant_id, accountId: s.id, phone, role: s.role, success: 1, message: '小程序手机号认证登录' });
      return ok(res, {
        token,
        user: { id: s.id, name: s.name, phone, role: s.role, staffRole: s.role, isStaff: true, tenantId: s.tenant_id, openid, scopes }
      });
    }

    // 3. 普通用户（患者/家属）：手机号唯一关联认证
    if (!verifiedByWechat) {
      if (smsCode) {
        const chk = verifySmsCode(phone, smsCode);
        if (!chk.ok) return fail(res, chk.message, 401);
      } else if (process.env.DEMO_PATIENT_LOGIN !== 'true') {
        return fail(res, '请输入短信验证码或使用微信手机号一键登录', 401);
      }
    }
    const existing = db.prepare('SELECT * FROM patients WHERE openid=?').get(openid);
    const displayName = String(name || '').trim() || (existing && (existing.patient_name || existing.nickname)) || '用户' + phone.slice(-4);
    db.prepare(
      `INSERT INTO patients (openid,tenant_id,nickname,patient_name,phone,last_login_at)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(openid) DO UPDATE SET tenant_id=excluded.tenant_id, phone=excluded.phone,
         nickname=COALESCE(NULLIF(excluded.nickname,''), patients.nickname),
         patient_name=COALESCE(NULLIF(excluded.patient_name,''), patients.patient_name),
         last_login_at=excluded.last_login_at`
    ).run(openid, t.id, displayName, String(name || '').trim() || (existing && existing.patient_name) || '', phone, fmt(new Date()));
    const referralCode = String(req.body?.referralCode || '').trim();
    if (referralCode) {
      bindPatientToDoctorFirstWins({ openid, phone, tenantId: t.id, referralCode });
    }

    const token = sign({
      type: 'patient',
      id: 'pt_' + phone,
      role: R.USER,
      name: displayName,
      phone,
      openid,
      tenantId: t.id,
      isStaff: false
    });
    recordLogin(req, { tenantId: t.id, accountId: 'pt_' + phone, phone, role: R.USER, success: 1, message: '小程序手机号认证登录' });
    ok(res, {
      token,
      user: {
        id: 'pt_' + phone,
        name: displayName,
        phone,
        role: R.USER,
        staffRole: '',
        isStaff: false,
        tenantId: t.id,
        openid,
        scopes: [],
        staffTenantMismatch: crossTenantStaff,
        homeTenantName: crossHomeTenantName,
        currentTenantName: t.name
      }
    });
  });

  // 生产环境初始密码强制更换：仅允许仍在使用种子密码 123456 的账号，一次性生效。
  app.post('/api/v1/auth/password/bootstrap', (req, res) => {
    if (!PRODUCTION) return fail(res, '演示环境无需该接口', 403);
    if (ALLOW_BOOTSTRAP_AUTH) return fail(res, '初始引导阶段请使用初始密码直接登录，网关接入后再强制改密', 403);
    const { phone, oldPassword, newPassword } = req.body || {};
    if (!phone || !oldPassword || !newPassword) return fail(res, '请完整填写手机号、原密码与新密码');
    if (!isStrongPassword(newPassword)) return fail(res, '新密码需为 8–32 位且同时包含字母与数字');
    const p = String(phone).trim();
    const pa = db.prepare('SELECT * FROM platform_accounts WHERE phone=?').get(p);
    const s = pa ? null : db.prepare('SELECT * FROM staff WHERE phone=?').get(p);
    const row = pa || s;
    if (!row) return fail(res, '账号不存在', 404);
    if (!isDefaultPassword(row)) return fail(res, '该账号已修改过初始密码，请正常登录后自助改密', 403);
    if (!verifyPassword(oldPassword, row.password)) return fail(res, '原密码不正确', 401);
    const table = pa ? 'platform_accounts' : 'staff';
    db.prepare(`UPDATE ${table} SET password=? WHERE id=?`).run(hashPassword(newPassword), row.id);
    recordLogin(req, {
      tenantId: pa ? '' : s.tenant_id,
      accountId: row.id,
      phone: p,
      role: pa ? R.PLATFORM : s.role,
      success: 1,
      message: '初始密码已更换'
    });
    ok(res, { changed: true });
  });

  // 患者/家属：手机号 + 姓名即可（兼容旧入口），订单按手机号归属
  app.post('/api/v1/auth/patient-login', (req, res) => {
    if (process.env.DEMO_PATIENT_LOGIN !== 'true') {
      return fail(res, '生产环境已禁用免验证手机号登录，请使用手机号验证码或微信手机号认证登录', 403);
    }
    const { phone, name, appid, referralCode } = req.body || {};
    if (!phone || !/^1\d{10}$/.test(String(phone))) return fail(res, '请输入正确的 11 位手机号');
    if (!name || String(name).trim().length < 1) return fail(res, '请输入姓名');
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(appid);
    if (!t) return fail(res, '未知租户', 404);
    if (referralCode && bindPatientToDoctorFirstWins) {
      bindPatientToDoctorFirstWins({
        openid: 'ph_' + String(phone),
        phone: String(phone),
        tenantId: t.id,
        referralCode: String(referralCode)
      });
    }
    const token = sign({
      type: 'patient',
      id: 'pt_' + phone,
      role: R.USER,
      name: String(name).trim(),
      phone: String(phone),
      openid: 'ph_' + phone,
      tenantId: t.id,
      isStaff: false
    });
    ok(res, {
      token,
      user: {
        id: 'pt_' + phone,
        name: String(name).trim(),
        phone: String(phone),
        role: R.USER,
        staffRole: '',
        isStaff: false,
        tenantId: t.id,
        openid: 'ph_' + phone,
        scopes: []
      }
    });
  });
};
