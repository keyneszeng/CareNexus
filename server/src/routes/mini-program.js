'use strict';
/**
 * 小程序端领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function miniProgramRoutes(app, ctx) {
  const { db, R, ok, fail, auth, requireRole, invRow, invAvailable, jsonArray, normalizeDeliveryModes, orderPayload } = ctx;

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
    const list = db
      .prepare(
        `SELECT p.* FROM products p
    WHERE p.tenant_id=? AND p.status='on_sale' ORDER BY p.category, p.name`
      )
      .all(t.id)
      .map(p => {
        const cat = p.category_id ? db.prepare('SELECT * FROM categories WHERE id=?').get(p.category_id) : null;
        const flags = jsonArray(cat?.infection_control);
        const infectionBlocked =
          restricted &&
          flags.some(
            k => (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal')
          );
        const scopes = jsonArray(p.audience_scope);
        const audienceBlocked = scopes.length > 0 && !scopes.includes(audience);
        const listed = !!db
          .prepare('SELECT 1 FROM product_listings WHERE product_id=? AND campus_id=? AND department_id=?')
          .get(p.id, d.campus_id, d.id);
        const available = invAvailable(invRow(t.id, d.campus_id, p.id, p.merchant_id));
        let unavailableReason = '';
        if (!listed) unavailableReason = '本病区暂不可配送';
        else if (infectionBlocked) unavailableReason = '本病区院感限制，暂不可配送';
        else if (audienceBlocked) unavailableReason = '当前人群不可见';
        else if (p.goods_type !== 'service' && available <= 0) unavailableReason = '本病区暂无库存';
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          spec: p.spec,
          imageUrl: p.image_url || '',
          deliveryModes: normalizeDeliveryModes(p.delivery_modes),
          price: Number(p.price),
          stock: p.goods_type === 'service' ? 0 : available,
          saleable: !unavailableReason,
          unavailableReason,
          goodsType: p.goods_type || 'goods',
          categoryType: cat ? cat.type : 'goods',
          deliveryAttrs: jsonArray(cat?.delivery_attrs),
          refundPolicy: cat?.refund_policy || '未拆封可退',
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
      name: p && p.patient_name ? p.patient_name : req.user.name || '',
      phone: p && p.phone ? p.phone : req.user.phone || '',
      bedNo: p ? p.bed_no || '' : '',
      departmentId: p ? p.department_id || '' : '',
      campusId: p && p.campus_id ? p.campus_id : dept ? dept.campus_id : '',
      departmentName: dept ? dept.name : '',
      campusName: campus ? campus.name : '',
      nickname: p ? p.nickname || '' : req.user.name || '',
      avatar: p ? p.avatar || '' : '',
      hasProfile: !!(p && p.patient_name)
    });
  });

  app.get('/api/v1/mp/orders', auth, (req, res) => {
    if (req.user.role !== R.USER) return fail(res, '仅患者端可用', 403);
    // 微信登录按 openid 归属，手机号登录按手机号归属
    const byOpenid = !!req.user.openid;
    const list = db
      .prepare(`SELECT * FROM orders WHERE tenant_id=? AND ${byOpenid ? 'openid' : 'contact_phone'}=? ORDER BY created_at DESC LIMIT 100`)
      .all(req.user.tenantId, byOpenid ? req.user.openid : req.user.phone)
      .map(orderPayload);
    ok(res, list);
  });
};
