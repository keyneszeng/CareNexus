'use strict';
/**
 * 院区与病区管理领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function campusRoutes(app, ctx) {
  const { db, R, MANAGERS, ok, fail, auth, requireRole, tenant, genId, recordAudit } = ctx;

  // ==================== 院区管理：新增 / 删减（仅系统管理员、医院管理员） ====================
  app.get('/api/v1/tenant/campuses', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const list = db.prepare('SELECT * FROM campuses WHERE tenant_id=? ORDER BY sort,name').all(req.tid);
    ok(
      res,
      list.map(c => {
        const departmentCount = db.prepare('SELECT COUNT(*) c FROM departments WHERE campus_id=?').get(c.id).c;
        const orderCount = db.prepare('SELECT COUNT(*) c FROM orders WHERE campus_id=?').get(c.id).c;
        const perfCount =
          db.prepare('SELECT COUNT(*) c FROM dept_perf_daily WHERE campus_id=?').get(c.id).c +
          db.prepare('SELECT COUNT(*) c FROM dept_perf_month WHERE campus_id=?').get(c.id).c;
        return {
          id: c.id,
          name: c.name,
          address: c.address,
          latitude: Number(c.latitude) || 0,
          longitude: Number(c.longitude) || 0,
          minOrderAmount: Number(c.min_order_amount) || 0,
          departmentCount,
          orderCount,
          deletable: orderCount === 0 && perfCount === 0
        };
      })
    );
  });

  app.post('/api/v1/tenant/campuses', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return fail(res, '请填写院区名称');
    if (db.prepare('SELECT 1 FROM campuses WHERE tenant_id=? AND name=?').get(req.tid, name)) return fail(res, '该租户已存在同名院区');
    const lat = Number(b.latitude ?? 0),
      lng = Number(b.longitude ?? 0),
      min = Number(b.minOrderAmount ?? 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(min) || min < 0) return fail(res, '坐标或起送金额格式不正确');
    const id = genId('c_');
    const sort = db.prepare('SELECT COUNT(*) c FROM campuses WHERE tenant_id=?').get(req.tid).c + 1;
    db.prepare('INSERT INTO campuses (id,tenant_id,name,sort,latitude,longitude,address,min_order_amount) VALUES (?,?,?,?,?,?,?,?)').run(
      id,
      req.tid,
      name,
      sort,
      lat,
      lng,
      String(b.address || '').trim(),
      min
    );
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
    const perfCount =
      db.prepare('SELECT COUNT(*) c FROM dept_perf_daily WHERE campus_id=?').get(id).c +
      db.prepare('SELECT COUNT(*) c FROM dept_perf_month WHERE campus_id=?').get(id).c;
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
      db.prepare('DELETE FROM storefront_configs WHERE campus_id=?').run(id);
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
    const flag = (v, def) => (v === undefined ? def : v ? 1 : 0);
    const status = b.status && ['active', 'disabled'].includes(b.status) ? b.status : d.status;
    const nextVersion = (Number(d.version) || 1) + 1;
    db.prepare(
      `UPDATE departments SET code=?,building=?,floor=?,aliases=?,is_icu=?,is_isolation=?,
    need_nurse_collect=?,delivery_window=?,nurse_phone=?,bed_count=?,delivery_notice=?,delivery_group=?,
    status=?,version=? WHERE id=?`
    ).run(
      code,
      b.building !== undefined ? String(b.building) : d.building,
      b.floor !== undefined ? String(b.floor) : d.floor,
      b.aliases !== undefined ? JSON.stringify(Array.isArray(b.aliases) ? b.aliases : []) : d.aliases,
      flag(b.isIcu, d.is_icu),
      flag(b.isIsolation, d.is_isolation),
      flag(b.needNurseCollect, d.need_nurse_collect),
      b.deliveryWindow !== undefined ? String(b.deliveryWindow) : d.delivery_window,
      b.nursePhone !== undefined ? String(b.nursePhone) : d.nurse_phone,
      b.bedCount !== undefined ? parseInt(b.bedCount, 10) || 0 : d.bed_count,
      b.deliveryNotice !== undefined ? String(b.deliveryNotice) : d.delivery_notice,
      b.deliveryGroup !== undefined ? String(b.deliveryGroup) : d.delivery_group,
      status,
      nextVersion,
      d.id
    );
    recordAudit(req, 'department_master_update', 'department', d.id, `${d.name} 主数据更新至 v${nextVersion}`);
    ok(res, { id: d.id, version: nextVersion });
  });
};
