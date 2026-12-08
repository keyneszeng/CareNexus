'use strict';
/**
 * 看板领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function dashboardRoutes(app, ctx) {
  const {
    db,
    R,
    MANAGERS,
    ok,
    scopeOf,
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
    const rawCampus = String(req.query.campusId || '').trim();
    const campusId = rawCampus && rawCampus !== 'ALL' ? rawCampus : '';
    let osql = sql,
      oargs = [...args],
      rSql = rsql,
      rArgs = [...rargs],
      pSql = psql,
      pArgs = [...pargs];
    if (campusId) {
      osql += ' AND o.campus_id=?';
      oargs.push(campusId);
      rSql += ' AND r.campus_id=?';
      rArgs.push(campusId);
      pSql += ' AND EXISTS (SELECT 1 FROM product_listings pl WHERE pl.product_id=p.id AND pl.campus_id=?)';
      pArgs.push(campusId);
    }
    return { osql, oargs, rsql: rSql, rargs: rArgs, psql: pSql, pargs: pArgs, campusId };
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
    const s = dashboardScope(req);
    const sql = `SELECT p.* FROM products p WHERE 1=1 ${s.psql}`;
    const args = s.pargs;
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

  // FR-KPI-001 / FR-KPI-002：指标口径公式定义 + 7/30日趋势 + 品类占比
  app.get('/api/v1/dashboard/kpi-metrics', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const s = dashboardScope(req);
    const days = parseInt(req.query.days, 10) === 30 ? 30 : 7;
    const allOrders = db.prepare(`SELECT * FROM orders o WHERE o.status!='cancelled' ${s.osql}`).all(...s.oargs);
    const gmvWithFee = allOrders.reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    const gmvGoods = allOrders.reduce((acc, o) => acc + Number(o.goods_amount || 0), 0);
    const refunded = db
      .prepare(`SELECT COALESCE(SUM(r.refund_amount),0) s FROM returns r WHERE r.status='refund_succeeded' ${s.rsql}`)
      .get(...s.rargs).s;
    const netSales = Math.max(0, gmvWithFee - refunded);
    const aov = allOrders.length ? gmvWithFee / allOrders.length : 0;

    // 履约准时率（已送达且 <= 45 分钟）
    const delivered = allOrders.filter(o => ['delivered', 'completed'].includes(o.status));
    let onTime = 0;
    delivered.forEach(o => {
      const a = Date.parse(o.created_at);
      const b = Date.parse(o.delivered_at);
      if (!Number.isFinite(a) || !Number.isFinite(b) || (b - a) / 60000 <= 45) onTime++;
    });
    const fulfillmentRate = delivered.length ? Math.round((onTime / delivered.length) * 1000) / 10 : 100;
    const refundRate = gmvWithFee > 0 ? Math.round((refunded / gmvWithFee) * 1000) / 10 : 0;

    // 复购率（下单 >= 2 次的顾客 / 总下单顾客）
    const buyerCnt = new Map();
    allOrders.forEach(o => {
      const k = o.openid || o.contact_phone || o.patient_name;
      if (k) buyerCnt.set(k, (buyerCnt.get(k) || 0) + 1);
    });
    const repeatBuyers = [...buyerCnt.values()].filter(c => c >= 2).length;
    const repurchaseRate = buyerCnt.size ? Math.round((repeatBuyers / buyerCnt.size) * 1000) / 10 : 0;

    // 缺货率（在售商品 stock=0 / 在售总数）
    const onSaleTotal = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' ${s.psql}`).get(...s.pargs).c;
    const outOfStock = db.prepare(`SELECT COUNT(*) c FROM products p WHERE p.status='on_sale' AND p.stock<=0 ${s.psql}`).get(...s.pargs).c;
    const stockoutRate = onSaleTotal ? Math.round((outOfStock / onSaleTotal) * 1000) / 10 : 0;

    // 近 N 日趋势
    const trend = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() + 8 * 3600000 - i * 86400000).toISOString().slice(0, 10);
      const dayOrders = allOrders.filter(o => String(o.created_at || '').startsWith(d));
      trend.push({
        date: d.slice(5),
        orders: dayOrders.length,
        gmv: Math.round(dayOrders.reduce((acc, o) => acc + Number(o.total_amount || 0), 0) * 100) / 100
      });
    }

    // 品类销售占比
    const catMap = new Map();
    const orderIds = allOrders.map(o => o.id);
    if (orderIds.length) {
      const ph = orderIds.map(() => '?').join(',');
      const items = db
        .prepare(
          `SELECT oi.qty, oi.price, COALESCE(p.category, '其他') category
           FROM order_items oi LEFT JOIN products p ON p.id=oi.product_id
           WHERE oi.order_id IN (${ph})`
        )
        .all(...orderIds);
      items.forEach(it => {
        const amt = Number(it.qty) * Number(it.price);
        catMap.set(it.category, (catMap.get(it.category) || 0) + amt);
      });
    }
    const catTotal = [...catMap.values()].reduce((a, b) => a + b, 0) || 1;
    const categories = [...catMap.entries()]
      .map(([name, amount]) => ({
        name,
        amount: Math.round(amount * 100) / 100,
        pct: Math.round((amount / catTotal) * 1000) / 10
      }))
      .sort((a, b) => b.amount - a.amount);

    ok(res, {
      days,
      definitions: [
        { key: 'gmv', label: 'GMV（含配送费）', value: `¥${gmvWithFee.toFixed(2)}`, sub: `不含配送费 ¥${gmvGoods.toFixed(2)}`, formula: '非取消订单实付总额合计（下单时点统计）' },
        { key: 'netSales', label: '净销售额', value: `¥${netSales.toFixed(2)}`, sub: `累计退款 ¥${refunded.toFixed(2)}`, formula: '净销售额 = GMV − 退款成功金额' },
        { key: 'aov', label: '客单价（AOV）', value: `¥${aov.toFixed(2)}`, sub: `有效订单 ${allOrders.length} 笔`, formula: '客单价 = GMV ÷ 有效订单数' },
        { key: 'fulfillmentRate', label: '履约准时率', value: `${fulfillmentRate}%`, sub: `已送达 ${delivered.length} 笔`, formula: '45分钟内送达订单数 ÷ 已送达总订单数' },
        { key: 'refundRate', label: '退款率', value: `${refundRate}%`, sub: `按金额口径`, formula: '退款成功金额 ÷ GMV × 100%' },
        { key: 'repurchaseRate', label: '顾客复购率', value: `${repurchaseRate}%`, sub: `复购 ${repeatBuyers}/${buyerCnt.size} 人`, formula: '下单 ≥2 次顾客数 ÷ 下单去重顾客数' },
        { key: 'stockoutRate', label: '在售缺货率', value: `${stockoutRate}%`, sub: `缺货 ${outOfStock}/${onSaleTotal} SKU`, formula: '库存为 0 的在售 SKU 数 ÷ 在售 SKU 总数' }
      ],
      trend,
      categories
    });
  });

  // 各院区经营概况汇总（医院管理员 / 权限内院区）
  app.get('/api/v1/dashboard/campuses-summary', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (!req.tid || req.tid === 'ALL') return ok(res, []);
    let campuses = db.prepare('SELECT * FROM campuses WHERE tenant_id=? ORDER BY sort, id').all(req.tid);
    const sc = req.user.role === R.OPS ? scopeOf(req) : null;
    if (sc) {
      campuses = campuses.filter(c => sc.campusIds.includes(c.id));
    }
    const list = campuses.map(c => {
      const deptCnt = db
        .prepare(`SELECT COUNT(*) c FROM departments WHERE tenant_id=? AND campus_id=? AND (status IS NULL OR status!='disabled')`)
        .get(req.tid, c.id).c;
      const prodCnt = db
        .prepare(
          `SELECT COUNT(DISTINCT p.id) c FROM products p
           JOIN product_listings pl ON pl.product_id=p.id
           WHERE p.tenant_id=? AND p.status='on_sale' AND pl.campus_id=?`
        )
        .get(req.tid, c.id).c;
      const gross = db
        .prepare(`SELECT COALESCE(SUM(total_amount),0) s FROM orders WHERE tenant_id=? AND campus_id=? AND status!='cancelled'`)
        .get(req.tid, c.id).s;
      const refunded = db
        .prepare(`SELECT COALESCE(SUM(refund_amount),0) s FROM returns WHERE tenant_id=? AND campus_id=? AND status='refund_succeeded'`)
        .get(req.tid, c.id).s;
      const orderCnt = db
        .prepare(`SELECT COUNT(*) c FROM orders WHERE tenant_id=? AND campus_id=? AND status!='cancelled'`)
        .get(req.tid, c.id).c;
      const pendingCnt = db
        .prepare(`SELECT COUNT(*) c FROM orders WHERE tenant_id=? AND campus_id=? AND status NOT IN ('completed','cancelled')`)
        .get(req.tid, c.id).c;
      const today = db
        .prepare(
          `SELECT COALESCE(SUM(total_amount),0) s, COUNT(*) c FROM orders
           WHERE tenant_id=? AND campus_id=? AND status!='cancelled' AND date(created_at)=date('now','+8 hours')`
        )
        .get(req.tid, c.id);
      return {
        id: c.id,
        name: c.name,
        address: c.address || '',
        minOrderAmount: Number(c.min_order_amount || 0),
        departmentCount: deptCnt,
        productCount: prodCnt,
        orderCount: orderCnt,
        pendingOrders: pendingCnt,
        todayOrders: today.c,
        todayRevenue: Math.round(today.s * 100) / 100,
        grossRevenue: Math.round(gross * 100) / 100,
        refundedTotal: Math.round(refunded * 100) / 100,
        netRevenue: Math.max(0, Math.round((gross - refunded) * 100) / 100)
      };
    });
    ok(res, list);
  });
};