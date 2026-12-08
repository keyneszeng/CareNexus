'use strict';
/**
 * 看板领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function dashboardRoutes(app, ctx) {
  const {
    db,
    MANAGERS,
    ok,
    auth,
    requireRole,
    tenant,
    camel,
    productScopeClause,
    scopedProducts,
    orderScopeSql,
    orderPayload,
    locationName,
    returnScopeSql
  } = ctx;

  // ================= 看板 =================
  function dashboardScope(req) {
    const { sql, args } = orderScopeSql(req);
    const { sql: rsql, args: rargs } = returnScopeSql(req);
    const { sql: psql, args: pargs } = productScopeClause(req);
    return { osql: sql, oargs: args, rsql, rargs, psql, pargs };
  }

  app.get('/api/v1/dashboard', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = dashboardScope(req);
    const gross = db
      .prepare(`SELECT COALESCE(SUM(o.total_amount),0) s FROM orders o WHERE o.status!='cancelled' ${s.osql}`)
      .get(...s.oargs).s;
    const refunded = db
      .prepare(`SELECT COALESCE(SUM(r.refund_amount),0) s FROM returns r WHERE r.status='refund_succeeded' ${s.rsql}`)
      .get(...s.rargs).s;
    const orders = db.prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status!='cancelled' ${s.osql}`).get(...s.oargs).c;
    const pending = db
      .prepare(`SELECT COUNT(*) c FROM orders o WHERE o.status NOT IN ('completed','cancelled') ${s.osql}`)
      .get(...s.oargs).c;
    const products = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' ${s.psql}`).get(...s.pargs).c;
    const lowStock = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' AND p.stock<=15 ${s.psql}`).get(...s.pargs).c;
    const pendingReturns = db
      .prepare(`SELECT COUNT(*) c FROM returns r WHERE r.status IN ('pending','refund_failed') ${s.rsql}`)
      .get(...s.rargs).c;
    const today = db
      .prepare(
        `SELECT COALESCE(SUM(o.total_amount),0) s, COUNT(*) c FROM orders o WHERE o.status!='cancelled' AND date(o.created_at)=date('now','+8 hours') ${s.osql}`
      )
      .get(...s.oargs);
    ok(res, {
      netRevenue: Math.max(0, Math.round((gross - refunded) * 100) / 100),
      grossRevenue: Math.round(gross * 100) / 100,
      refundedTotal: Math.round(refunded * 100) / 100,
      orders,
      pendingOrders: pending,
      products,
      lowStock,
      pendingReturns,
      todayRevenue: Math.round(today.s * 100) / 100,
      todayOrders: today.c,
      scope: req.tid
    });
  });

  app.get('/api/v1/dashboard/revenue', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = dashboardScope(req);
    const base = `FROM orders o WHERE o.status!='cancelled' ${s.osql}`;
    const today = db
      .prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND date(o.created_at)=date('now','+8 hours')`)
      .get(...s.oargs).s;
    const month = db
      .prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y-%m',o.created_at)=strftime('%Y-%m','now','+8 hours')`)
      .get(...s.oargs).s;
    const year = db
      .prepare(`SELECT COALESCE(SUM(o.total_amount),0) s ${base} AND strftime('%Y',o.created_at)=strftime('%Y','now','+8 hours')`)
      .get(...s.oargs).s;
    const list = db
      .prepare(`SELECT o.* ${base} ORDER BY o.created_at DESC LIMIT 200`)
      .all(...s.oargs)
      .map(orderPayload);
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
      if (o.status === 'completed') r.completed += 1;
      else r.active += 1;
      r.amount = Math.round((r.amount + Number(o.total_amount)) * 100) / 100;
    });
    ok(
      res,
      [...map.values()].sort((a, b) => b.total - a.total)
    );
  });

  app.get('/api/v1/dashboard/inventory-ledger', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const { sql, args } = scopedProducts(req);
    const products = db
      .prepare(sql + ' ORDER BY created_at DESC')
      .all(...args)
      .map(p => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        initialStock: p.initial_stock,
        soldCount: p.sold_count,
        stock: p.stock,
        price: Number(p.price),
        addedTotal: db.prepare('SELECT COALESCE(SUM(delta),0) s FROM stock_logs WHERE product_id=? AND delta>0').get(p.id).s
      }));
    const ids = products.map(p => p.id);
    const logs = ids.length
      ? db
          .prepare(`SELECT * FROM stock_logs WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY time DESC LIMIT 100`)
          .all(...ids)
          .map(camel)
      : [];
    ok(res, { products, logs });
  });
};
