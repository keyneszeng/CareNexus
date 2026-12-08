'use strict';
/**
 * PRD v1.3 商品合规审核、禁用词库、资质效期预警 & 批号效期 FEFO 台账
 * 对应 FR-GDS-007~010 / FR-INV-005~007
 */
module.exports = function complianceRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    tenantClause,
    genId,
    recordAudit,
    invRestock,
    camel
  } = ctx;

  function checkForbiddenText(tid, text) {
    const raw = String(text || '');
    if (!raw) return [];
    const words = db.prepare('SELECT word, category FROM forbidden_words WHERE tenant_id=?').all(tid);
    const hits = [];
    for (const w of words) {
      if (w.word && raw.includes(w.word)) hits.push({ word: w.word, category: w.category });
    }
    return hits;
  }

  // 同院互审：提审人与审批人均须为同一医院账号内的医院管理员 / 运营管理员，
  // 不校验二者上下级层级；仅保留“不能自己审自己”的互斥规则。
  const REVIEW_ROLES = [R.HOSPITAL, R.OPS];

  function ensureHospitalReviewActor(req, res) {
    const u = req.user;
    if (!REVIEW_ROLES.includes(u.role)) {
      fail(res, '仅同一医院账号内的医院管理员或运营管理员可提审与审批', 403);
      return true;
    }
    if (!u.tenantId || req.tid === 'ALL' || u.tenantId !== req.tid) {
      fail(res, '仅可在本医院账号内提审与审批', 403);
      return true;
    }
    return false;
  }

  function getEligibleSubmitter(product) {
    if (!product.submitted_by) return null;
    const s = db.prepare('SELECT id,tenant_id,role FROM staff WHERE id=?').get(product.submitted_by);
    if (!s || s.tenant_id !== product.tenant_id || !REVIEW_ROLES.includes(s.role)) return null;
    return s;
  }

  // ---- 1. 医疗禁用词库 CRUD + 文案校验（FR-GDS-008） ----
  app.get('/api/v1/compliance/forbidden-words', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM forbidden_words WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
    ok(res, rows.map(camel));
  });

  app.post('/api/v1/compliance/forbidden-words', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const word = String(req.body?.word || '').trim();
    const category = String(req.body?.category || 'medical_claim').trim();
    if (!word) return fail(res, '请输入禁用词');
    const exists = db.prepare('SELECT 1 FROM forbidden_words WHERE tenant_id=? AND word=?').get(req.tid, word);
    if (exists) return fail(res, '该禁用词已存在');
    const id = genId('fw_');
    db.prepare('INSERT INTO forbidden_words (id,tenant_id,word,category,created_by,created_at) VALUES (?,?,?,?,?,?)').run(
      id,
      req.tid,
      word,
      category,
      req.user.name || 'system',
      fmt(new Date())
    );
    recordAudit(req, 'forbidden_word_add', 'forbidden_word', id, `新增禁用词「${word}」`);
    ok(res, { id, word, category });
  });

  app.delete('/api/v1/compliance/forbidden-words/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM forbidden_words WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '禁用词不存在', 404);
    db.prepare('DELETE FROM forbidden_words WHERE id=?').run(row.id);
    recordAudit(req, 'forbidden_word_delete', 'forbidden_word', row.id, `删除禁用词「${row.word}」`);
    ok(res, { deleted: true });
  });

  app.post('/api/v1/compliance/check-text', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tid = req.tid === 'ALL' ? req.user.tenantId || 't_01' : req.tid;
    const text = String(req.body?.text || '');
    const hits = checkForbiddenText(tid, text);
    ok(res, { ok: hits.length === 0, hits });
  });

  // ---- 2. 商品上架审核流（FR-GDS-007：同院 H/O 互审，提交人 ≠ 审核人） ----
  app.get('/api/v1/compliance/reviews', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'p');
    const status = String(req.query.reviewStatus || '').trim();
    let sql = `SELECT p.* FROM products p WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    if (status && status !== 'all') {
      sql += ' AND p.review_status=?';
      args.push(status);
    }
    const now = Date.now();
    const list = db
      .prepare(sql + ' ORDER BY p.created_at DESC')
      .all(...args)
      .map(p => {
        const expMs = p.cert_expire_at ? Date.parse(p.cert_expire_at) : NaN;
        const certDaysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - now) / 86400000) : null;
        return {
          ...camel(p),
          price: Number(p.price),
          costPrice: Number(p.cost_price || 0),
          certDaysLeft,
          certAlert: certDaysLeft !== null && certDaysLeft <= 30
        };
      });
    ok(res, list);
  });

  app.post('/api/v1/compliance/products/:id/submit-review', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (ensureHospitalReviewActor(req, res)) return;
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || p.tenant_id !== req.tid) return fail(res, '商品不存在', 404);
    const hits = checkForbiddenText(p.tenant_id, `${p.name} ${p.spec || ''}`);
    if (hits.length) {
      return fail(res, `商品标题或规格命中医疗禁用词：${hits.map(h => h.word).join('、')}，请修改后再提审`);
    }
    db.prepare(`UPDATE products SET review_status='pending_review', submitted_by=?, reviewed_by='' WHERE id=?`).run(
      req.user.id,
      p.id
    );
    recordAudit(req, 'product_submit_review', 'product', p.id, `商品「${p.name}」提交上架审核`);
    ok(res, { id: p.id, reviewStatus: 'pending_review', submittedBy: req.user.id });
  });

  app.post('/api/v1/compliance/products/:id/review', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (ensureHospitalReviewActor(req, res)) return;
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || p.tenant_id !== req.tid) return fail(res, '商品不存在', 404);
    const action = String(req.body?.action || '').trim();
    const reason = String(req.body?.reason || '').trim();
    if (!['approve', 'reject'].includes(action)) return fail(res, '无效的审核动作（approve/reject）');
    // 提审人须为同院医院管理员或运营管理员；不再校验与审批人的上下级关系。
    const submitter = getEligibleSubmitter(p);
    if (!submitter) {
      return fail(res, '该商品的提审人不是本院医院管理员或运营管理员，无法审批', 403);
    }
    // FR-GDS-007：提交人与审核人不能为同一人
    if (p.submitted_by === req.user.id) {
      return fail(res, '提交人与审核人不能为同一账号，请由其他管理员复核（PRD FR-GDS-007）', 403);
    }
    if (action === 'approve') {
      const hits = checkForbiddenText(p.tenant_id, `${p.name} ${p.spec || ''}`);
      if (hits.length) {
        return fail(res, `审核拦截：商品命中医疗禁用词（${hits.map(h => h.word).join('、')}）`);
      }
      if (p.cert_expire_at && Date.parse(p.cert_expire_at) < Date.now()) {
        return fail(res, `审核拦截：资质证照已过期（${p.cert_expire_at}）`);
      }
      db.prepare(`UPDATE products SET review_status='approved', status='on_sale', reviewed_by=?, off_shelf_reason='' WHERE id=?`).run(
        req.user.id,
        p.id
      );
      recordAudit(req, 'product_review_approve', 'product', p.id, `商品「${p.name}」审核通过并上架`);
      return ok(res, { id: p.id, reviewStatus: 'approved', status: 'on_sale' });
    }
    if (!reason) return fail(res, '驳回时请填写驳回原因');
    db.prepare(`UPDATE products SET review_status='rejected', status='off_shelf', reviewed_by=?, off_shelf_reason=? WHERE id=?`).run(
      req.user.id,
      reason,
      p.id
    );
    recordAudit(req, 'product_review_reject', 'product', p.id, `商品「${p.name}」审核驳回：${reason}`);
    ok(res, { id: p.id, reviewStatus: 'rejected', status: 'off_shelf', reason });
  });

  // ---- 3. 资质证照 30 天到期预警（FR-GDS-009） ----
  app.get('/api/v1/compliance/cert-alerts', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'p');
    const rows = db
      .prepare(`SELECT p.* FROM products p WHERE p.cert_expire_at != '' ${tc.sql} ORDER BY p.cert_expire_at ASC`)
      .all(...tc.args);
    const now = Date.now();
    const alerts = rows
      .map(p => {
        const expMs = Date.parse(p.cert_expire_at);
        const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - now) / 86400000) : 9999;
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          qualificationNo: p.qualification_no,
          certExpireAt: p.cert_expire_at,
          daysLeft,
          expired: daysLeft < 0,
          status: p.status
        };
      })
      .filter(a => a.daysLeft <= 30);
    ok(res, alerts);
  });

  // ---- 4. 批号效期台账 & FEFO 先到期先出 & 90 天近效期预警（FR-INV-005） ----
  app.get('/api/v1/inventory/lots', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'l');
    let sql = `SELECT l.*, p.name product_name, p.sku, c.name campus_name
      FROM inventory_lots l
      LEFT JOIN products p ON p.id=l.product_id
      LEFT JOIN campuses c ON c.id=l.campus_id
      WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    if (req.query.productId) {
      sql += ' AND l.product_id=?';
      args.push(String(req.query.productId));
    }
    if (req.query.campusId) {
      sql += ' AND l.campus_id=?';
      args.push(String(req.query.campusId));
    }
    const now = Date.now();
    // 按 expire_date ASC 排序体现 FEFO（先到期先出）
    const rows = db
      .prepare(sql + ' ORDER BY l.expire_date ASC, l.created_at ASC')
      .all(...args)
      .map(r => {
        const expMs = Date.parse(r.expire_date);
        const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - now) / 86400000) : 9999;
        return {
          ...camel(r),
          daysLeft,
          expired: daysLeft < 0,
          nearExpiry: daysLeft >= 0 && daysLeft <= 90
        };
      });
    ok(res, rows);
  });

  app.post('/api/v1/inventory/lots', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const productId = String(b.productId || '').trim();
    const campusId = String(b.campusId || '').trim();
    const lotNo = String(b.lotNo || '').trim();
    const productionDate = String(b.productionDate || '').trim();
    const expireDate = String(b.expireDate || '').trim();
    const qty = parseInt(b.qty, 10);
    if (!productId || !campusId || !lotNo || !expireDate) return fail(res, '请完整填写商品、院区、批号与有效期');
    if (!Number.isInteger(qty) || qty < 0) return fail(res, '批次数量必须为非负整数');
    const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(productId, req.tid);
    if (!p) return fail(res, '商品不存在', 404);
    const id = genId('lot_');
    const expired = Date.parse(expireDate) < Date.now();
    const status = expired ? 'locked' : 'active';
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO inventory_lots (id,tenant_id,campus_id,product_id,lot_no,production_date,expire_date,qty,locked_qty,status,created_at)
         VALUES (?,?,?,?,?,?,?,?,0,?,?)`
      ).run(id, req.tid, campusId, productId, lotNo, productionDate, expireDate, qty, status, fmt(new Date()));
      if (b.syncInventory && qty > 0 && !expired) {
        invRestock(req.tid, campusId, productId, p.merchant_id, qty, req.user.name || 'system', `批次入库 ${lotNo}`);
      }
    });
    tx();
    recordAudit(req, 'inventory_lot_add', 'inventory_lot', id, `新增批次 ${lotNo}（${p.name}，效期 ${expireDate}，数量 ${qty}）`);
    ok(res, { id, status });
  });

  app.patch('/api/v1/inventory/lots/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM inventory_lots WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '批次不存在', 404);
    const b = req.body || {};
    const status = ['active', 'locked', 'depleted'].includes(b.status) ? b.status : row.status;
    const qty = b.qty !== undefined ? parseInt(b.qty, 10) : row.qty;
    if (!Number.isInteger(qty) || qty < 0) return fail(res, '数量必须为非负整数');
    db.prepare('UPDATE inventory_lots SET status=?, qty=? WHERE id=?').run(status, qty, row.id);
    recordAudit(req, 'inventory_lot_update', 'inventory_lot', row.id, `批次 ${row.lot_no} 状态→${status}，数量→${qty}`);
    ok(res, { id: row.id, status, qty });
  });

  app.get('/api/v1/inventory/expiry-alerts', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'l');
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT l.*, p.name product_name, p.sku, c.name campus_name
         FROM inventory_lots l
         LEFT JOIN products p ON p.id=l.product_id
         LEFT JOIN campuses c ON c.id=l.campus_id
         WHERE l.qty > 0 ${tc.sql}
         ORDER BY l.expire_date ASC`
      )
      .all(...tc.args)
      .map(r => {
        const expMs = Date.parse(r.expire_date);
        const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - now) / 86400000) : 9999;
        return { ...camel(r), daysLeft, expired: daysLeft < 0, nearExpiry: daysLeft >= 0 && daysLeft <= 90 };
      })
      .filter(r => r.daysLeft <= 90);
    ok(res, rows);
  });

  // ---- 5. 资质过期自动下架扫描（FR-GDS-009 / FR-GDS-010） ----
  app.post('/api/v1/compliance/scan-expired', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const today = fmt(new Date()).slice(0, 10);
    const expired = db
      .prepare(`SELECT * FROM products WHERE status='on_sale' AND cert_expire_at != '' AND cert_expire_at < ? ${tc.sql}`)
      .all(today, ...tc.args);
    const tx = db.transaction(() => {
      const upd = db.prepare(`UPDATE products SET status='off_shelf', off_shelf_reason=? WHERE id=?`);
      expired.forEach(p => {
        upd.run(`资质证照已于 ${p.cert_expire_at} 过期，系统自动下架`, p.id);
      });
    });
    tx();
    if (expired.length) {
      recordAudit(req, 'cert_expired_auto_offshelf', 'product', req.tid, `自动下架 ${expired.length} 件资质过期商品`);
    }
    ok(res, { offShelfCount: expired.length, items: expired.map(p => ({ id: p.id, sku: p.sku, name: p.name, certExpireAt: p.cert_expire_at })) });
  });

  // ---- 6. 正式入库单据与冲红（FR-INV-006：提交后不可修改，仅可冲红） ----
  app.get('/api/v1/inbound-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'io');
    const rows = db
      .prepare(
        `SELECT io.*, c.name campus_name, sup.name supplier_name
         FROM inbound_orders io
         LEFT JOIN campuses c ON c.id=io.campus_id
         LEFT JOIN suppliers sup ON sup.id=io.supplier_id
         WHERE 1=1 ${tc.sql} ORDER BY io.created_at DESC LIMIT 100`
      )
      .all(...tc.args)
      .map(r => {
        let items = [];
        try { items = JSON.parse(r.items_json || '[]'); } catch {}
        return { ...camel(r), totalCost: Number(r.total_cost || 0), items };
      });
    ok(res, rows);
  });

  app.post('/api/v1/inbound-orders', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const campusId = String(b.campusId || '').trim();
    const items = Array.isArray(b.items) ? b.items : [];
    if (!campusId || !items.length) return fail(res, '请选择入库院区并至少添加一条商品明细');
    let totalQty = 0;
    let totalCost = 0;
    const normalized = [];
    for (const it of items) {
      const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(it.productId, req.tid);
      if (!p) return fail(res, `商品不存在：${it.productId}`, 404);
      const qty = parseInt(it.qty, 10);
      const unitCost = Math.max(0, Number(it.unitCost || p.cost_price || 0) || 0);
      if (!Number.isInteger(qty) || qty <= 0) return fail(res, `商品「${p.name}」入库数量须为正整数`);
      totalQty += qty;
      totalCost += qty * unitCost;
      normalized.push({
        productId: p.id,
        sku: p.sku,
        name: p.name,
        qty,
        unitCost,
        lotNo: String(it.lotNo || '').trim(),
        expireDate: String(it.expireDate || '').trim()
      });
    }
    const id = genId('inb_');
    const now = fmt(new Date());
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO inbound_orders
         (id,tenant_id,campus_id,supplier_id,inbound_type,items_json,total_qty,total_cost,status,operator,note,created_at)
         VALUES (?,?,?,?,?,?,?,?,'confirmed',?,?,?)`
      ).run(
        id, req.tid, campusId, String(b.supplierId || ''), String(b.inboundType || 'purchase'),
        JSON.stringify(normalized), totalQty, Math.round(totalCost * 100) / 100,
        req.user.name || 'system', String(b.note || ''), now
      );
      for (const it of normalized) {
        const p = db.prepare('SELECT merchant_id FROM products WHERE id=?').get(it.productId);
        invRestock(req.tid, campusId, it.productId, p?.merchant_id || '', it.qty, req.user.name || 'system', `入库单 ${id}`);
        if (it.lotNo && it.expireDate) {
          db.prepare(
            `INSERT INTO inventory_lots (id,tenant_id,campus_id,product_id,lot_no,expire_date,qty,locked_qty,status,created_at)
             VALUES (?,?,?,?,?,?,?,0,'active',?)`
          ).run(genId('lot_'), req.tid, campusId, it.productId, it.lotNo, it.expireDate, it.qty, now);
        }
      }
    });
    tx();
    recordAudit(req, 'inbound_order_create', 'inbound_order', id, `确认入库单 ${id}（共 ${totalQty} 件，进价总额 ¥${totalCost.toFixed(2)}）`);
    ok(res, { id, totalQty, totalCost: Math.round(totalCost * 100) / 100 });
  });

  app.post('/api/v1/inbound-orders/:id/reverse', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM inbound_orders WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '入库单不存在', 404);
    if (row.status === 'reversed') return fail(res, '该入库单已冲红，不可重复操作');
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return fail(res, '冲红必须填写原因');
    let items = [];
    try { items = JSON.parse(row.items_json || '[]'); } catch {}
    const now = fmt(new Date());
    const tx = db.transaction(() => {
      for (const it of items) {
        db.prepare('UPDATE products SET stock=MAX(0,stock-?) WHERE id=?').run(it.qty, it.productId);
        db.prepare('UPDATE inventory SET total_qty=MAX(0,total_qty-?), updated_at=? WHERE tenant_id=? AND campus_id=? AND product_id=?').run(
          it.qty, now, row.tenant_id, row.campus_id, it.productId
        );
      }
      db.prepare(`UPDATE inbound_orders SET status='reversed', reversed_by=?, reversed_at=?, reverse_reason=? WHERE id=?`).run(
        req.user.name || 'system', now, reason, row.id
      );
    });
    tx();
    recordAudit(req, 'inbound_order_reverse', 'inbound_order', row.id, `冲红入库单 ${row.id}：${reason}`);
    ok(res, { id: row.id, status: 'reversed' });
  });
};