'use strict';
/**
 * 白名单授权领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function staffRoutes(app, ctx) {
  const { PRODUCTION } = require('../config');
  const { db, hashPassword, R, ok, fail, auth, requireRole, tenant, genId, normalizeCommissionRate, ensureDoctorProfile, recordAudit } = ctx;

  // 种子账号仅用于代码测试；生产管理界面不展示，但保留在库中供回归使用。
  const SEED_IDS = ['sw_01', 'sw_02', 'sw_03', 'sw_04', 'sw_05', 'sw_06', 'sw_07'];
  const visibleStaff = rows => (PRODUCTION ? rows.filter(s => !SEED_IDS.includes(s.id)) : rows);

  // ================= 白名单授权 =================
  function staffPayload(s) {
    return {
      id: s.id,
      tenantId: s.tenant_id,
      name: s.name,
      phone: s.phone,
      role: s.role,
      status: s.status,
      scopes: db.prepare('SELECT campus_id campusId, department_id departmentId FROM staff_scopes WHERE staff_id=?').all(s.id),
      ...(s.role === R.DOCTOR
        ? (() => {
            const dp = ensureDoctorProfile(s.id, s.tenant_id);
            return {
              referralCode: dp.referral_code,
              doctorTitle: dp.title || '',
              doctorDepartment: dp.department_name || '',
              commissionRate: Math.round(Number(dp.commission_rate || 0) * 100) / 100
            };
          })()
        : {})
    };
  }

  app.get('/api/v1/staff', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL')
      return ok(res, visibleStaff(db.prepare('SELECT * FROM staff ORDER BY created_at').all()).map(staffPayload));
    ok(res, visibleStaff(db.prepare('SELECT * FROM staff WHERE tenant_id=? ORDER BY created_at').all(req.tid)).map(staffPayload));
  });

  app.post('/api/v1/staff', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const b = req.body || {};
    const tid = req.user.role === R.PLATFORM ? b.tenantId || req.tid : req.tid;
    if (!tid || tid === 'ALL') return fail(res, '请指定租户');
    const name = String(b.name || '').trim(),
      phone = String(b.phone || '').trim();
    const role = String(b.role || '');
    if (!name || !phone) return fail(res, '请填写姓名与手机号');
    if (!/^1\d{10}$/.test(phone)) return fail(res, '手机号格式不正确');
    if (db.prepare('SELECT 1 FROM staff WHERE phone=?').get(phone)) return fail(res, '该手机号已在白名单中');
    const allowed = req.user.role === R.PLATFORM ? [R.HOSPITAL, R.OPS, R.RIDER, R.DOCTOR] : [R.OPS, R.RIDER, R.DOCTOR];
    if (!allowed.includes(role)) return fail(res, '无权分配该角色', 403);
    const scopes = Array.isArray(b.scopes) ? b.scopes : [];
    for (const s of scopes) {
      const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(s.departmentId, tid);
      if (!d || d.campus_id !== s.campusId) return fail(res, '管辖范围无效');
    }
    let commissionRate = 0;
    if (role === R.DOCTOR) {
      commissionRate = normalizeCommissionRate(b.commissionRate);
      if (!Number.isFinite(commissionRate)) return fail(res, '用户订单金额分成比例须为 0~100 之间的数字');
    }
    const id = genId('sw_');
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)').run(
        id,
        tid,
        name,
        phone,
        hashPassword('123456'),
        role,
        'active'
      );
      const ins = db.prepare('INSERT OR IGNORE INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)');
      scopes.forEach(s => ins.run(id, s.campusId, s.departmentId));
      if (role === R.DOCTOR) {
        ensureDoctorProfile(id, tid, {
          title: b.title || b.doctorTitle || '',
          departmentName: b.departmentName || b.doctorDepartment || '',
          specialty: b.specialty || '',
          commissionRate
        });
      }
    });
    tx();
    const docProf = role === R.DOCTOR ? db.prepare('SELECT referral_code, commission_rate FROM doctor_profiles WHERE staff_id=?').get(id) : null;
    ok(res, {
      id,
      initialPassword: '123456',
      ...(docProf ? { referralCode: docProf.referral_code, commissionRate: Number(docProf.commission_rate || 0) } : {})
    });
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
    if (
      status === 'disabled' &&
      s.role === R.HOSPITAL &&
      db.prepare("SELECT COUNT(*) c FROM staff WHERE tenant_id=? AND role='hospital_admin' AND status='active'").get(s.tenant_id).c <= 1
    ) {
      return fail(res, '每个租户至少保留一名启用状态的医院管理员');
    }
    db.prepare('UPDATE staff SET status=? WHERE id=?').run(status, s.id);
    ok(res, { id: s.id, status });
  });

  app.patch('/api/v1/staff/:id/commission', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.params.id);
    if (!s || s.role !== R.DOCTOR || (req.user.role !== R.PLATFORM && s.tenant_id !== req.tid)) {
      return fail(res, '医生账号不存在', 404);
    }
    const rate = normalizeCommissionRate(req.body?.commissionRate);
    if (!Number.isFinite(rate)) return fail(res, '用户订单金额分成比例须为 0~100 之间的数字');
    ensureDoctorProfile(s.id, s.tenant_id, { commissionRate: rate });
    db.prepare('UPDATE doctor_profiles SET commission_rate=? WHERE staff_id=?').run(rate, s.id);
    if (recordAudit) {
      recordAudit(req, 'doctor_commission_update', 'doctor', s.id, `更新医生订单分成比例：${s.name} -> ${rate}%`);
    }
    ok(res, { id: s.id, commissionRate: rate });
  });

  app.delete('/api/v1/staff/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.params.id);
    if (!s || (req.user.role !== R.PLATFORM && s.tenant_id !== req.tid)) return fail(res, '人员不存在', 404);
    if (req.user.role !== R.PLATFORM && s.role === R.HOSPITAL) return fail(res, '无权移除同级或上级账号', 403);
    if (
      s.role === R.HOSPITAL &&
      db.prepare("SELECT COUNT(*) c FROM staff WHERE tenant_id=? AND role='hospital_admin'").get(s.tenant_id).c <= 1
    ) {
      return fail(res, '每个租户至少保留一名医院管理员');
    }
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM staff_permission_grants WHERE staff_id=?').run(s.id);
      db.prepare('DELETE FROM staff_scopes WHERE staff_id=?').run(s.id);
      db.prepare('DELETE FROM doctor_profiles WHERE staff_id=?').run(s.id);
      db.prepare('DELETE FROM staff WHERE id=?').run(s.id);
    });
    tx();
    ok(res, { id: s.id, removed: true });
  });
};
