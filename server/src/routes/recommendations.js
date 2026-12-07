'use strict';
/**
 * 病区自动推荐领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function recommendationRoutes(app, ctx) {
  const { db, ok, fail, jsonArray } = ctx;

  // ============ 病区自动推荐：优先级命中即返回（评审文档 11.1） ============
  function recommendForDept(t, dept) {
    const restricted = !!(dept.is_icu || dept.is_isolation || /新生儿/.test(dept.name));
    const rows = db
      .prepare(
        `SELECT p.id,p.name,p.spec,p.price,p.stock,p.category,p.sold_count,p.image_url,c.infection_control
    FROM products p JOIN product_listings l ON l.product_id=p.id
    LEFT JOIN categories c ON c.id=p.category_id
    WHERE p.tenant_id=? AND p.status='on_sale' AND l.campus_id=? AND l.department_id=?`
      )
      .all(t.id, dept.campus_id, dept.id);
    const allowed = rows.filter(
      p => !restricted || !jsonArray(p.infection_control).some(k => ['icu', 'isolation', 'neonatal'].includes(k))
    );
    const slim = p => ({
      id: p.id,
      name: p.name,
      spec: p.spec,
      price: Number(p.price),
      stock: p.stock,
      category: p.category,
      imageUrl: p.image_url || ''
    });
    // 1) 可配置映射：病区专属商品 / 科室标签 / 场景包，按权重与排序命中
    const configured = db
      .prepare(
        `SELECT * FROM recommendation_rules
    WHERE tenant_id=? AND department_id=? AND status='active' ORDER BY weight DESC,sort DESC`
      )
      .all(t.id, dept.id);
    for (const r of configured) {
      const matched =
        r.rule_type === 'specific_product'
          ? allowed.filter(p => p.id === r.ref_id)
          : allowed.filter(p => p.category === r.ref_value || (p.category || '').includes(r.ref_value || '\u0000'));
      if (matched.length) {
        return { source: r.rule_type, rule: r.ref_value || r.ref_id, products: matched.slice(0, 8).map(slim) };
      }
    }
    // 2) 兼容早期关键词映射：病区名称 → 关联品类
    const rules = [
      { kw: '骨科', cat: '术后康复' },
      { kw: '康复', cat: '术后康复' },
      { kw: '产科', cat: '妇幼专护' },
      { kw: '儿科', cat: '住院日用' },
      { kw: '肿瘤', cat: '临床营养' },
      { kw: '心血管', cat: '临床护理' }
    ];
    const hit = rules.find(r => dept.name.includes(r.kw));
    if (hit) {
      const matched = allowed.filter(p => p.category === hit.cat).sort((a, b) => b.sold_count - a.sold_count);
      if (matched.length) return { source: 'dept_mapping', rule: hit.cat, products: matched.slice(0, 8).map(slim) };
    }
    // 3) 病区可售范围内按销量补充（院感限制已过滤）
    if (allowed.length) {
      return {
        source: 'campus_hot',
        products: allowed
          .sort((a, b) => b.sold_count - a.sold_count)
          .slice(0, 8)
          .map(slim)
      };
    }
    // 4) 兜底：入院必备通用清单
    const fallback = allowed
      .filter(p => (p.category || '').includes('入院必备'))
      .slice(0, 8)
      .map(slim);
    return { source: 'fallback', products: fallback };
  }
  app.get('/api/v1/mp/recommendations', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    // 未选病区仍可浏览：返回入院必备通用清单，不报错
    if (!req.query.departmentId) {
      const rows = db
        .prepare(
          `SELECT id,name,spec,price,stock,category,image_url FROM products
      WHERE tenant_id=? AND status='on_sale' AND (category LIKE '%入院必备%' OR category LIKE '%住院日用%')
      ORDER BY sold_count DESC LIMIT 8`
        )
        .all(t.id);
      return ok(res, {
        departmentId: '',
        departmentName: '',
        source: 'fallback',
        products: rows.map(p => ({
          id: p.id,
          name: p.name,
          spec: p.spec,
          price: Number(p.price),
          stock: p.stock,
          category: p.category,
          imageUrl: p.image_url || ''
        }))
      });
    }
    const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(req.query.departmentId, t.id);
    if (!dept) return fail(res, '病区无效', 404);
    ok(res, { departmentId: dept.id, departmentName: dept.name, ...recommendForDept(t, dept) });
  });
};
