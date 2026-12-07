'use strict';
/**
 * 认证与登录领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function authRoutes(app, ctx) {
  const { db, verifyPassword, R, ok, fail, sign, auth } = ctx;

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
    const token = sign({
      type: 'patient',
      id: 'pt_' + phone,
      role: R.USER,
      name: String(name).trim(),
      phone: String(phone),
      openid: 'ph_' + phone,
      tenantId: t.id
    });
    ok(res, {
      token,
      user: {
        id: 'pt_' + phone,
        name: String(name).trim(),
        phone: String(phone),
        role: R.USER,
        tenantId: t.id,
        openid: 'ph_' + phone,
        scopes: []
      }
    });
  });
};
