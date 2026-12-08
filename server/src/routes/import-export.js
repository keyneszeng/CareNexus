'use strict';
/**
 * PRD v1.3 批量导入与数据导出（上线前置条件：4.13 FR-IMP-001~007 / FR-EXP-001）
 * - 4 类带版本号 CSV 模板下载（商品、库存、科室、员工）
 * - 预校验（不写库，返回逐行错误报告）
 * - 幂等提交（导入商品默认进入 pending_review 待审核，不直接上架）
 * - 带明文水印的按权限范围导出 + 导入导出审计日志
 */
module.exports = function importExportRoutes(app, ctx) {
  const {
    db,
    fmt,
    hashPassword,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    tenantClause,
    genId,
    recordAudit,
    invEnsure,
    writeStockLog,
    orderScopeSql,
    returnScopeSql,
    scopedProducts,
    camel
  } = ctx;

  const TEMPLATES = {
    products: {
      version: 'v1.3',
      headers: ['sku', 'name', 'category', 'spec', 'price', 'cost_price', 'stock', 'qualification_no', 'cert_expire_at', 'barcode'],
      sample: ['SKU-IMP-001', '医用护理垫(60x90cm)', '护理用品', '10片/包', '28.00', '16.50', '100', '京械注准2024001', '2028-12-31', '6901234567890']
    },
    inventory: {
      version: 'v1.3',
      headers: ['sku', 'campus_id', 'qty', 'safety_qty', 'lot_no', 'expire_date'],
      sample: ['SKU-001', 'c_01', '50', '10', 'LOT20261201', '2028-06-30']
    },
    departments: {
      version: 'v1.3',
      headers: ['campus_id', 'name', 'code', 'building', 'floor', 'bed_count', 'nurse_phone'],
      sample: ['c_01', '骨科二病区', 'GK02', '外科楼', '6F', '48', '010-88886666']
    },
    staff: {
      version: 'v1.3',
      headers: ['phone', 'name', 'role', 'status'],
      sample: ['13910009901', '王护理运营', 'ops_admin', 'active']
    }
  };

  function parseCsv(csvText) {
    const raw = String(csvText || '').replace(/^\uFEFF/, '').trim();
    if (!raw) return { headers: [], rows: [] };
    const lines = raw
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#'));
    if (!lines.length) return { headers: [], rows: [] };
    const splitLine = line => {
      const cells = [];
      let cur = '';
      let inQuote = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuote && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuote = !inQuote;
          }
        } else if (ch === ',' && !inQuote) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    };
    const headers = splitLine(lines[0]).map(h => h.trim());
    const rows = lines.slice(1).map((line, idx) => {
      const vals = splitLine(line);
      const obj = { _row: idx + 2 };
      headers.forEach((h, i) => {
        obj[h] = vals[i] !== undefined ? vals[i] : '';
      });
      return obj;
    });
    return { headers, rows };
  }

  function csvEscape(v) {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function validateRows(tid, target, rows) {
    const errors = [];
    const valid = [];
    const fwList =
      target === 'products' ? db.prepare('SELECT word FROM forbidden_words WHERE tenant_id=?').all(tid).map(r => r.word) : [];

    for (const r of rows) {
      const rowErrs = [];
      if (target === 'products') {
        if (!r.sku) rowErrs.push({ row: r._row, field: 'sku', message: 'SKU 不能为空' });
        if (!r.name) rowErrs.push({ row: r._row, field: 'name', message: '商品名称不能为空' });
        const price = Number(r.price);
        if (!Number.isFinite(price) || price < 0) rowErrs.push({ row: r._row, field: 'price', message: '单价必须为非负数字' });
        const stock = parseInt(r.stock || '0', 10);
        if (!Number.isInteger(stock) || stock < 0) rowErrs.push({ row: r._row, field: 'stock', message: '库存必须为非负整数' });
        const hit = fwList.find(w => w && (`${r.name} ${r.spec || ''}`).includes(w));
        if (hit) rowErrs.push({ row: r._row, field: 'name', message: `命中医疗禁用词「${hit}」` });
      } else if (target === 'inventory') {
        if (!r.sku) rowErrs.push({ row: r._row, field: 'sku', message: 'SKU 不能为空' });
        else if (!db.prepare('SELECT id FROM products WHERE tenant_id=? AND sku=?').get(tid, r.sku)) {
          rowErrs.push({ row: r._row, field: 'sku', message: `未找到 SKU「${r.sku}」` });
        }
        if (!r.campus_id) rowErrs.push({ row: r._row, field: 'campus_id', message: '院区 ID 不能为空' });
        else if (!db.prepare('SELECT id FROM campuses WHERE tenant_id=? AND id=?').get(tid, r.campus_id)) {
          rowErrs.push({ row: r._row, field: 'campus_id', message: `院区「${r.campus_id}」不存在` });
        }
        const qty = parseInt(r.qty, 10);
        if (!Number.isInteger(qty) || qty < 0) rowErrs.push({ row: r._row, field: 'qty', message: '补货数量必须为非负整数' });
      } else if (target === 'departments') {
        if (!r.campus_id) rowErrs.push({ row: r._row, field: 'campus_id', message: '院区 ID 不能为空' });
        else if (!db.prepare('SELECT id FROM campuses WHERE tenant_id=? AND id=?').get(tid, r.campus_id)) {
          rowErrs.push({ row: r._row, field: 'campus_id', message: `院区「${r.campus_id}」不存在` });
        }
        if (!r.name) rowErrs.push({ row: r._row, field: 'name', message: '科室/病区名称不能为空' });
      } else if (target === 'staff') {
        if (!/^1\d{10}$/.test(String(r.phone || ''))) rowErrs.push({ row: r._row, field: 'phone', message: '手机号格式需为 11 位数字' });
        if (!r.name) rowErrs.push({ row: r._row, field: 'name', message: '姓名不能为空' });
        if (!['hospital_admin', 'ops_admin', 'rider'].includes(r.role)) {
          rowErrs.push({ row: r._row, field: 'role', message: '角色仅支持 hospital_admin / ops_admin / rider' });
        }
      }
      if (rowErrs.length) errors.push(...rowErrs);
      else valid.push(r);
    }
    return { valid, errors };
  }

  // ---- 1. 带版本号 CSV 模板下载（FR-IMP-001） ----
  app.get('/api/v1/import-export/templates/:target', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const target = String(req.params.target || '');
    const tpl = TEMPLATES[target];
    if (!tpl) return fail(res, '不支持的模板类型（products/inventory/departments/staff）', 404);
    const csv = [
      `# CareNexus Import Template | target=${target} | template_version=${tpl.version}`,
      tpl.headers.join(','),
      tpl.sample.map(csvEscape).join(',')
    ].join('\n');
    ok(res, {
      target,
      version: tpl.version,
      filename: `carenexus_${target}_template_${tpl.version}.csv`,
      headers: tpl.headers,
      csv
    });
  });

  // ---- 2. 导入预校验（FR-IMP-002：不写库，返回逐行错误报告） ----
  app.post('/api/v1/import-export/precheck', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const target = String(req.body?.target || '');
    if (!TEMPLATES[target]) return fail(res, '不支持的导入类型');
    const { headers, rows } = parseCsv(req.body?.csvText || '');
    if (!headers.length || !rows.length) return fail(res, 'CSV 内容为空或缺少数据行');
    const { valid, errors } = validateRows(req.tid, target, rows);
    ok(res, {
      target,
      totalRows: rows.length,
      validRows: valid.length,
      errorRows: rows.length - valid.length,
      errors,
      preview: valid.slice(0, 20)
    });
  });

  // ---- 3. 幂等批量提交（FR-IMP-003~004：商品导入默认 pending_review，不直接上架） ----
  app.post('/api/v1/import-export/commit', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const target = String(req.body?.target || '');
    const filename = String(req.body?.filename || `${target}_import.csv`);
    if (!TEMPLATES[target]) return fail(res, '不支持的导入类型');
    const { rows } = parseCsv(req.body?.csvText || '');
    if (!rows.length) return fail(res, 'CSV 数据为空');
    const { valid, errors } = validateRows(req.tid, target, rows);
    if (!valid.length) return fail(res, '无通过校验的有效行，请先修正错误');

    let inserted = 0;
    let updated = 0;
    const now = fmt(new Date());
    const tx = db.transaction(() => {
      for (const r of valid) {
        if (target === 'products') {
          const existing = db.prepare('SELECT id FROM products WHERE tenant_id=? AND sku=?').get(req.tid, r.sku);
          const price = Number(r.price);
          const costPrice = Number(r.cost_price || 0);
          const stock = parseInt(r.stock || '0', 10);
          if (existing) {
            db.prepare(
              `UPDATE products SET name=?, category=?, spec=?, price=?, cost_price=?, qualification_no=?, cert_expire_at=?, barcode=? WHERE id=?`
            ).run(
              r.name,
              r.category || '',
              r.spec || '',
              price,
              costPrice,
              r.qualification_no || '',
              r.cert_expire_at || '',
              r.barcode || '',
              existing.id
            );
            updated++;
          } else {
            const pid = genId('p_');
            db.prepare(
              `INSERT INTO products
              (id,tenant_id,sku,name,category,spec,price,cost_price,initial_stock,stock,sold_count,status,goods_type,qualification_no,cert_expire_at,barcode,review_status,submitted_by,delivery_modes)
              VALUES (?,?,?,?,?,?,?,?,?,?,0,'off_shelf','goods',?,?,?,'pending_review',?,'["bed","pickup"]')`
            ).run(
              pid,
              req.tid,
              r.sku,
              r.name,
              r.category || '',
              r.spec || '',
              price,
              costPrice,
              stock,
              stock,
              r.qualification_no || '',
              r.cert_expire_at || '',
              r.barcode || '',
              req.user.id
            );
            inserted++;
          }
        } else if (target === 'inventory') {
          const p = db.prepare('SELECT * FROM products WHERE tenant_id=? AND sku=?').get(req.tid, r.sku);
          const qty = parseInt(r.qty, 10);
          const safety = parseInt(r.safety_qty || '0', 10);
          const inv = invEnsure(req.tid, r.campus_id, p.id, p.merchant_id);
          db.prepare('UPDATE inventory SET total_qty=total_qty+?, safety_qty=?, updated_at=? WHERE id=?').run(qty, safety, now, inv.id);
          db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(qty, p.id);
          writeStockLog(req.tid, p.id, qty, p.stock + qty, req.user.name || 'system', `批量导入入库（${filename}）`, 'import', p.id);
          if (r.lot_no && r.expire_date) {
            db.prepare(
              `INSERT INTO inventory_lots (id,tenant_id,campus_id,product_id,lot_no,expire_date,qty,locked_qty,status,created_at)
               VALUES (?,?,?,?,?,?,?,0,'active',?)`
            ).run(genId('lot_'), req.tid, r.campus_id, p.id, r.lot_no, r.expire_date, qty, now);
          }
          updated++;
        } else if (target === 'departments') {
          const ex = db
            .prepare('SELECT id FROM departments WHERE tenant_id=? AND campus_id=? AND name=?')
            .get(req.tid, r.campus_id, r.name);
          if (ex) {
            db.prepare('UPDATE departments SET code=?, building=?, floor=?, bed_count=?, nurse_phone=? WHERE id=?').run(
              r.code || '',
              r.building || '',
              r.floor || '',
              parseInt(r.bed_count || '0', 10) || 0,
              r.nurse_phone || '',
              ex.id
            );
            updated++;
          } else {
            db.prepare(
              `INSERT INTO departments (id,tenant_id,campus_id,name,code,building,floor,bed_count,nurse_phone,sort)
               VALUES (?,?,?,?,?,?,?,?,?,99)`
            ).run(
              genId('d_'),
              req.tid,
              r.campus_id,
              r.name,
              r.code || '',
              r.building || '',
              r.floor || '',
              parseInt(r.bed_count || '0', 10) || 0,
              r.nurse_phone || ''
            );
            inserted++;
          }
        } else if (target === 'staff') {
          const ex = db.prepare('SELECT id FROM staff WHERE phone=?').get(r.phone);
          if (ex) {
            db.prepare('UPDATE staff SET name=?, role=?, status=? WHERE id=?').run(r.name, r.role, r.status || 'active', ex.id);
            updated++;
          } else {
            db.prepare(
              `INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)`
            ).run(genId('s_'), req.tid, r.name, r.phone, hashPassword('123456'), r.role, r.status || 'active');
            inserted++;
          }
        }
      }
    });
    tx();

    const logId = genId('imp_');
    db.prepare(
      `INSERT INTO import_export_logs
       (id,tenant_id,action_type,target,filename,total_rows,success_rows,fail_rows,operator,status,detail_json,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      logId,
      req.tid,
      'import',
      target,
      filename,
      rows.length,
      valid.length,
      rows.length - valid.length,
      req.user.name || 'system',
      errors.length ? 'partial' : 'done',
      JSON.stringify({ inserted, updated, errorCount: errors.length }),
      now
    );
    recordAudit(req, 'batch_import', target, logId, `批量导入 ${target}：新增 ${inserted}，更新 ${updated}，失败 ${errors.length}`);
    ok(res, { logId, totalRows: rows.length, successRows: valid.length, inserted, updated, errors });
  });

  // ---- 4. 带明文水印的按权限范围导出（FR-EXP-001 / FR-SEC-003） ----
  app.post('/api/v1/import-export/export', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const target = String(req.body?.target || 'orders');
    const now = fmt(new Date());
    const watermark = `EXPORT_WATERMARK | operator=${req.user.name}(${req.user.phone || req.user.id}) | role=${req.user.role} | tenant=${req.tid} | time=${now}`;
    let headers = [];
    let dataRows = [];

    if (target === 'orders') {
      const sc = orderScopeSql(req, 'o');
      const list = db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${sc.sql} ORDER BY o.created_at DESC LIMIT 1000`).all(...sc.args);
      headers = ['订单号', '状态', '患者姓名', '床号', '配送方式', '商品总额', '配送费', '实付总额', '支付渠道', '下单时间'];
      dataRows = list.map(o => [
        o.id, o.status, o.patient_name, o.bed_no, o.delivery_mode,
        o.goods_amount, o.delivery_fee, o.total_amount, o.pay_channel, o.created_at
      ]);
    } else if (target === 'products') {
      const sc = scopedProducts(req);
      const list = db.prepare(sc.sql + ' ORDER BY p.created_at DESC').all(...sc.args);
      headers = ['SKU', '商品名称', '类目', '规格', '售价', '成本价', '库存', '销量', '上架状态', '审核状态', '资质证号', '资质效期'];
      dataRows = list.map(p => [
        p.sku, p.name, p.category, p.spec, p.price, p.cost_price || 0,
        p.stock, p.sold_count, p.status, p.review_status || 'approved', p.qualification_no, p.cert_expire_at || ''
      ]);
    } else if (target === 'inventory') {
      const tc = tenantClause(req.tid, 'i');
      const list = db
        .prepare(
          `SELECT i.*, p.sku, p.name product_name, c.name campus_name FROM inventory i
           LEFT JOIN products p ON p.id=i.product_id LEFT JOIN campuses c ON c.id=i.campus_id
           WHERE 1=1 ${tc.sql} ORDER BY i.updated_at DESC`
        )
        .all(...tc.args);
      headers = ['院区', 'SKU', '商品名称', '总量', '锁定', '已售', '可用', '安全库存', '更新时间'];
      dataRows = list.map(i => [
        i.campus_name || i.campus_id, i.sku, i.product_name, i.total_qty, i.locked_qty, i.sold_qty,
        Math.max(0, Number(i.total_qty) - Number(i.locked_qty) - Number(i.sold_qty)), i.safety_qty, i.updated_at
      ]);
    } else if (target === 'returns') {
      const sc = returnScopeSql(req, 'r');
      const list = db.prepare(`SELECT r.* FROM returns r WHERE 1=1 ${sc.sql} ORDER BY r.created_at DESC LIMIT 1000`).all(...sc.args);
      headers = ['退货单号', '原订单号', '患者姓名', '商品', '数量', '退款金额', '状态', '原因', '申请时间'];
      dataRows = list.map(r => [
        r.id, r.order_id, r.patient_name, r.product_name, r.qty, r.refund_amount, r.status, r.reason, r.created_at
      ]);
    } else {
      return fail(res, '不支持的导出类型（orders/products/inventory/returns）');
    }

    const csv = [
      `# ${watermark}`,
      headers.map(csvEscape).join(','),
      ...dataRows.map(r => r.map(csvEscape).join(','))
    ].join('\n');
    const filename = `carenexus_${target}_${now.replace(/[\s:-]/g, '')}.csv`;
    const logId = genId('exp_');
    db.prepare(
      `INSERT INTO import_export_logs
       (id,tenant_id,action_type,target,filename,total_rows,success_rows,fail_rows,watermark,operator,status,created_at)
       VALUES (?,?,?,?,?,?,?,0,?,?,?,?)`
    ).run(logId, req.tid === 'ALL' ? 'ALL' : req.tid, 'export', target, filename, dataRows.length, dataRows.length, watermark, req.user.name || 'system', 'done', now);
    recordAudit(req, 'data_export', target, logId, `导出 ${target} 共 ${dataRows.length} 行（已嵌入安全水印）`);
    ok(res, { logId, filename, rowCount: dataRows.length, watermark, csv });
  });

  // ---- 5. 导入导出审计日志 ----
  app.get('/api/v1/import-export/logs', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db
      .prepare(`SELECT * FROM import_export_logs WHERE 1=1 ${tc.sql} ORDER BY created_at DESC LIMIT 100`)
      .all(...tc.args)
      .map(camel);
    ok(res, rows);
  });
};
