'use strict';
/**
 * 商品类目树领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function categoryRoutes(app, ctx) {
  const { db, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, jsonArray, camel } = ctx;

  // ============ 商品类目树：type / 资质 / 配送 / 院感 / 积分系数 ============
  function categoryPayload(c) {
    return {
      ...camel(c),
      requiredCerts: jsonArray(c.required_certs),
      deliveryAttrs: jsonArray(c.delivery_attrs),
      infectionControl: jsonArray(c.infection_control),
      audienceScope: jsonArray(c.audience_scope)
    };
  }
  function validateCategoryBody(b, tid, excludeId = '') {
    const name = String(b.name || '').trim();
    const code = String(b.code || '')
      .trim()
      .toUpperCase();
    const type = String(b.type || 'goods');
    if (!name || !code) return { error: '请填写类目名称与编码' };
    if (!['goods', 'service', 'virtual', 'navigation'].includes(type))
      return { error: '类目 type 只能是 goods / service / virtual / navigation' };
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
  app.post('/api/v1/categories', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const v = validateCategoryBody(b, req.tid);
    if (v.error) return fail(res, v.error);
    const id = genId('cat_');
    db.prepare(
      `INSERT INTO categories
    (id,tenant_id,parent_id,level,name,code,type,qualification_type,required_certs,delivery_attrs,
     refund_policy,infection_control,points_rate,audience_scope,sort,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active')`
    ).run(
      id,
      req.tid,
      v.parentId,
      v.level,
      v.name,
      v.code,
      v.type,
      String(b.qualificationType || ''),
      JSON.stringify(Array.isArray(b.requiredCerts) ? b.requiredCerts : []),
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
  app.patch('/api/v1/categories/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const c = db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(req.params.id, req.tid);
    if (!c) return fail(res, '类目不存在', 404);
    const b = req.body || {};
    const v = validateCategoryBody({ ...camel(c), ...b }, req.tid, c.id);
    if (v.error) return fail(res, v.error);
    db.prepare(
      `UPDATE categories SET parent_id=?,level=?,name=?,code=?,type=?,qualification_type=?,
    required_certs=?,delivery_attrs=?,refund_policy=?,infection_control=?,points_rate=?,audience_scope=?,
    sort=?,status=? WHERE id=?`
    ).run(
      v.parentId,
      v.level,
      v.name,
      v.code,
      v.type,
      b.qualificationType !== undefined ? String(b.qualificationType) : c.qualification_type,
      b.requiredCerts !== undefined ? JSON.stringify(b.requiredCerts) : c.required_certs,
      b.deliveryAttrs !== undefined ? JSON.stringify(b.deliveryAttrs) : c.delivery_attrs,
      b.refundPolicy !== undefined ? String(b.refundPolicy) : c.refund_policy,
      b.infectionControl !== undefined ? JSON.stringify(b.infectionControl) : c.infection_control,
      b.pointsRate !== undefined ? Number(b.pointsRate) || 1 : c.points_rate,
      b.audienceScope !== undefined ? JSON.stringify(b.audienceScope) : c.audience_scope,
      b.sort !== undefined ? parseInt(b.sort, 10) || 1 : c.sort,
      b.status !== undefined ? String(b.status) : c.status,
      c.id
    );
    recordAudit(req, 'category_update', 'category', c.id, `${v.name} 类目属性更新`);
    ok(res, { id: c.id });
  });
  app.delete('/api/v1/categories/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const c = db.prepare('SELECT * FROM categories WHERE id=?').get(req.params.id);
    if (!c || (req.tid !== 'ALL' && c.tenant_id !== req.tid)) return fail(res, '类目不存在', 404);
    const childCnt = db.prepare('SELECT COUNT(*) c FROM categories WHERE parent_id=?').get(c.id).c;
    if (childCnt > 0) return fail(res, `该类目下存在 ${childCnt} 个子类目，请先删除子类目`);
    const prodCnt = db.prepare('SELECT COUNT(*) c FROM products WHERE tenant_id=? AND category_id=?').get(c.tenant_id, c.id).c;
    if (prodCnt > 0) return fail(res, `该类目下已绑定 ${prodCnt} 款商品，请先调整商品类目后再删除`);
    db.prepare('DELETE FROM categories WHERE id=?').run(c.id);
    recordAudit(req, 'category_delete', 'category', c.id, `删除类目 ${c.name}（${c.code}）`);
    ok(res, { id: c.id, deleted: true });
  });
};
