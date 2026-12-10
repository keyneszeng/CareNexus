'use strict';
/**
 * 商品与库存领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function productRoutes(app, ctx) {
  const {
    db,
    fmt,
    crypto,
    fs,
    path,
    UPLOAD_DIR,
    R,
    MANAGERS,
    ok,
    fail,
    hasPerm,
    auth,
    requireRole,
    tenant,
    scopeOf,
    tenantClause,
    genId,
    recordAudit,
    invRow,
    invAvailable,
    invEnsure,
    writeStockLog,
    invRestock,
    jsonArray,
    deliveryModeLabel,
    normalizeDeliveryModes,
    camel,
    scopedProducts
  } = ctx;

  // ================= 商品与库存 =================
  // 商品范围条件片段（别名 p），供列表与看板复用

  function withListings(products) {
    return products.map(p => ({
      ...camel(p),
      price: Number(p.price),
      deliveryModes: normalizeDeliveryModes(p.delivery_modes),
      listings: db
        .prepare(
          `SELECT pl.campus_id campusId, pl.department_id departmentId,
                  COALESCE(c.name,'') campusName, COALESCE(d.name,'') departmentName
           FROM product_listings pl
           LEFT JOIN campuses c ON c.id=pl.campus_id
           LEFT JOIN departments d ON d.id=pl.department_id
           WHERE pl.product_id=?`
        )
        .all(p.id)
    }));
  }

  // 商品图上传：base64 直传，避免引入额外依赖；格式与大小双重校验
  app.post('/api/v1/upload/image', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (
      (req.user.role === R.HOSPITAL || req.user.role === R.OPS) &&
      !hasPerm(req.user, 'products', 'write') &&
      !hasPerm(req.user, 'config', 'write')
    ) {
      return fail(res, '该模块写权限未下发（products / config）', 403);
    }
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const data = String(req.body?.data || '');
    const m = data.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([\s\S]+)$/i);
    if (!m) return fail(res, '仅支持 JPG / PNG / WebP / GIF 图片');
    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return fail(res, '图片内容为空');
    if (buf.length > 2 * 1024 * 1024) return fail(res, '图片不能超过 2MB');
    const magicOk =
      ext === 'jpg'
        ? buf[0] === 0xff && buf[1] === 0xd8
        : ext === 'png'
          ? buf.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : ext === 'gif'
            ? buf.slice(0, 4).toString() === 'GIF8'
            : buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
    if (!magicOk) return fail(res, '图片内容与声明格式不符');
    const file = `${req.tid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
    recordAudit(req, 'image_upload', 'tenant', req.tid, `上传商品图片 ${file}（${buf.length} 字节）`);
    // 返回完整 URL，小程序 image 组件不能直接用相对路径
    const baseUrl = (req.protocol || 'http') + '://' + (req.get('host') || '127.0.0.1:8090');
    ok(res, { url: baseUrl + '/uploads/' + file, size: buf.length });
  });

  app.get('/api/v1/products', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const { sql, args } = scopedProducts(req);
    const q = String(req.query.keyword || '')
      .trim()
      .toLowerCase();
    const status = req.query.status;
    let list = db.prepare(sql + ' ORDER BY created_at DESC').all(...args);
    if (q)
      list = list.filter(
        p => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q)
      );
    if (status) list = list.filter(p => p.status === status);
    ok(res, withListings(list));
  });

  app.post('/api/v1/products', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim(),
      sku = String(b.sku || '').trim();
    if (!name || !sku) return fail(res, '请填写商品名称与 SKU');
    const fwHits = db
      .prepare('SELECT word FROM forbidden_words WHERE tenant_id=?')
      .all(req.tid)
      .filter(w => w.word && `${name} ${b.spec || ''}`.includes(w.word));
    if (fwHits.length) return fail(res, `商品标题或规格命中医疗禁用词：${fwHits.map(h => h.word).join('、')}`);
    if (db.prepare('SELECT 1 FROM products WHERE tenant_id=? AND sku=?').get(req.tid, sku)) return fail(res, '该租户下 SKU 已存在');
    const barcode = String(b.barcode || '').trim();
    if (barcode && db.prepare('SELECT 1 FROM products WHERE tenant_id=? AND barcode=?').get(req.tid, barcode)) {
      return fail(res, `条码「${barcode}」在当前租户下已存在，请核对（FR-INV-007）`);
    }
    const price = Number(b.price),
      stock = parseInt(b.stock, 10);
    if (!Number.isFinite(price) || price < 0) return fail(res, '单价必须是非负数字');
    if (!Number.isInteger(stock) || stock < 0) return fail(res, '初始库存必须是非负整数');
    // 分类绑定合规资质：必填证照未填不允许上架（评审文档 7.2 ②）
    const categoryId = String(b.categoryId || '');
    const cat = categoryId ? db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(categoryId, req.tid) : null;
    if (categoryId && !cat) return fail(res, '商品类目不存在', 404);
    if (cat && cat.type === 'navigation') return fail(res, '科室导航不是商品类目，不能上架商品');
    const requiredCerts = cat ? jsonArray(cat.required_certs) : [];
    const qualificationNo = String(b.qualificationNo || '').trim();
    if (requiredCerts.length && !qualificationNo) return fail(res, `该类目需填写资质证照编号：${requiredCerts.join('、')}`);
    const goodsType = cat ? cat.type : 'goods';
    // 配送标签：上架时必须至少支持一种，非法值一律拒绝
    const deliveryModes = normalizeDeliveryModes(b.deliveryModes, []);
    if (!deliveryModes.length) return fail(res, '请至少选择一种配送标签（配送到病床/快递到家/到店自取）');
    // 服务类商品无库存，按名额/次数控制
    const finalStock = goodsType === 'service' ? 0 : stock;
    const listings = Array.isArray(b.listings) ? b.listings : [];
    const sc = scopeOf(req);
    if (sc && listings.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
    for (const l of listings) {
      const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, req.tid);
      if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
      // 院感限制：类目标记禁入 ICU / 隔离 / 新生儿病区时，上架直接拦截（评审文档 9.3）
      const forbidden = cat ? jsonArray(cat.infection_control) : [];
      const blocked = forbidden.some(
        k => (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal')
      );
      if (blocked) {
        return fail(res, `【${cat.name}】受院感限制，不可上架至【${d.name}】`);
      }
    }
    const id = genId('p_');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO products
      (id,tenant_id,sku,name,category,spec,price,cost_price,initial_stock,stock,sold_count,status,category_id,goods_type,qualification_no,cert_expire_at,barcode,image_url,delivery_modes)
      VALUES (?,?,?,?,?,?,?,?,?,?,0,'on_sale',?,?,?,?,?,?,?)`
      ).run(
        id,
        req.tid,
        sku,
        name,
        cat ? cat.name : String(b.category || ''),
        String(b.spec || ''),
        price,
        Number(b.costPrice || 0) || 0,
        finalStock,
        finalStock,
        cat ? cat.id : '',
        goodsType,
        qualificationNo,
        String(b.certExpireAt || ''),
        String(b.barcode || ''),
        String(b.imageUrl || ''),
        JSON.stringify(deliveryModes)
      );
      const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
      listings.forEach(l => ins.run(req.tid, id, l.campusId, l.departmentId));
      // FR-INV-001：新建商品即为每个上架院区建立独立库存账
      const camps = [...new Set(listings.map(l => l.campusId))];
      if (!camps.length) {
        const c = db.prepare('SELECT id FROM campuses WHERE tenant_id=? ORDER BY sort LIMIT 1').get(req.tid);
        if (c) camps.push(c.id);
      }
      const invIns = db.prepare(`INSERT OR IGNORE INTO inventory
      (tenant_id,campus_id,merchant_id,warehouse_code,product_id,total_qty,locked_qty,sold_qty,safety_qty)
      VALUES (?,?,?,?,?,?,0,0,0)`);
      camps.forEach(cid => invIns.run(req.tid, cid, '', 'MAIN', id, finalStock));
    });
    tx();
    ok(res, { id });
  });

  app.patch('/api/v1/products/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
    const sc = scopeOf(req);
    if (
      sc &&
      !db
        .prepare(
          `SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',') || "''"})`
        )
        .get(p.id, ...sc.departmentIds)
    ) {
      return fail(res, '无权限操作该商品', 403);
    }
    const b = req.body || {};
    const deliveryModes =
      b.deliveryModes !== undefined ? normalizeDeliveryModes(b.deliveryModes, []) : normalizeDeliveryModes(p.delivery_modes);
    if (!deliveryModes.length) return fail(res, '请至少选择一种配送标签（配送到病床/快递到家/到店自取）');
    const price = b.price === undefined ? Number(p.price) : Number(b.price);
    const stock = b.stock === undefined ? p.stock : parseInt(b.stock, 10);
    if (!Number.isFinite(price) || price < 0) return fail(res, '单价必须是非负数字');
    if (!Number.isInteger(stock) || stock < 0) return fail(res, '库存必须是非负整数');
    const status = b.status && ['on_sale', 'off_shelf'].includes(b.status) ? b.status : p.status;
    const categoryId = b.categoryId !== undefined ? String(b.categoryId) : p.category_id;
    const qualificationNo = b.qualificationNo !== undefined ? String(b.qualificationNo) : p.qualification_no;
    const cat = categoryId ? db.prepare('SELECT * FROM categories WHERE id=? AND tenant_id=?').get(categoryId, p.tenant_id) : null;
    if (categoryId && !cat) return fail(res, '商品类目不存在', 404);
    const requiredCerts = cat ? jsonArray(cat.required_certs) : [];
    // 资质只在上架 / 换类目 / 改资质本身时强校验；单纯改图片、价格、库存不应被历史缺证阻塞
    const certRelevant =
      (b.status === 'on_sale' && p.status !== 'on_sale') ||
      (b.categoryId !== undefined && String(b.categoryId) !== p.category_id) ||
      b.qualificationNo !== undefined;
    if (requiredCerts.length && !qualificationNo && certRelevant) return fail(res, `该类目需填写资质证照编号：${requiredCerts.join('、')}`);
    // 商品编辑改库存：先校验不能低于已预占，再同步三维库存账（否则下单仍按旧账）
    let stockSync = null;
    if (b.stock !== undefined && Number(stock) !== Number(p.stock) && p.goods_type !== 'service') {
      const campusId =
        db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? ORDER BY campus_id LIMIT 1').get(p.id)?.campus_id ||
        db.prepare('SELECT id FROM campuses WHERE tenant_id=? ORDER BY sort LIMIT 1').get(p.tenant_id)?.id ||
        '';
      if (campusId) {
        const r = invEnsure(p.tenant_id, campusId, p.id, p.merchant_id);
        if (Number(stock) < Number(r.locked_qty)) return fail(res, `库存不能低于已预占的 ${r.locked_qty} 件`);
        stockSync = { campusId, inv: r };
      }
    }
    const nextName = b.name ? String(b.name).trim() : p.name;
    const nextSpec = b.spec !== undefined ? String(b.spec) : p.spec;
    const patchFwHits = db
      .prepare('SELECT word FROM forbidden_words WHERE tenant_id=?')
      .all(p.tenant_id)
      .filter(w => w.word && `${nextName} ${nextSpec}`.includes(w.word));
    if (patchFwHits.length) return fail(res, `商品标题或规格命中医疗禁用词：${patchFwHits.map(h => h.word).join('、')}`);
    db.prepare(
      'UPDATE products SET name=?,category=?,spec=?,price=?,cost_price=?,stock=?,status=?,category_id=?,qualification_no=?,cert_expire_at=?,barcode=?,off_shelf_reason=?,image_url=?,delivery_modes=? WHERE id=?'
    ).run(
      nextName,
      b.category !== undefined ? String(b.category) : cat ? cat.name : p.category,
      nextSpec,
      price,
      b.costPrice !== undefined ? Number(b.costPrice) || 0 : Number(p.cost_price || 0),
      stock,
      status,
      categoryId,
      qualificationNo,
      b.certExpireAt !== undefined ? String(b.certExpireAt) : p.cert_expire_at || '',
      b.barcode !== undefined ? String(b.barcode) : p.barcode || '',
      b.offShelfReason !== undefined ? String(b.offShelfReason) : p.off_shelf_reason || '',
      b.imageUrl !== undefined ? String(b.imageUrl) : p.image_url,
      JSON.stringify(deliveryModes),
      p.id
    );
    if (stockSync) {
      // products.stock 语义为「未售出总量」，inventory.total = 已售 + 未售出
      const nextTotal = Number(stockSync.inv.sold_qty) + Number(stock);
      db.prepare('UPDATE inventory SET total_qty=?,updated_at=? WHERE id=?').run(nextTotal, fmt(new Date()), stockSync.inv.id);
      writeStockLog(
        p.tenant_id,
        p.id,
        nextTotal - Number(stockSync.inv.total_qty),
        invAvailable(invRow(p.tenant_id, stockSync.campusId, p.id, p.merchant_id)),
        req.user.name || 'system',
        '商品编辑调整库存',
        'manual_adjust',
        p.id
      );
      recordAudit(req, 'product_stock_adjust', 'product', p.id, `库存 ${p.stock} → ${stock}（院区 ${stockSync.campusId}）`, {
        before: { stock: Number(p.stock) },
        after: { stock: Number(stock) }
      });
    }
    if (b.deliveryModes !== undefined) {
      const before = normalizeDeliveryModes(p.delivery_modes);
      if (JSON.stringify(before) !== JSON.stringify(deliveryModes)) {
        recordAudit(
          req,
          'product_delivery_modes_update',
          'product',
          p.id,
          `配送标签 ${before.map(deliveryModeLabel).join('/')} → ${deliveryModes.map(deliveryModeLabel).join('/')}`,
          { before: { deliveryModes: before }, after: { deliveryModes } }
        );
      }
    }
    if (b.price !== undefined && Number(b.price) !== Number(p.price)) {
      recordAudit(req, 'product_price_update', 'product', p.id, `单价 ${Number(p.price).toFixed(2)} → ${price.toFixed(2)}`, {
        before: { price: Number(p.price) },
        after: { price }
      });
    }
    if (b.status !== undefined && status !== p.status) {
      recordAudit(req, 'product_status_update', 'product', p.id, `上架状态 ${p.status} → ${status}`, {
        before: { status: p.status },
        after: { status }
      });
    }
    ok(res, { id: p.id });
  });

  app.post('/api/v1/products/:id/restock', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
    const sc = scopeOf(req);
    if (
      sc &&
      (!sc.departmentIds.length ||
        !db
          .prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})`)
          .get(p.id, ...sc.departmentIds))
    ) {
      return fail(res, '无权限操作该商品', 403);
    }
    const qty = parseInt(req.body?.qty, 10);
    if (!Number.isInteger(qty) || qty <= 0) return fail(res, '补货数量必须为正整数');
    const note = String(req.body?.note || '').trim() || '常规入库';
    const campusId =
      String(req.body?.campusId || '') ||
      db.prepare('SELECT campus_id FROM product_listings WHERE product_id=? LIMIT 1').get(p.id)?.campus_id ||
      '';
    if (!campusId) return fail(res, '请先为商品配置上架院区');
    // FR-INV-001/003：补货写入院区维度账，并留痕操作人与备注
    invRestock(p.tenant_id, campusId, p.id, p.merchant_id, qty, req.user.name || '系统', note);
    const after = db.prepare('SELECT stock FROM products WHERE id=?').get(p.id).stock;
    ok(res, { id: p.id, campusId, stock: after });
  });

  app.get('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
    const sc = scopeOf(req);
    if (
      sc &&
      (!sc.departmentIds.length ||
        !db
          .prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})`)
          .get(p.id, ...sc.departmentIds))
    ) {
      return fail(res, '无权限查看该商品', 403);
    }
    ok(res, db.prepare('SELECT campus_id campusId, department_id departmentId FROM product_listings WHERE product_id=?').all(p.id));
  });

  app.put('/api/v1/products/:id/listings', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
    const pairs = Array.isArray(req.body?.listings) ? req.body.listings : [];
    const cat = p.category_id ? db.prepare('SELECT * FROM categories WHERE id=?').get(p.category_id) : null;
    const forbidden = cat ? jsonArray(cat.infection_control) : [];
    for (const l of pairs) {
      const d = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(l.departmentId, p.tenant_id);
      if (!d || d.campus_id !== l.campusId) return fail(res, '上架病区无效');
      const blocked = forbidden.some(
        k => (!!d.is_icu && k === 'icu') || (!!d.is_isolation && k === 'isolation') || (/新生儿/.test(d.name) && k === 'neonatal')
      );
      if (blocked) {
        return fail(res, `【${cat.name}】受院感限制，不可上架至【${d.name}】`);
      }
    }
    const sc = scopeOf(req);
    if (sc && pairs.some(l => !sc.departmentIds.includes(l.departmentId))) return fail(res, '只能上架自己管辖的病区', 403);
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM product_listings WHERE product_id=?').run(p.id);
      const ins = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
      pairs.forEach(l => ins.run(p.tenant_id, p.id, l.campusId, l.departmentId));
      if (p.goods_type !== 'service') {
        const camps = [...new Set(pairs.map(l => l.campusId))];
        camps.forEach(cid => invEnsure(p.tenant_id, cid, p.id, p.merchant_id));
      }
    });
    tx();
    ok(res, { id: p.id, count: pairs.length });
  });

  app.get('/api/v1/stock-logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    let sql = `SELECT * FROM stock_logs WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    const sc = scopeOf(req);
    if (sc) {
      if (!sc.departmentIds.length) return ok(res, []);
      const ph = sc.departmentIds.map(() => '?').join(',');
      sql += ` AND product_id IN (SELECT product_id FROM product_listings WHERE department_id IN (${ph}))`;
      args.push(...sc.departmentIds);
    }
    ok(
      res,
      db
        .prepare(sql + ' ORDER BY time DESC LIMIT 200')
        .all(...args)
        .map(camel)
    );
  });

  // 已下架商品允许删除（保留历史订单快照，清理上架关系与库存台账）
  app.delete('/api/v1/products/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
    if (!p || (req.tid !== 'ALL' && p.tenant_id !== req.tid)) return fail(res, '商品不存在', 404);
    if (p.status !== 'off_shelf') {
      return fail(res, '仅允许删除已下架的商品，请先下架后再删除', 400);
    }
    const sc = scopeOf(req);
    if (sc) {
      const listings = db.prepare('SELECT department_id FROM product_listings WHERE product_id=?').all(p.id);
      if (listings.length > 0 && listings.some(l => !sc.departmentIds.includes(l.department_id))) {
        return fail(res, '无权限删除包含非管辖病区的商品', 403);
      }
      if (listings.length === 0 && !sc.departmentIds.length) {
        return fail(res, '无权限删除该商品', 403);
      }
    }
    const activeOrder = db
      .prepare(
        `SELECT o.id FROM order_items oi JOIN orders o ON o.id=oi.order_id
         WHERE oi.product_id=? AND o.status NOT IN ('completed','cancelled') LIMIT 1`
      )
      .get(p.id);
    if (activeOrder) {
      return fail(res, `该商品存在进行中的订单（${activeOrder.id}），履约完成后方可删除`, 409);
    }
    const locked = db.prepare('SELECT SUM(locked_qty) s FROM inventory WHERE product_id=?').get(p.id);
    if ((Number(locked?.s) || 0) > 0) {
      return fail(res, '该商品仍有预占库存未释放，暂不可删除', 409);
    }
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM product_listings WHERE product_id=?').run(p.id);
      db.prepare('DELETE FROM inventory WHERE product_id=?').run(p.id);
      try {
        db.prepare('DELETE FROM inventory_lots WHERE product_id=?').run(p.id);
      } catch {}
      db.prepare('DELETE FROM products WHERE id=?').run(p.id);
    });
    tx();
    recordAudit(req, 'product_delete', 'product', p.id, `删除已下架商品「${p.name}」（SKU: ${p.sku}）`, {
      before: { id: p.id, sku: p.sku, name: p.name, status: p.status, price: Number(p.price) }
    });
    ok(res, { id: p.id, deleted: true });
  });

  // FR-INV-007：条码扫码识别商品（入库/拣货/盘点扫码核对）
  app.get('/api/v1/products/scan', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const code = String(req.query.barcode || req.query.code || '').trim();
    if (!code) return fail(res, '请提供条码或 SKU');
    const tc = tenantClause(req.tid);
    const p = db.prepare(`SELECT * FROM products WHERE (barcode=? OR sku=?) ${tc.sql} LIMIT 1`).get(code, code, ...tc.args);
    if (!p) return fail(res, `未找到条码/SKU「${code}」对应的商品`, 404);
    ok(res, withListings([p])[0]);
  });
};
