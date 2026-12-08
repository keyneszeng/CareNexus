'use strict';
const crypto = require('crypto');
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

  // 导出二级类目定义：标签范围、字段取值、权限内数据加载统一由服务端提供，
  // 前端只负责勾选与展示，避免预览与最终下载出现口径差异。
  const EXPORT_DEFS = {
    orders: {
      label: '订单履约明细',
      columns: [
        { key: 'id', label: '订单号', get: r => r.id },
        { key: 'status', label: '状态', get: r => r.status },
        { key: 'patientName', label: '患者姓名', get: r => r.patient_name },
        { key: 'bedNo', label: '床号', get: r => r.bed_no },
        { key: 'deliveryMode', label: '配送方式', get: r => r.delivery_mode },
        { key: 'goodsAmount', label: '商品总额', get: r => r.goods_amount },
        { key: 'deliveryFee', label: '配送费', get: r => r.delivery_fee },
        { key: 'totalAmount', label: '实付总额', get: r => r.total_amount },
        { key: 'payChannel', label: '支付渠道', get: r => r.pay_channel },
        { key: 'createdAt', label: '下单时间', get: r => r.created_at }
      ],
      load(req) {
        const sc = orderScopeSql(req, 'o');
        return db.prepare(`SELECT o.* FROM orders o WHERE 1=1 ${sc.sql} ORDER BY o.created_at DESC LIMIT 1000`).all(...sc.args);
      }
    },
    products: {
      label: '商品与合规台账',
      columns: [
        { key: 'sku', label: 'SKU', get: r => r.sku },
        { key: 'name', label: '商品名称', get: r => r.name },
        { key: 'category', label: '类目', get: r => r.category },
        { key: 'spec', label: '规格', get: r => r.spec },
        { key: 'price', label: '售价', get: r => r.price },
        { key: 'costPrice', label: '成本价', get: r => r.cost_price || 0 },
        { key: 'stock', label: '库存', get: r => r.stock },
        { key: 'soldCount', label: '销量', get: r => r.sold_count },
        { key: 'status', label: '上架状态', get: r => r.status },
        { key: 'reviewStatus', label: '审核状态', get: r => r.review_status || 'approved' },
        { key: 'qualificationNo', label: '资质证号', get: r => r.qualification_no },
        { key: 'certExpireAt', label: '资质效期', get: r => r.cert_expire_at || '' }
      ],
      load(req) {
        const sc = scopedProducts(req);
        return db.prepare(sc.sql + ' ORDER BY p.created_at DESC').all(...sc.args);
      }
    },
    inventory: {
      label: '院区三维库存表',
      columns: [
        { key: 'campusName', label: '院区', get: r => r.campus_name || r.campus_id },
        { key: 'sku', label: 'SKU', get: r => r.sku },
        { key: 'productName', label: '商品名称', get: r => r.product_name },
        { key: 'totalQty', label: '总量', get: r => r.total_qty },
        { key: 'lockedQty', label: '锁定', get: r => r.locked_qty },
        { key: 'soldQty', label: '已售', get: r => r.sold_qty },
        {
          key: 'availableQty',
          label: '可用',
          get: r => Math.max(0, Number(r.total_qty) - Number(r.locked_qty) - Number(r.sold_qty))
        },
        { key: 'safetyQty', label: '安全库存', get: r => r.safety_qty },
        { key: 'updatedAt', label: '更新时间', get: r => r.updated_at }
      ],
      load(req) {
        const tc = tenantClause(req.tid, 'i');
        return db
          .prepare(
            `SELECT i.*, p.sku, p.name product_name, c.name campus_name FROM inventory i
             LEFT JOIN products p ON p.id=i.product_id LEFT JOIN campuses c ON c.id=i.campus_id
             WHERE 1=1 ${tc.sql} ORDER BY i.updated_at DESC`
          )
          .all(...tc.args);
      }
    },
    returns: {
      label: '退货与退款记录',
      columns: [
        { key: 'id', label: '退货单号', get: r => r.id },
        { key: 'orderId', label: '原订单号', get: r => r.order_id },
        { key: 'patientName', label: '患者姓名', get: r => r.patient_name },
        { key: 'productName', label: '商品', get: r => r.product_name },
        { key: 'qty', label: '数量', get: r => r.qty },
        { key: 'refundAmount', label: '退款金额', get: r => r.refund_amount },
        { key: 'status', label: '状态', get: r => r.status },
        { key: 'reason', label: '原因', get: r => r.reason },
        { key: 'createdAt', label: '申请时间', get: r => r.created_at }
      ],
      load(req) {
        const sc = returnScopeSql(req, 'r');
        return db.prepare(`SELECT r.* FROM returns r WHERE 1=1 ${sc.sql} ORDER BY r.created_at DESC LIMIT 1000`).all(...sc.args);
      }
    }
  };

  // 各二级类目的数据量选择条件互相独立：订单/退货按时间，商品按类目或上架科室，库存按院区。
  function scopePrefix(req, tenantId) {
    if (req.tid !== 'ALL') return '';
    const t = db.prepare('SELECT name FROM tenants WHERE id=?').get(tenantId);
    return t ? `${t.name} · ` : '';
  }

  function getFilterDefinition(req, target) {
    if (target === 'orders') {
      return {
        type: 'dateRange',
        key: 'dateRange',
        label: '下单时间段',
        hint: '按订单创建时间的自然日筛选（含首尾日期）；留空表示不限时间。'
      };
    }
    if (target === 'returns') {
      return {
        type: 'dateRange',
        key: 'dateRange',
        label: '申请时间段',
        hint: '按退货申请时间的自然日筛选（含首尾日期）；留空表示不限时间。'
      };
    }
    if (target === 'products') {
      // 只展示当前权限内确有商品的类目 / 上架科室，避免出现选择了却导出 0 条的空标签。
      const scoped = scopedProducts(req);
      const prodRows = db.prepare(scoped.sql).all(...scoped.args);
      const prodIds = prodRows.map(p => p.id);
      const catIds = new Set(prodRows.map(p => p.category_id).filter(Boolean));
      const catNames = new Set(prodRows.map(p => p.category).filter(Boolean));
      const listedDeptIds = prodIds.length
        ? new Set(
            db
              .prepare(`SELECT DISTINCT department_id FROM product_listings WHERE product_id IN (${prodIds.map(() => '?').join(',')})`)
              .all(...prodIds)
              .map(r => r.department_id)
          )
        : new Set();

      const catClause = tenantClause(req.tid, 'c');
      const cats = db
        .prepare(`SELECT c.id, c.name, c.tenant_id FROM categories c WHERE 1=1 ${catClause.sql} ORDER BY c.name`)
        .all(...catClause.args)
        .filter(c => catIds.has(c.id) || catNames.has(c.name));
      const deptClause = tenantClause(req.tid, 'd');
      const depts = db
        .prepare(
          `SELECT d.id, d.name, d.tenant_id FROM departments d
           WHERE 1=1 ${deptClause.sql} AND d.status='active' ORDER BY d.name`
        )
        .all(...deptClause.args)
        .filter(d => listedDeptIds.has(d.id));
      return {
        type: 'multiSelect',
        key: 'productScopes',
        label: '产品类目 / 上架科室',
        hint: '多选，命中任一条件即纳入；仅列出当前权限内已有商品的类目与上架科室，留空表示全部商品。',
        options: [
          ...cats.map(c => ({ value: `category:${c.id}`, label: `${scopePrefix(req, c.tenant_id)}类目：${c.name}` })),
          ...depts.map(d => ({ value: `dept:${d.id}`, label: `${scopePrefix(req, d.tenant_id)}上架科室：${d.name}` }))
        ]
      };
    }
    if (target === 'inventory') {
      const clause = tenantClause(req.tid, 'c');
      const campuses = db
        .prepare(`SELECT c.id, c.name, c.tenant_id FROM campuses c WHERE 1=1 ${clause.sql} ORDER BY c.name`)
        .all(...clause.args);
      return {
        type: 'multiSelect',
        key: 'campusIds',
        label: '院区标签',
        hint: '多选院区标签，命中任一院区即纳入；留空表示全部院区。',
        options: campuses.map(c => ({ value: c.id, label: `${scopePrefix(req, c.tenant_id)}${c.name}` }))
      };
    }
    return null;
  }

  function normalizeFilter(req, target, filters) {
    const def = getFilterDefinition(req, target);
    const raw = filters && typeof filters === 'object' ? filters : {};
    if (!def) return { value: {}, summary: '无额外筛选', match: () => true };

    if (def.type === 'dateRange') {
      const startDate = String(raw.startDate || '').trim();
      const endDate = String(raw.endDate || '').trim();
      if (!startDate && !endDate) {
        return { value: { startDate: '', endDate: '' }, summary: `${def.label}：不限`, match: () => true };
      }
      const re = /^\d{4}-\d{2}-\d{2}$/;
      if (!re.test(startDate) || !re.test(endDate)) return { error: '时间段必须为 YYYY-MM-DD 格式' };
      if (startDate > endDate) return { error: '开始日期不能晚于结束日期' };
      return {
        value: { startDate, endDate },
        summary: `${def.label}：${startDate} ~ ${endDate}`,
        match: r => {
          const day = String(r.created_at || '').slice(0, 10);
          return day >= startDate && day <= endDate;
        }
      };
    }

    const key = def.key;
    const selected = Array.isArray(raw[key]) ? raw[key].map(String) : [];
    const valid = new Map(def.options.map(o => [o.value, o.label]));
    const invalid = selected.filter(v => !valid.has(v));
    if (invalid.length) return { error: `包含无效的${def.label}：${invalid.join('、')}` };
    if (!selected.length) {
      return { value: { [key]: [] }, summary: `${def.label}：全部`, match: () => true };
    }

    const labels = selected.map(v => valid.get(v));
    if (key === 'campusIds') {
      const set = new Set(selected);
      return {
        value: { [key]: selected },
        summary: `${def.label}：${labels.join('、')}`,
        match: r => set.has(String(r.campus_id))
      };
    }

    const categoryIds = selected.filter(v => v.startsWith('category:')).map(v => v.slice(9));
    const deptIds = selected.filter(v => v.startsWith('dept:')).map(v => v.slice(5));
    const catRows = categoryIds.length
      ? db.prepare(`SELECT id,name FROM categories WHERE id IN (${categoryIds.map(() => '?').join(',')})`).all(...categoryIds)
      : [];
    return {
      value: { [key]: selected },
      summary: `${def.label}：${labels.join('、')}`,
      match: r => {
        const hitCategory = catRows.some(c => r.category_id === c.id || r.category === c.name);
        if (hitCategory) return true;
        if (!deptIds.length) return false;
        const ph = deptIds.map(() => '?').join(',');
        return !!db
          .prepare(`SELECT 1 FROM product_listings WHERE product_id=? AND department_id IN (${ph}) LIMIT 1`)
          .get(r.id, ...deptIds);
      }
    };
  }

  const WATERMARK_ROLE_LABEL = {
    platform_admin: '平台管理员',
    hospital_admin: '医院管理员',
    ops_admin: '运营管理员',
    rider: '配送员'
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

  const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;
  function fmtStamp(d = new Date()) {
    const t = new Date((d instanceof Date ? d.getTime() : Number(d) || Date.now()) + BJ_OFFSET_MS);
    const p = n => String(n).padStart(2, '0');
    return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
  }

  function hospitalName(req) {
    if (req.tid === 'ALL') return '全平台汇总';
    const row = db.prepare('SELECT name FROM tenants WHERE id=?').get(req.tid);
    return row?.name || req.tid || '未知医院';
  }

  function operatorInfo(req) {
    const name = req.user.name || req.user.id || 'system';
    const contact = req.user.phone || req.user.id || '-';
    const role = WATERMARK_ROLE_LABEL[req.user.role] || req.user.role || '-';
    return `${name}（${contact} / ${role}）`;
  }

  // 水印标签固定口径：医院名称 + 操作者信息 + 时间
  function makeWatermark(req, time) {
    return `${hospitalName(req)} + ${operatorInfo(req)} + ${time}`;
  }

  const exportSnapshots = new Map();
  const EXPORT_SNAPSHOT_TTL_MS = 15 * 60 * 1000;

  function putSnapshot(snapshot) {
    const id = genId('snap_');
    const nowMs = Date.now();
    for (const [key, val] of exportSnapshots) {
      if (!val || val.expiresAt <= nowMs) exportSnapshots.delete(key);
    }
    exportSnapshots.set(id, { ...snapshot, id, expiresAt: nowMs + EXPORT_SNAPSHOT_TTL_MS });
    return id;
  }

  function getSnapshot(req, id) {
    const snap = exportSnapshots.get(String(id || ''));
    if (!snap) return null;
    if (snap.expiresAt <= Date.now()) {
      exportSnapshots.delete(String(id));
      return null;
    }
    if (snap.userId !== req.user.id || snap.role !== req.user.role || snap.tenant !== req.tid) return null;
    return snap;
  }

  /**
   * 预览与下载共用同一构建器：标签、记录、列顺序、水印、CSV 原文全部来自这里。
   * recordIds 为空时保持旧行为（按权限范围导出全部记录），用于兼容旧调用。
   */
  function buildExport(req, { target, tagKeys, recordIds, filters, requireRecordSelection = false, now = fmtStamp(new Date()) }) {
    const def = EXPORT_DEFS[target];
    if (!def) return { error: '不支持的导出类型（orders/products/inventory/returns）' };

    const requestedTags = Array.isArray(tagKeys) ? tagKeys.map(String) : def.columns.map(c => c.key);
    const columns = def.columns.filter(c => requestedTags.includes(c.key));
    if (!columns.length) return { error: '请至少勾选一个数据标签' };
    if (requireRecordSelection && (!Array.isArray(recordIds) || !recordIds.length)) {
      return { error: '请至少勾选一条数据记录' };
    }

    const filter = normalizeFilter(req, target, filters);
    if (filter.error) return { error: filter.error };
    const rows = def.load(req).filter(filter.match);
    const wanted = Array.isArray(recordIds) && recordIds.length ? new Set(recordIds.map(String)) : null;
    const chosen = wanted ? rows.filter(r => wanted.has(String(r.id))) : rows;
    if (!chosen.length) return { error: '所选范围内没有可导出的记录，请调整筛选条件或重新勾选' };

    const records = chosen.map(r => ({ id: String(r.id), cells: columns.map(c => c.get(r)) }));
    const watermark = makeWatermark(req, now);
    const csv = [
      `# 水印标签：${watermark}`,
      columns.map(c => c.label).join(','),
      ...records.map(r => r.cells.map(csvEscape).join(','))
    ].join('\n');
    const checksum = crypto.createHash('sha256').update(csv).digest('hex');
    const filename = `carenexus_${target}_${now.replace(/[\s:-]/g, '')}.csv`;

    return {
      target,
      targetLabel: def.label,
      filter: { type: getFilterDefinition(req, target)?.type || 'none', value: filter.value, summary: filter.summary },
      columns: columns.map(c => ({ key: c.key, label: c.label })),
      records,
      rowCount: records.length,
      watermark,
      csv,
      checksum,
      filename,
      now
    };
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

  // ---- 4. 带水印导出：标签范围 / 记录勾选 / 预览快照 / 确认下载 ----
  app.get('/api/v1/import-export/export-options', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    ok(res, {
      watermarkFormat: '医院名称 + 操作者信息 + 时间',
      watermarkPosition: '预览顶部横幅 + CSV 首行「# 水印标签：...」',
      consistencyRule: '预览与下载复用同一服务端快照：数据标签、记录行、列顺序、水印标签、CSV 原文与 SHA-256 校验值完全一致。',
      targets: Object.entries(EXPORT_DEFS).map(([key, def]) => ({
        key,
        label: def.label,
        columns: def.columns.map(c => ({ key: c.key, label: c.label })),
        filter: getFilterDefinition(req, key)
      }))
    });
  });

  app.post('/api/v1/import-export/export-records', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const target = String(req.body?.target || '');
    const def = EXPORT_DEFS[target];
    if (!def) return fail(res, '不支持的导出类型（orders/products/inventory/returns）');
    const filter = normalizeFilter(req, target, req.body?.filters);
    if (filter.error) return fail(res, filter.error);
    const rows = def.load(req).filter(filter.match);
    const summaryCols = def.columns.slice(0, 3);
    ok(res, {
      target,
      label: def.label,
      filterSummary: filter.summary,
      total: rows.length,
      summaryColumns: summaryCols.map(c => c.label),
      records: rows.map(r => ({
        id: String(r.id),
        cells: summaryCols.map(c => c.get(r)),
        meta: {
          createdAt: r.created_at || '',
          category: r.category || '',
          categoryId: r.category_id || '',
          campusId: r.campus_id || ''
        }
      }))
    });
  });

  app.post('/api/v1/import-export/export-preview', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const target = String(req.body?.target || '');
    const built = buildExport(req, {
      target,
      tagKeys: req.body?.tagKeys,
      recordIds: req.body?.recordIds,
      filters: req.body?.filters,
      requireRecordSelection: true
    });
    if (built.error) return fail(res, built.error);
    const snapshotId = putSnapshot({
      ...built,
      userId: req.user.id,
      role: req.user.role,
      tenant: req.tid
    });
    ok(res, {
      ...built,
      snapshotId,
      expiresInSeconds: Math.floor(EXPORT_SNAPSHOT_TTL_MS / 1000)
    });
  });

  // 兼容旧调用：不传 snapshotId 时按全标签、全量权限内数据即时导出。
  app.post('/api/v1/import-export/export', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const snapshotId = String(req.body?.snapshotId || '');
    let built;
    if (snapshotId) {
      const snap = getSnapshot(req, snapshotId);
      if (!snap) return fail(res, '预览已过期或会话不匹配，请重新预览', 410);
      built = snap;
    } else {
      built = buildExport(req, { target: String(req.body?.target || 'orders') });
      if (built.error) return fail(res, built.error);
    }

    const logId = genId('exp_');
    db.prepare(
      `INSERT INTO import_export_logs
       (id,tenant_id,action_type,target,filename,total_rows,success_rows,fail_rows,watermark,operator,status,created_at)
       VALUES (?,?,?,?,?,?,?,0,?,?,?,?)`
    ).run(
      logId,
      req.tid === 'ALL' ? 'ALL' : req.tid,
      'export',
      built.target,
      built.filename,
      built.rowCount,
      built.rowCount,
      built.watermark,
      req.user.name || 'system',
      'done',
      built.now
    );
    const tagText = built.columns.map(c => c.label).join(' / ');
    recordAudit(
      req,
      'data_export',
      built.target,
      logId,
      `导出 ${built.target} 共 ${built.rowCount} 行（范围：${built.filter?.summary || '全部'}；标签：${tagText}；水印：${built.watermark}）`
    );
    ok(res, {
      logId,
      snapshotId: built.id || null,
      filter: built.filter || null,
      filename: built.filename,
      rowCount: built.rowCount,
      watermark: built.watermark,
      checksum: built.checksum,
      csv: built.csv
    });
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
