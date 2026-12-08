'use strict';
/**
 * 供应链领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function supplyRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, invRow, invRestock, camel } = ctx;

  // ==================== 供应链：供应商 / 入库单 / 盘点（P1-2） ====================
  app.get('/api/v1/suppliers', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM suppliers WHERE 1=1 ${tc.sql} ORDER BY created_at`)
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/suppliers', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const contactName = String(b.contactName || '').trim();
    const contactPhone = String(b.contactPhone || '').trim();
    const qualificationNo = String(b.qualificationNo || '').trim();
    if (name.length < 2 || name.length > 40) return fail(res, '供应商名称需为 2–40 字');
    if (contactName.length < 2 || contactName.length > 20) return fail(res, '联系人需为 2–20 字');
    if (!/^1\d{10}$/.test(contactPhone)) return fail(res, '联系电话格式不正确');
    if (qualificationNo.length < 2 || qualificationNo.length > 64) return fail(res, '资质编号需为 2–64 字');
    const id = genId('sup_');
    db.prepare(
      `INSERT INTO suppliers (id,tenant_id,name,contact_name,contact_phone,qualification_no,status)
    VALUES (?,?,?,?,?,?,'active')`
    ).run(id, req.tid, name, contactName, contactPhone, qualificationNo);
    recordAudit(req, 'supplier_create', 'supplier', id, `${name} / ${contactName} / ${contactPhone} / ${qualificationNo}`);
    ok(res, { id });
  });
  app.delete('/api/v1/suppliers/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const s = db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(req.params.id, req.tid);
    if (!s) return fail(res, '供应商不存在', 404);
    const used = db.prepare('SELECT COUNT(*) c FROM purchase_orders WHERE supplier_id=?').get(s.id).c;
    if (used > 0) return fail(res, `该供应商已关联 ${used} 笔采购入库单，不能删除`);
    db.prepare('DELETE FROM suppliers WHERE id=?').run(s.id);
    recordAudit(req, 'supplier_delete', 'supplier', s.id, `删除供应商 ${s.name}`);
    ok(res, { id: s.id, deleted: true });
  });
  app.get('/api/v1/purchase-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const list = db.prepare(`SELECT * FROM purchase_orders WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
    ok(
      res,
      list.map(p => ({
        ...camel(p),
        items: db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id=?').all(p.id).map(camel),
        supplierName: db.prepare('SELECT name FROM suppliers WHERE id=?').get(p.supplier_id)?.name || ''
      }))
    );
  });
  app.post('/api/v1/purchase-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(b.supplierId, req.tid);
    if (!supplier) return fail(res, '供应商不存在', 404);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, '请至少添加一条入库产品');
    let total = 0;
    const pairs = [];
    for (const it of items) {
      const qty = parseInt(it.qty, 10);
      const cost = Number(it.unitCost);
      if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) return fail(res, '入库数量或进货单价不合法');
      const sku = String(it.sku || '').trim();
      const spec = String(it.spec || '').trim();
      let p = null;
      if (it.productId) {
        p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(it.productId, req.tid);
        if (!p) return fail(res, '部分商品不存在', 404);
      } else if (sku) {
        p = db.prepare('SELECT * FROM products WHERE tenant_id=? AND (sku=? OR barcode=?) LIMIT 1').get(req.tid, sku, sku);
      }
      const name = p ? p.name : String(it.productName || '').trim();
      if (!p && (name.length < 2 || name.length > 60)) return fail(res, '自定义产品名称需为 2–60 字');
      if (sku.length > 64 || spec.length > 80) return fail(res, 'SKU/条码或规格超长');
      const amount = Math.round(qty * cost * 100) / 100;
      total += amount;
      pairs.push({
        productId: p ? p.id : '',
        productName: name,
        sku: p ? String(p.sku || '') : sku,
        spec: p ? String(p.spec || '') : spec,
        qty,
        unitCost: cost,
        amount
      });
    }
    const id = genId('po_');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO purchase_orders (id,tenant_id,supplier_id,campus_id,status,total_amount,operator,note)
      VALUES (?,?,?,?,'draft',?,?,?)`
      ).run(id, req.tid, supplier.id, String(b.campusId || ''), Math.round(total * 100) / 100, req.user.name || '', String(b.note || ''));
      const ins = db.prepare(
        `INSERT INTO purchase_order_items (purchase_order_id,product_id,product_name,sku,spec,qty,unit_cost,amount) VALUES (?,?,?,?,?,?,?,?)`
      );
      pairs.forEach(x => ins.run(id, x.productId, x.productName, x.sku, x.spec, x.qty, x.unitCost, x.amount));
      // 三维库存：仅已关联商品目录的产品更新在途库存
      pairs.filter(x => x.productId).forEach(x => db.prepare('UPDATE products SET transit_stock=transit_stock+? WHERE id=?').run(x.qty, x.productId));
    });
    tx();
    ok(res, { id, totalAmount: Math.round(total * 100) / 100 });
  });
  app.post('/api/v1/purchase-orders/:id/receive', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id=?').get(req.params.id);
    if (!po || (req.tid !== 'ALL' && po.tenant_id !== req.tid)) return fail(res, '入库单不存在', 404);
    if (po.status !== 'draft') return fail(res, '该入库单已处理');
    const tx = db.transaction(() => {
      db.prepare("UPDATE purchase_orders SET status='received', received_at=? WHERE id=?").run(fmt(new Date()), po.id);
      const items = db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id=?').all(po.id);
      for (const it of items) {
        // 自定义产品未关联商品目录，不参与三维库存更新
        if (!it.product_id) continue;
        db.prepare('UPDATE products SET transit_stock=MAX(0,transit_stock-?) WHERE id=?').run(it.qty, it.product_id);
        const p = db.prepare('SELECT merchant_id FROM products WHERE id=?').get(it.product_id) || {};
        const campusId =
          po.campus_id ||
          db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(it.product_id)?.campus_id ||
          '';
        if (campusId)
          invRestock(po.tenant_id, campusId, it.product_id, p.merchant_id, it.qty, req.user.name || '系统', '供应商入库单 ' + po.id);
        else db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(it.qty, it.product_id);
      }
    });
    tx();
    recordAudit(req, 'purchase_receive', 'purchase_order', po.id, `入库单 ${po.id} 确认收货`);
    ok(res, { id: po.id, status: 'received' });
  });
  app.get('/api/v1/stock-checks', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    ok(
      res,
      db
        .prepare(`SELECT * FROM stock_checks WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`)
        .all(...tc.args)
        .map(camel)
    );
  });
  app.post('/api/v1/stock-checks', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(b.productId, req.tid);
    if (!p) return fail(res, '商品不存在', 404);
    const actual = parseInt(b.actualStock, 10);
    if (!Number.isInteger(actual) || actual < 0) return fail(res, '实盘数量必须是非负整数');
    const diff = actual - Number(p.stock);
    const id = genId('sc_');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO stock_checks (id,tenant_id,campus_id,product_id,product_name,book_stock,actual_stock,difference,note,operator)
      VALUES (?,?,?,?,?,?,?,?,?,?)`
      ).run(id, req.tid, String(b.campusId || ''), p.id, p.name, p.stock, actual, diff, String(b.note || ''), req.user.name || '');
      db.prepare('UPDATE products SET stock=? WHERE id=?').run(actual, p.id);
      const campusId =
        String(b.campusId || '') ||
        db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(p.id)?.campus_id ||
        '';
      const inv = campusId ? invRow(req.tid, campusId, p.id, p.merchant_id) : null;
      if (inv) {
        const total = Math.max(0, actual + Number(inv.locked_qty) + Number(inv.sold_qty));
        db.prepare('UPDATE inventory SET total_qty=?,updated_at=? WHERE id=?').run(total, fmt(new Date()), inv.id);
      }
    });
    tx();
    recordAudit(req, 'stock_check', 'product', p.id, `盘点 ${p.name}：账面 ${p.stock}，实盘 ${actual}，差异 ${diff}`, {
      before: { stock: p.stock },
      after: { stock: actual, difference: diff }
    });
    ok(res, { id, difference: diff });
  });
};
