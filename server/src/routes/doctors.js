'use strict';
/**
 * 医生服务领域路由：
 * - 医生档案、专属推荐二维码与订单分成比例（由系统管理员/医院管理员白名单开通与维护，板块权限由系统管理员向医院/运营管理员自由配置）
 * - 用户扫码首次归属锁定（first-bind-wins：以首次扫码归属医生为准，后续再扫其他医生二维码绝不覆盖）
 * - 医生专属用户管理、商城订单详情及收入看板（总收入 / 月度收入 / 日收入 / 特别时间段查询）实时计算
 */
module.exports = function doctorRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    hasPerm,
    tenant,
    normalizeCommissionRate,
    ensureDoctorProfile,
    bindPatientToDoctorFirstWins,
    recordAudit
  } = ctx;

  const round2 = n => Math.round(Number(n || 0) * 100) / 100;
  const calcIncome = (amount, rate) => round2((Number(amount || 0) * Number(rate || 0)) / 100);
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  // 高并发扫码解析短时缓存（30s TTL），抗突发万人同时扫码落地查询
  const resolveCache = new Map();
  const RESOLVE_TTL_MS = 30 * 1000;

  function batchLoadOrderItems(orderIds) {
    const map = new Map();
    const uniq = [...new Set((orderIds || []).filter(Boolean))];
    if (!uniq.length) return map;
    const chunkSize = 400;
    for (let i = 0; i < uniq.length; i += chunkSize) {
      const chunk = uniq.slice(i, i + chunkSize);
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT order_id orderId, product_id productId, name, qty, price FROM order_items WHERE order_id IN (${ph})`)
        .all(...chunk);
      for (const it of rows) {
        if (!map.has(it.orderId)) map.set(it.orderId, []);
        map.get(it.orderId).push({
          productId: it.productId,
          name: it.name,
          qty: Number(it.qty || 0),
          price: round2(it.price)
        });
      }
    }
    return map;
  }

  function loadDoctorRow(staffId) {
    const row = db
      .prepare(
        `SELECT s.id, s.tenant_id tenantId, s.name, s.phone, s.role, s.status, s.created_at createdAt,
                t.name tenantName, t.appid tenantAppid,
                dp.referral_code referralCode, dp.title, dp.department_name departmentName,
                dp.specialty, dp.qr_scene qrScene, dp.commission_rate commissionRate
         FROM staff s
         LEFT JOIN tenants t ON t.id = s.tenant_id
         LEFT JOIN doctor_profiles dp ON dp.staff_id = s.id
         WHERE s.id = ? AND s.role = ?`
      )
      .get(staffId, R.DOCTOR);
    if (!row) return null;
    if (!row.referralCode) {
      const prof = ensureDoctorProfile(row.id, row.tenantId);
      row.referralCode = prof.referral_code;
      row.qrScene = prof.qr_scene;
      row.title = prof.title || '';
      row.departmentName = prof.department_name || '';
      row.specialty = prof.specialty || '';
      row.commissionRate = round2(prof.commission_rate || 0);
    } else {
      row.commissionRate = round2(row.commissionRate || 0);
    }
    return row;
  }

  const REFUND_JOIN = `LEFT JOIN (
    SELECT order_id, COALESCE(SUM(refund_amount), 0) AS refunded_amount
    FROM returns
    WHERE status = 'refund_succeeded'
    GROUP BY order_id
  ) rf ON rf.order_id = o.id`;

  const NET_AMT_EXPR = 'CASE WHEN o.total_amount > COALESCE(rf.refunded_amount, 0) THEN o.total_amount - COALESCE(rf.refunded_amount, 0) ELSE 0 END';
  const REF_CAP_EXPR = 'CASE WHEN COALESCE(rf.refunded_amount, 0) > o.total_amount THEN o.total_amount ELSE COALESCE(rf.refunded_amount, 0) END';

  function buildDoctorStats(doctorId, tenantId, commissionRate = 0) {
    const todayPrefix = fmt(new Date()).slice(0, 10);
    const monthPrefix = todayPrefix.slice(0, 7);
    const rate = round2(commissionRate);
    const totalPatients =
      db.prepare('SELECT COUNT(*) c FROM patients WHERE bound_doctor_id=?').get(doctorId)?.c || 0;
    const orderAgg =
      db
        .prepare(
          `SELECT
             COUNT(DISTINCT CASE WHEN o.pay_status='paid' THEN o.openid END) paidPatients,
             SUM(CASE WHEN o.pay_status='paid' THEN 1 ELSE 0 END) paidOrderCount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN o.total_amount ELSE 0 END), 0) grossPaidGmv,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN (${REF_CAP_EXPR}) ELSE 0 END), 0) refundedAmount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN (${NET_AMT_EXPR}) ELSE 0 END), 0) paidGmv,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN (${NET_AMT_EXPR}) * COALESCE(o.commission_rate_snapshot, ?) / 100.0 ELSE 0 END), 0) totalIncomeAmt,
             SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,7)=? THEN 1 ELSE 0 END) monthPaidOrderCount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,7)=? THEN (${REF_CAP_EXPR}) ELSE 0 END), 0) monthRefundedAmount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,7)=? THEN (${NET_AMT_EXPR}) ELSE 0 END), 0) monthPaidGmv,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,7)=? THEN (${NET_AMT_EXPR}) * COALESCE(o.commission_rate_snapshot, ?) / 100.0 ELSE 0 END), 0) monthIncomeAmt,
             SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,10)=? THEN 1 ELSE 0 END) todayPaidOrderCount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,10)=? THEN (${REF_CAP_EXPR}) ELSE 0 END), 0) todayRefundedAmount,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,10)=? THEN (${NET_AMT_EXPR}) ELSE 0 END), 0) todayPaidGmv,
             COALESCE(SUM(CASE WHEN o.pay_status='paid' AND substr(COALESCE(NULLIF(o.pay_time,''), o.created_at),1,10)=? THEN (${NET_AMT_EXPR}) * COALESCE(o.commission_rate_snapshot, ?) / 100.0 ELSE 0 END), 0) todayIncomeAmt,
             SUM(CASE WHEN o.pay_status!='paid' AND o.status!='cancelled' THEN 1 ELSE 0 END) pendingOrderCount
           FROM orders o
           ${REFUND_JOIN}
           WHERE o.doctor_id=?${tenantId ? ' AND o.tenant_id=?' : ''}`
        )
        .get(
          ...(tenantId
            ? [rate, monthPrefix, monthPrefix, monthPrefix, monthPrefix, rate, todayPrefix, todayPrefix, todayPrefix, todayPrefix, rate, doctorId, tenantId]
            : [rate, monthPrefix, monthPrefix, monthPrefix, monthPrefix, rate, todayPrefix, todayPrefix, todayPrefix, todayPrefix, rate, doctorId])
        ) || {};
    const grossPaidGmv = round2(orderAgg.grossPaidGmv);
    const refundedAmount = round2(orderAgg.refundedAmount);
    const paidGmv = round2(orderAgg.paidGmv);
    const monthRefundedAmount = round2(orderAgg.monthRefundedAmount);
    const monthPaidGmv = round2(orderAgg.monthPaidGmv);
    const todayRefundedAmount = round2(orderAgg.todayRefundedAmount);
    const todayPaidGmv = round2(orderAgg.todayPaidGmv);
    return {
      commissionRate: rate,
      totalPatients: Number(totalPatients || 0),
      paidPatients: Number(orderAgg.paidPatients || 0),
      paidOrderCount: Number(orderAgg.paidOrderCount || 0),
      grossPaidGmv,
      refundedAmount,
      paidGmv,
      monthPaidOrderCount: Number(orderAgg.monthPaidOrderCount || 0),
      monthRefundedAmount,
      monthPaidGmv,
      todayPaidOrderCount: Number(orderAgg.todayPaidOrderCount || 0),
      todayRefundedAmount,
      todayPaidGmv,
      pendingOrderCount: Number(orderAgg.pendingOrderCount || 0),
      totalIncome: round2(orderAgg.totalIncomeAmt),
      monthIncome: round2(orderAgg.monthIncomeAmt),
      dayIncome: round2(orderAgg.todayIncomeAmt)
    };
  }

  function buildPortalPayload(doctorId, reqQuery) {
    const doc = loadDoctorRow(doctorId);
    if (!doc) return null;
    const q = String(reqQuery?.q || '').trim();
    const payFilter = String(reqQuery?.payStatus || '').trim();
    const openidFilter = String(reqQuery?.openid || '').trim();
    const rate = round2(doc.commissionRate || 0);

    const todayPrefix = fmt(new Date()).slice(0, 10);
    const monthPrefix = todayPrefix.slice(0, 7);
    const rawStart = String(reqQuery?.incomeStartDate || '').trim();
    const rawEnd = String(reqQuery?.incomeEndDate || '').trim();
    const incomeAll = String(reqQuery?.incomeAll || '').trim() === '1';
    const effStart = incomeAll ? '' : DATE_RE.test(rawStart) ? rawStart : `${monthPrefix}-01`;
    const effEnd = incomeAll ? '' : DATE_RE.test(rawEnd) ? rawEnd : todayPrefix;

    const summary = buildDoctorStats(doc.id, doc.tenantId, rate);

    // 专属用户列表（实时聚合每个用户的已付款订单数与累计消费）
    const campusMap = new Map(
      db.prepare('SELECT id, name FROM campuses WHERE tenant_id=?').all(doc.tenantId).map(c => [c.id, c.name])
    );
    const deptMap = new Map(
      db.prepare('SELECT id, name FROM departments WHERE tenant_id=?').all(doc.tenantId).map(d => [d.id, d.name])
    );

    let patientRows = db
      .prepare(
        `SELECT p.openid, p.tenant_id tenantId, p.nickname, p.patient_name patientName, p.phone,
                p.campus_id campusId, p.department_id departmentId, p.bed_no bedNo,
                p.bound_doctor_code boundDoctorCode, p.bound_doctor_at boundDoctorAt, p.last_login_at lastLoginAt,
                COUNT(o.id) totalOrderCount,
                SUM(CASE WHEN o.pay_status='paid' THEN 1 ELSE 0 END) paidOrderCount,
                COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN (${NET_AMT_EXPR}) ELSE 0 END), 0) paidTotal,
                COALESCE(SUM(CASE WHEN o.pay_status='paid' THEN (${REF_CAP_EXPR}) ELSE 0 END), 0) refundedAmount,
                MAX(o.created_at) lastOrderAt
         FROM patients p
         LEFT JOIN orders o ON o.openid = p.openid AND o.doctor_id = p.bound_doctor_id
         ${REFUND_JOIN}
         WHERE p.bound_doctor_id = ?
         GROUP BY p.openid
         ORDER BY COALESCE(p.bound_doctor_at, p.created_at) DESC`
      )
      .all(doc.id)
      .map(p => ({
        openid: p.openid,
        patientName: p.patientName || p.nickname || '未命名用户',
        nickname: p.nickname || '',
        phone: p.phone || '',
        campusName: campusMap.get(p.campusId) || '',
        departmentName: deptMap.get(p.departmentId) || '',
        bedNo: p.bedNo || '',
        boundDoctorCode: p.boundDoctorCode || doc.referralCode,
        boundDoctorAt: p.boundDoctorAt || '',
        lastLoginAt: p.lastLoginAt || '',
        totalOrderCount: Number(p.totalOrderCount || 0),
        paidOrderCount: Number(p.paidOrderCount || 0),
        paidTotal: round2(p.paidTotal),
        refundedAmount: round2(p.refundedAmount),
        lastOrderAt: p.lastOrderAt || ''
      }));

    if (q) {
      const ql = q.toLowerCase();
      patientRows = patientRows.filter(
        p =>
          p.patientName.toLowerCase().includes(ql) ||
          p.phone.includes(q) ||
          p.bedNo.toLowerCase().includes(ql) ||
          p.departmentName.toLowerCase().includes(ql)
      );
    }

    // 专属用户的商城订单详情（实时读取订单主表 + 商品明细）
    const orderWhere = ['(o.doctor_id = ? OR o.openid IN (SELECT openid FROM patients WHERE bound_doctor_id = ?))'];
    const orderArgs = [doc.id, doc.id];
    if (doc.tenantId) {
      orderWhere.push('o.tenant_id = ?');
      orderArgs.push(doc.tenantId);
    }
    if (payFilter === 'paid') {
      orderWhere.push("o.pay_status = 'paid'");
    } else if (payFilter === 'unpaid') {
      orderWhere.push("o.pay_status != 'paid'");
    }
    if (openidFilter) {
      orderWhere.push('o.openid = ?');
      orderArgs.push(openidFilter);
    }

    const rawOrders = db
      .prepare(
        `SELECT o.*, COALESCE(rf.refunded_amount, 0) AS refunded_amount
         FROM orders o
         ${REFUND_JOIN}
         WHERE ${orderWhere.join(' AND ')}
         ORDER BY o.created_at DESC
         LIMIT 300`
      )
      .all(...orderArgs);

    // 特别时间段收入详情（仅统计归属本医生的已付款订单）
    const incWhere = ["o.doctor_id = ?", "o.pay_status = 'paid'"];
    const incArgs = [doc.id];
    if (doc.tenantId) {
      incWhere.push('o.tenant_id = ?');
      incArgs.push(doc.tenantId);
    }
    if (effStart) {
      incWhere.push("substr(COALESCE(NULLIF(o.pay_time,''), o.created_at), 1, 10) >= ?");
      incArgs.push(effStart);
    }
    if (effEnd) {
      incWhere.push("substr(COALESCE(NULLIF(o.pay_time,''), o.created_at), 1, 10) <= ?");
      incArgs.push(effEnd);
    }
    const rawIncomeOrders = db
      .prepare(
        `SELECT o.id, o.patient_name patientName, o.contact_phone contactPhone,
                o.total_amount totalAmount, COALESCE(rf.refunded_amount, 0) AS refundedAmount,
                o.commission_rate_snapshot commissionRateSnapshot,
                o.pay_time payTime, o.created_at createdAt, o.status
         FROM orders o
         ${REFUND_JOIN}
         WHERE ${incWhere.join(' AND ')}
         ORDER BY COALESCE(NULLIF(o.pay_time,''), o.created_at) DESC
         LIMIT 500`
      )
      .all(...incArgs);

    // 一次批量拉取所有订单商品明细，消除 N+1 查询瓶颈
    const itemsByOrder = batchLoadOrderItems([...rawOrders.map(o => o.id), ...rawIncomeOrders.map(o => o.id)]);

    let orders = rawOrders.map(o => {
      const counted = o.pay_status === 'paid' && o.doctor_id === doc.id;
      const totalAmount = round2(o.total_amount);
      const refundedAmount = round2(Math.min(Number(o.refunded_amount || 0), totalAmount));
      const netAmount = round2(Math.max(0, totalAmount - refundedAmount));
      return {
        id: o.id,
        openid: o.openid || '',
        patientName: o.patient_name || '',
        contactPhone: o.contact_phone || '',
        campusName: campusMap.get(o.campus_id) || '',
        departmentName: o.dept_snapshot || deptMap.get(o.department_id) || '',
        bedNo: o.bed_no_std || o.bed_no || '',
        homeAddress: o.home_address || '',
        deliveryMode: o.delivery_mode || 'bed',
        status: o.status,
        payStatus: o.pay_status || 'unpaid',
        payChannel: o.pay_channel || '',
        payTime: o.pay_time || '',
        goodsAmount: round2(o.goods_amount),
        deliveryFee: round2(o.delivery_fee),
        couponDiscount: round2(o.coupon_discount),
        totalAmount,
        refundedAmount,
        netAmount,
        isFullRefund: totalAmount > 0 && netAmount <= 0,
        countedInPerf: counted,
        commissionRate: o.commission_rate_snapshot != null ? round2(o.commission_rate_snapshot) : rate,
        incomeAmount: counted ? calcIncome(netAmount, o.commission_rate_snapshot != null ? round2(o.commission_rate_snapshot) : rate) : 0,
        createdAt: o.created_at || '',
        items: itemsByOrder.get(o.id) || []
      };
    });

    if (q) {
      const ql = q.toLowerCase();
      orders = orders.filter(
        o =>
          o.id.toLowerCase().includes(ql) ||
          o.patientName.toLowerCase().includes(ql) ||
          o.contactPhone.includes(q) ||
          o.items.some(it => it.name.toLowerCase().includes(ql))
      );
    }

    let rangeGrossPaidGmv = 0;
    let rangeRefundedAmount = 0;
    let rangePaidGmv = 0;
    let rangeIncomeAmount = 0;
    const rangeOrders = rawIncomeOrders.map(o => {
      const totalAmount = round2(o.totalAmount);
      const refundedAmount = round2(Math.min(Number(o.refundedAmount || 0), totalAmount));
      const netAmount = round2(Math.max(0, totalAmount - refundedAmount));
      const effRate = o.commissionRateSnapshot != null ? round2(o.commissionRateSnapshot) : rate;
      const incomeAmount = calcIncome(netAmount, effRate);
      rangeGrossPaidGmv += totalAmount;
      rangeRefundedAmount += refundedAmount;
      rangePaidGmv += netAmount;
      rangeIncomeAmount += incomeAmount;
      const items = itemsByOrder.get(o.id) || [];
      const itemsSummary = items.map(it => `${it.name}×${it.qty}`).join('、');
      return {
        orderId: o.id,
        patientName: o.patientName || '未命名用户',
        contactPhone: o.contactPhone || '',
        payTime: o.payTime || o.createdAt || '',
        createdAt: o.createdAt || '',
        status: o.status,
        totalAmount,
        refundedAmount,
        netAmount,
        isFullRefund: totalAmount > 0 && netAmount <= 0,
        commissionRate: effRate,
        incomeAmount,
        itemsSummary: itemsSummary || '商城商品'
      };
    });
    rangeGrossPaidGmv = round2(rangeGrossPaidGmv);
    rangeRefundedAmount = round2(rangeRefundedAmount);
    rangePaidGmv = round2(rangePaidGmv);
    rangeIncomeAmount = round2(rangeIncomeAmount);

    const referralLogs = db
      .prepare(
        `SELECT id, openid, patient_phone patientPhone, scanned_code scannedCode,
                effective_doctor_id effectiveDoctorId, outcome, created_at createdAt
         FROM doctor_referral_logs
         WHERE scanned_doctor_id=? OR effective_doctor_id=?
         ORDER BY created_at DESC LIMIT 30`
      )
      .all(doc.id, doc.id);

    return {
      doctor: {
        ...doc,
        miniProgramPath: `/pages/index/index?dr=${doc.referralCode}`
      },
      summary,
      income: {
        commissionRate: rate,
        totalIncome: summary.totalIncome,
        monthIncome: summary.monthIncome,
        dayIncome: summary.dayIncome,
        totalGrossPaidGmv: summary.grossPaidGmv,
        totalRefundedAmount: summary.refundedAmount,
        totalPaidGmv: summary.paidGmv,
        totalPaidOrders: summary.paidOrderCount,
        monthRefundedAmount: summary.monthRefundedAmount,
        monthPaidGmv: summary.monthPaidGmv,
        monthPaidOrders: summary.monthPaidOrderCount,
        dayRefundedAmount: summary.todayRefundedAmount,
        dayPaidGmv: summary.todayPaidGmv,
        dayPaidOrders: summary.todayPaidOrderCount,
        monthLabel: monthPrefix,
        dayLabel: todayPrefix,
        range: {
          startDate: effStart,
          endDate: effEnd,
          isAll: incomeAll || (!effStart && !effEnd),
          orderCount: rangeOrders.length,
          grossPaidGmv: rangeGrossPaidGmv,
          refundedAmount: rangeRefundedAmount,
          paidGmv: rangePaidGmv,
          incomeAmount: rangeIncomeAmount,
          orders: rangeOrders
        }
      },
      patients: patientRows,
      orders,
      referralLogs
    };
  }

  // ==================== 1. 小程序扫码归属（首次归属永久锁定） ====================
  app.post('/api/v1/doctors/bind', auth, (req, res) => {
    const referralCode = String(req.body?.referralCode || req.body?.scene || '').trim();
    if (!referralCode) return fail(res, '缺少医生推荐码');
    const u = req.user;
    const tid = u.tenantId || String(req.headers['x-tenant-id'] || '').trim();
    const result = bindPatientToDoctorFirstWins({
      openid: u.openid || (u.phone ? 'ph_' + u.phone : ''),
      phone: u.phone || '',
      tenantId: tid,
      referralCode
    });
    if (!result.ok) return fail(res, result.message || '医生推荐码无效', 404);
    ok(res, result);
  });

  // 公开/登录态解析推荐码对应的医生信息（供扫码落地展示提示）
  app.get('/api/v1/doctors/resolve/:code', (req, res) => {
    const raw = String(req.params.code || '').trim().replace(/^dr=/i, '').toUpperCase();
    if (!raw) return fail(res, '推荐码为空');
    const cached = resolveCache.get(raw);
    if (cached && cached.exp > Date.now()) {
      return cached.row ? ok(res, cached.row) : fail(res, '医生推荐码无效或已停用', 404);
    }
    const row = db
      .prepare(
        `SELECT s.id, s.name, s.tenant_id tenantId, s.status, t.name tenantName,
                dp.referral_code referralCode, dp.title, dp.department_name departmentName
         FROM doctor_profiles dp
         JOIN staff s ON s.id = dp.staff_id
         LEFT JOIN tenants t ON t.id = s.tenant_id
         WHERE dp.referral_code = ?`
      )
      .get(raw);
    const validRow = row && row.status === 'active' ? row : null;
    if (resolveCache.size > 5000) resolveCache.clear();
    resolveCache.set(raw, { row: validRow, exp: Date.now() + RESOLVE_TTL_MS });
    if (!validRow) return fail(res, '医生推荐码无效或已停用', 404);
    ok(res, validRow);
  });


  function csvCell(v) {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCsv(headers, rows) {
    const lines = [headers.map(csvCell).join(',')];
    for (const r of rows) lines.push(r.map(csvCell).join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function sendCsv(res, filename, headers, rows) {
    const safeName = String(filename || 'export.csv').replace(/[\\/:*?"<>|]/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.send(toCsv(headers, rows));
  }

  function buildDoctorStatementCsv(payload) {
    const doc = payload.doctor || {};
    const inc = payload.income || {};
    const range = inc.range || {};
    const headers = [
      '医生姓名',
      '推荐码',
      '订单号',
      '支付时间',
      '下单时间',
      '患者姓名',
      '联系电话',
      '订单状态',
      '商品明细',
      '订单实付金额(元)',
      '已退款金额(元)',
      '净业绩金额(元)',
      '是否全额退款',
      '分成比例(%)',
      '本单医生收入(元)'
    ];
    const rows = (range.orders || []).map(o => [
      doc.name || '',
      doc.referralCode || '',
      o.orderId || '',
      o.payTime || '',
      o.createdAt || '',
      o.patientName || '',
      o.contactPhone || '',
      o.status || '',
      o.itemsSummary || '',
      Number(o.totalAmount || 0).toFixed(2),
      Number(o.refundedAmount || 0).toFixed(2),
      Number(o.netAmount || 0).toFixed(2),
      o.isFullRefund ? '是' : '否',
      Number(o.commissionRate ?? inc.commissionRate ?? 0),
      Number(o.incomeAmount || 0).toFixed(2)
    ]);
    rows.push([
      `合计（${range.isAll ? '全部时间' : `${range.startDate || '-'} 至 ${range.endDate || '-'}`}）`,
      doc.referralCode || '',
      `${range.orderCount || 0} 笔`,
      '',
      '',
      '',
      '',
      '',
      '',
      Number(range.grossPaidGmv || 0).toFixed(2),
      Number(range.refundedAmount || 0).toFixed(2),
      Number(range.paidGmv || 0).toFixed(2),
      '',
      Number(inc.commissionRate || 0),
      Number(range.incomeAmount || 0).toFixed(2)
    ]);
    const periodTag = range.isAll ? 'all' : `${range.startDate || 'start'}_${range.endDate || 'end'}`;
    return { filename: `医生收入对账单_${doc.name || doc.id}_${periodTag}.csv`, headers, rows };
  }

  // ==================== 2. 医生工作台（医生本人实时查看专属用户、订单与收入） ====================
  app.get('/api/v1/doctors/my-portal', auth, requireRole(R.DOCTOR), (req, res) => {
    const payload = buildPortalPayload(req.user.id, req.query);
    if (!payload) return fail(res, '医生档案不存在', 404);
    ok(res, payload);
  });

  // ==================== 3. 医生列表（管理端按租户查看 + 实时统计与收入） ====================
  app.get('/api/v1/doctors', auth, tenant, requireRole(...MANAGERS, R.DOCTOR), (req, res) => {
    const u = req.user;
    if (u.role === R.DOCTOR) {
      const doc = loadDoctorRow(u.id);
      if (!doc) return ok(res, []);
      return ok(res, [
        {
          ...doc,
          ...buildDoctorStats(doc.id, doc.tenantId, doc.commissionRate),
          miniProgramPath: `/pages/index/index?dr=${doc.referralCode}`
        }
      ]);
    }
    const rows =
      req.tid === 'ALL'
        ? db.prepare('SELECT id FROM staff WHERE role=? ORDER BY created_at DESC').all(R.DOCTOR)
        : db.prepare('SELECT id FROM staff WHERE role=? AND tenant_id=? ORDER BY created_at DESC').all(R.DOCTOR, req.tid);
    const list = rows
      .map(r => loadDoctorRow(r.id))
      .filter(Boolean)
      .map(doc => ({
        ...doc,
        ...buildDoctorStats(doc.id, doc.tenantId, doc.commissionRate),
        miniProgramPath: `/pages/index/index?dr=${doc.referralCode}`
      }));
    ok(res, list);
  });

  // ==================== 4. 指定医生的专属用户、订单与收入详情（管理员钻取或医生本人） ====================
  app.get('/api/v1/doctors/:id/portal', auth, tenant, requireRole(...MANAGERS, R.DOCTOR), (req, res) => {
    const u = req.user;
    const targetId = String(req.params.id || '');
    if (u.role === R.DOCTOR && targetId !== u.id) return fail(res, '仅可查看本人专属用户与订单', 403);
    const doc = loadDoctorRow(targetId);
    if (!doc) return fail(res, '医生不存在', 404);
    if (u.role !== R.PLATFORM && doc.tenantId !== u.tenantId) return fail(res, '无权跨医院查看医生数据', 403);
    ok(res, buildPortalPayload(doc.id, req.query));
  });

  // ==================== 4.1 医生本人导出收入对账单 CSV ====================
  app.get('/api/v1/doctors/my-portal/export', auth, requireRole(R.DOCTOR), (req, res) => {
    const payload = buildPortalPayload(req.user.id, req.query);
    if (!payload) return fail(res, '医生档案不存在', 404);
    const { filename, headers, rows } = buildDoctorStatementCsv(payload);
    recordAudit(req, 'doctor_statement_export', 'doctor', req.user.id, `导出本人收入对账单：${filename}`);
    sendCsv(res, filename, headers, rows);
  });

  // ==================== 4.2 管理端导出全院/平台医生分成汇总对账单 CSV ====================
  app.get('/api/v1/doctors/export-summary', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const rowsDb =
      req.tid === 'ALL'
        ? db.prepare('SELECT id FROM staff WHERE role=? ORDER BY created_at DESC').all(R.DOCTOR)
        : db.prepare('SELECT id FROM staff WHERE role=? AND tenant_id=? ORDER BY created_at DESC').all(R.DOCTOR, req.tid);
    const headers = [
      '医生ID',
      '医生姓名',
      '手机号',
      '所属科室',
      '职称',
      '推荐码',
      '状态',
      '专属用户数',
      '已付款订单数',
      '毛GMV(元)',
      '已退款金额(元)',
      '净GMV(元)',
      '分成比例(%)',
      '累计总收入(元)',
      '本月收入(元)',
      '今日收入(元)'
    ];
    let sumPatients = 0, sumOrders = 0, sumGross = 0, sumRefund = 0, sumNet = 0, sumTotal = 0, sumMonth = 0, sumDay = 0;
    const rows = rowsDb
      .map(r => loadDoctorRow(r.id))
      .filter(Boolean)
      .map(doc => {
        const st = buildDoctorStats(doc.id, doc.tenantId, doc.commissionRate);
        sumPatients += Number(st.boundPatients || 0);
        sumOrders += Number(st.paidOrders || 0);
        sumGross += Number(st.grossPaidGmv || 0);
        sumRefund += Number(st.refundedAmount || 0);
        sumNet += Number(st.paidGmv || 0);
        sumTotal += Number(st.totalIncome || 0);
        sumMonth += Number(st.monthIncome || 0);
        sumDay += Number(st.dayIncome || 0);
        return [
          doc.id,
          doc.name || '',
          doc.phone || '',
          doc.departmentName || '',
          doc.title || '',
          doc.referralCode || '',
          doc.status === 'active' ? '启用' : '停用',
          st.boundPatients || 0,
          st.paidOrders || 0,
          Number(st.grossPaidGmv || 0).toFixed(2),
          Number(st.refundedAmount || 0).toFixed(2),
          Number(st.paidGmv || 0).toFixed(2),
          Number(doc.commissionRate || 0),
          Number(st.totalIncome || 0).toFixed(2),
          Number(st.monthIncome || 0).toFixed(2),
          Number(st.dayIncome || 0).toFixed(2)
        ];
      });
    rows.push([
      '合计',
      `${rows.length} 位医生`,
      '', '', '', '', '',
      sumPatients,
      sumOrders,
      sumGross.toFixed(2),
      sumRefund.toFixed(2),
      sumNet.toFixed(2),
      '',
      sumTotal.toFixed(2),
      sumMonth.toFixed(2),
      sumDay.toFixed(2)
    ]);
    const today = fmt(new Date()).slice(0, 10);
    const filename = `医生分成汇总对账单_${req.tid}_${today}.csv`;
    recordAudit(req, 'doctor_summary_export', 'doctor', req.tid, `导出医生分成汇总对账单（${rows.length - 1} 位医生）`);
    sendCsv(res, filename, headers, rows);
  });

  // ==================== 4.3 指定医生收入对账单导出 CSV（管理员钻取或医生本人） ====================
  app.get('/api/v1/doctors/:id/export', auth, tenant, requireRole(...MANAGERS, R.DOCTOR), (req, res) => {
    const u = req.user;
    const targetId = String(req.params.id || '');
    if (u.role === R.DOCTOR && targetId !== u.id) return fail(res, '仅可导出本人收入对账单', 403);
    const doc = loadDoctorRow(targetId);
    if (!doc) return fail(res, '医生不存在', 404);
    if (u.role !== R.PLATFORM && doc.tenantId !== u.tenantId) return fail(res, '无权跨医院导出医生对账单', 403);
    const payload = buildPortalPayload(doc.id, req.query);
    const { filename, headers, rows } = buildDoctorStatementCsv(payload);
    recordAudit(req, 'doctor_statement_export', 'doctor', doc.id, `导出医生收入对账单：${filename}`);
    sendCsv(res, filename, headers, rows);
  });

  // ==================== 5. 更新医生职称 / 科室 / 擅长 / 订单金额分成比例 ====================
  app.patch('/api/v1/doctors/:id/profile', auth, tenant, requireRole(...MANAGERS, R.DOCTOR), (req, res) => {
    const u = req.user;
    const targetId = String(req.params.id || '');
    if (u.role === R.DOCTOR && targetId !== u.id) return fail(res, '仅可编辑本人医生资料', 403);
    if (u.role !== R.DOCTOR && u.role !== R.PLATFORM && !hasPerm(u, 'doctorService', 'write')) {
      return fail(res, '医生服务写权限未下发', 403);
    }
    const doc = loadDoctorRow(targetId);
    if (!doc) return fail(res, '医生不存在', 404);
    if (u.role !== R.PLATFORM && doc.tenantId !== u.tenantId) return fail(res, '无权跨医院编辑医生资料', 403);
    const b = req.body || {};

    let nextRate = doc.commissionRate;
    if (b.commissionRate !== undefined) {
      if (u.role !== R.PLATFORM && u.role !== R.HOSPITAL) {
        return fail(res, '仅系统管理员与医院管理员可调整用户订单金额分成比例', 403);
      }
      const parsed = normalizeCommissionRate(b.commissionRate);
      if (!Number.isFinite(parsed)) {
        return fail(res, '用户订单金额分成比例须为 0~100 之间的数字');
      }
      nextRate = parsed;
    }

    const title = b.title !== undefined ? String(b.title).trim().slice(0, 40) : doc.title;
    const departmentName = b.departmentName !== undefined ? String(b.departmentName).trim().slice(0, 60) : doc.departmentName;
    const specialty = b.specialty !== undefined ? String(b.specialty).trim().slice(0, 120) : doc.specialty;
    db.prepare('UPDATE doctor_profiles SET title=?, department_name=?, specialty=?, commission_rate=? WHERE staff_id=?').run(
      title,
      departmentName,
      specialty,
      nextRate,
      doc.id
    );
    recordAudit(
      req,
      'doctor_profile_update',
      'doctor',
      doc.id,
      `更新医生档案：${doc.name}（${title || '-'} / ${departmentName || '-'} / 分成比例 ${nextRate}%）`
    );
    resolveCache.delete(String(doc.referralCode || '').toUpperCase());
    ok(res, loadDoctorRow(doc.id));
  });
};
