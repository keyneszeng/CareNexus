'use strict';
/**
 * PRD v1.3 价格管理与批量调价（4.14 FR-PRC-001~003）
 * - 调价预览与毛利率校验（售价低于成本价预警）
 * - 批量调价执行并生成调价单快照
 * - 调价单列表与一键回滚
 */
module.exports = function pricingRoutes(app, ctx) {
  const { db, fmt, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel } = ctx;

  function selectTargetProducts(tid, b) {
    const targetType = String(b.targetType || 'all');
    const targetId = String(b.targetId || '').trim();
    const productIds = Array.isArray(b.productIds) ? b.productIds.filter(Boolean) : [];
    if (targetType === 'category' && targetId) {
      return db.prepare('SELECT * FROM products WHERE tenant_id=? AND (category_id=? OR category=?)').all(tid, targetId, targetId);
    }
    if (targetType === 'products' && productIds.length) {
      const ph = productIds.map(() => '?').join(',');
      return db.prepare(`SELECT * FROM products WHERE tenant_id=? AND id IN (${ph})`).all(tid, ...productIds);
    }
    return db.prepare('SELECT * FROM products WHERE tenant_id=?').all(tid);
  }

  function calcNewPrice(oldPrice, adjustType, adjustValue) {
    const val = Number(adjustValue);
    let next = oldPrice;
    if (adjustType === 'percent') next = oldPrice * (1 + val / 100);
    else if (adjustType === 'fixed') next = oldPrice + val;
    else if (adjustType === 'set') next = val;
    return Math.max(0.01, Math.round(next * 100) / 100);
  }

  app.post('/api/v1/pricing/preview', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const adjustType = ['percent', 'fixed', 'set'].includes(b.adjustType) ? b.adjustType : 'percent';
    const adjustValue = Number(b.adjustValue);
    if (!Number.isFinite(adjustValue)) return fail(res, '请输入有效的调价数值');
    const list = selectTargetProducts(req.tid, b);
    const items = list.map(p => {
      const oldPrice = Number(p.price);
      const costPrice = Number(p.cost_price || 0);
      const newPrice = calcNewPrice(oldPrice, adjustType, adjustValue);
      const marginPct = costPrice > 0 ? Math.round(((newPrice - costPrice) / newPrice) * 1000) / 10 : null;
      const marginWarning = costPrice > 0 && newPrice < costPrice;
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        oldPrice,
        newPrice,
        delta: Math.round((newPrice - oldPrice) * 100) / 100,
        costPrice,
        marginPct,
        marginWarning
      };
    });
    ok(res, {
      count: items.length,
      warningCount: items.filter(i => i.marginWarning).length,
      items
    });
  });

  app.post('/api/v1/pricing/apply', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const adjustType = ['percent', 'fixed', 'set'].includes(b.adjustType) ? b.adjustType : 'percent';
    const adjustValue = Number(b.adjustValue);
    const reason = String(b.reason || '').trim() || '运营批量调价';
    if (!Number.isFinite(adjustValue)) return fail(res, '请输入有效的调价数值');
    const list = selectTargetProducts(req.tid, b);
    if (!list.length) return fail(res, '未匹配到可调价商品');

    const snapshot = list.map(p => ({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      oldPrice: Number(p.price),
      newPrice: calcNewPrice(Number(p.price), adjustType, adjustValue)
    }));

    const id = genId('prc_');
    const now = fmt(new Date());
    const tx = db.transaction(() => {
      const upd = db.prepare('UPDATE products SET price=? WHERE id=?');
      snapshot.forEach(s => upd.run(s.newPrice, s.productId));
      db.prepare(
        `INSERT INTO price_adjustments
         (id,tenant_id,target_type,target_id,adjust_type,adjust_value,affected_count,snapshot_json,reason,status,operator,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,'applied',?,?)`
      ).run(
        id,
        req.tid,
        String(b.targetType || 'all'),
        String(b.targetId || ''),
        adjustType,
        adjustValue,
        snapshot.length,
        JSON.stringify(snapshot),
        reason,
        req.user.name || 'system',
        now
      );
    });
    tx();
    recordAudit(req, 'price_batch_adjust', 'price_adjustment', id, `批量调价 ${snapshot.length} 件商品（${adjustType} ${adjustValue}）：${reason}`);
    ok(res, { id, affectedCount: snapshot.length, snapshot });
  });

  app.get('/api/v1/pricing/adjustments', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db
      .prepare(`SELECT * FROM price_adjustments WHERE 1=1 ${tc.sql} ORDER BY created_at DESC LIMIT 50`)
      .all(...tc.args)
      .map(r => {
        let snapshot = [];
        try {
          snapshot = JSON.parse(r.snapshot_json || '[]');
        } catch {}
        return { ...camel(r), snapshot };
      });
    ok(res, rows);
  });

  app.post('/api/v1/pricing/adjustments/:id/rollback', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const adj = db.prepare('SELECT * FROM price_adjustments WHERE id=?').get(req.params.id);
    if (!adj || (req.tid !== 'ALL' && adj.tenant_id !== req.tid)) return fail(res, '调价单不存在', 404);
    if (adj.status === 'rolled_back') return fail(res, '该调价单已回滚，无需重复操作');
    let snapshot = [];
    try {
      snapshot = JSON.parse(adj.snapshot_json || '[]');
    } catch {}
    const now = fmt(new Date());
    const tx = db.transaction(() => {
      const upd = db.prepare('UPDATE products SET price=? WHERE id=?');
      snapshot.forEach(s => upd.run(Number(s.oldPrice), s.productId));
      db.prepare(`UPDATE price_adjustments SET status='rolled_back', rolled_back_at=? WHERE id=?`).run(now, adj.id);
    });
    tx();
    recordAudit(req, 'price_adjust_rollback', 'price_adjustment', adj.id, `回滚调价单 ${adj.id}（恢复 ${snapshot.length} 件商品原价）`);
    ok(res, { id: adj.id, restoredCount: snapshot.length, status: 'rolled_back' });
  });
};
