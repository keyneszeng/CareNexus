'use strict';
/**
 * PRD 补齐接口领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function prdExtraRoutes(app, ctx) {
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
    getTenantOrFail,
    genId,
    recordAudit,
    invAvailable,
    trackEvent,
    camel
  } = ctx;

  // ==================== PRD v1.0 补齐接口 ====================
  // FR-INV-001 / FR-INV-003：院区 × 店铺 × 仓库三维库存台账与低库存预警
  app.get('/api/v1/inventory', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    let sql = `SELECT i.*,p.name product_name,p.sku,p.category,p.safety_stock p_safety,c.name campus_name,m.name merchant_name
    FROM inventory i JOIN products p ON p.id=i.product_id
    LEFT JOIN campuses c ON c.id=i.campus_id LEFT JOIN merchants m ON m.id=i.merchant_id
    WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'i.tenant_id')}`;
    const args = [...tc.args];
    if (req.query.campusId) {
      sql += ' AND i.campus_id=?';
      args.push(req.query.campusId);
    }
    if (req.query.productId) {
      sql += ' AND i.product_id=?';
      args.push(req.query.productId);
    }
    const rows = db.prepare(sql + ' ORDER BY i.campus_id,p.name').all(...args);
    ok(
      res,
      rows.map(r => ({
        ...camel(r),
        available: invAvailable(r),
        lowStock: invAvailable(r) <= Number(r.safety_qty || r.p_safety || 0)
      }))
    );
  });

  app.get('/api/v1/inventory/alerts', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db
      .prepare(
        `SELECT i.*,p.name product_name,p.sku,c.name campus_name
    FROM inventory i JOIN products p ON p.id=i.product_id LEFT JOIN campuses c ON c.id=i.campus_id
    WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'i.tenant_id')}`
      )
      .all(...tc.args)
      .filter(r => invAvailable(r) <= Number(r.safety_qty || 0))
      .sort((a, b) => invAvailable(a) - invAvailable(b));
    // 预警列表可直接跳转补货：带 productId / campusId
    ok(
      res,
      rows.map(r => ({
        productId: r.product_id,
        campusId: r.campus_id,
        productName: r.product_name,
        sku: r.sku,
        campusName: r.campus_name,
        available: invAvailable(r),
        safety: Number(r.safety_qty || 0)
      }))
    );
  });

  // FR-PAY-003：支付流水独立成表，按日对账，差异进入异常列表
  app.get('/api/v1/payments/transactions', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM payment_transactions WHERE 1=1 ${tc.sql} ORDER BY created_at DESC`).all(...tc.args);
    ok(res, rows.map(camel));
  });

  app.get('/api/v1/payments/reconcile', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const date = String(req.query.date || fmt(new Date()).slice(0, 10));
    const tc = tenantClause(req.tid);
    const orders = db
      .prepare(
        `SELECT id,tenant_id,total_amount,pay_time FROM orders
    WHERE 1=1 ${tc.sql} AND pay_status='paid' AND substr(COALESCE(pay_time,created_at),1,10)=?`
      )
      .all(...tc.args, date);
    const txs = db
      .prepare(
        `SELECT * FROM payment_transactions
    WHERE 1=1 ${tc.sql} AND status='success' AND substr(COALESCE(paid_at,created_at),1,10)=?`
      )
      .all(...tc.args, date);
    const txByOrder = new Map(txs.map(t => [t.order_id, t]));
    const orderIds = new Set(orders.map(o => o.id));
    const exceptions = [];
    for (const o of orders) {
      const tx = txByOrder.get(o.id);
      if (!tx) exceptions.push({ type: 'missing_transaction', orderId: o.id, amount: Number(o.total_amount) });
      else if (Math.abs(Number(tx.amount) - Number(o.total_amount)) > 0.01) {
        exceptions.push({
          type: 'amount_mismatch',
          orderId: o.id,
          txId: tx.id,
          orderAmount: Number(o.total_amount),
          txAmount: Number(tx.amount)
        });
        db.prepare("UPDATE payment_transactions SET reconcile_status='exception' WHERE id=?").run(tx.id);
      } else {
        db.prepare(
          "UPDATE payment_transactions SET reconcile_status='matched',reconcile_note='' WHERE id=? AND reconcile_status<>'resolved'"
        ).run(tx.id);
      }
    }
    for (const t of txs) {
      if (!orderIds.has(t.order_id)) {
        exceptions.push({ type: 'missing_order', orderId: t.order_id, txId: t.id, amount: Number(t.amount) });
        db.prepare("UPDATE payment_transactions SET reconcile_status='exception' WHERE id=?").run(t.id);
      }
    }
    ok(res, {
      date,
      orderCount: orders.length,
      txCount: txs.length,
      matched: orders.length - exceptions.filter(e => e.type !== 'missing_order').length,
      exceptionCount: exceptions.length,
      exceptions
    });
  });

  app.post('/api/v1/payments/reconcile/:id/resolve', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tx = db.prepare('SELECT * FROM payment_transactions WHERE id=?').get(req.params.id);
    if (!tx || (req.tid !== 'ALL' && tx.tenant_id !== req.tid)) return fail(res, '流水不存在', 404);
    const note = String(req.body?.note || '').trim();
    if (!note) return fail(res, '请填写差异处理说明');
    db.prepare("UPDATE payment_transactions SET reconcile_status='resolved',reconcile_note=? WHERE id=?").run(note, tx.id);
    recordAudit(req, 'reconcile_resolve', 'payment_transaction', tx.id, `对账差异处理：${note}`);
    ok(res, { id: tx.id, reconcileStatus: 'resolved', note });
  });

  // FR-RCD-001：病区推荐映射配置（专属商品 / 科室标签 / 场景包），权重与排序可维护
  app.get('/api/v1/recommendation-rules', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    let sql = `SELECT r.*,d.name department_name FROM recommendation_rules r
    LEFT JOIN departments d ON d.id=r.department_id WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'r.tenant_id')}`;
    const args = [...tc.args];
    if (req.query.departmentId) {
      sql += ' AND r.department_id=?';
      args.push(req.query.departmentId);
    }
    ok(
      res,
      db
        .prepare(sql + ' ORDER BY r.department_id,r.sort DESC,r.weight DESC')
        .all(...args)
        .map(camel)
    );
  });

  app.post('/api/v1/recommendation-rules', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const dept = db.prepare('SELECT * FROM departments WHERE id=? AND tenant_id=?').get(b.departmentId, req.tid);
    if (!dept) return fail(res, '病区不存在', 404);
    const type = String(b.ruleType || '');
    if (!['specific_product', 'dept_tag', 'scene_pack'].includes(type)) return fail(res, '规则类型无效');
    const refId = String(b.refId || '').trim(),
      refValue = String(b.refValue || '').trim();
    if (type === 'specific_product') {
      const p = db.prepare('SELECT 1 FROM products WHERE id=? AND tenant_id=?').get(refId, req.tid);
      if (!p) return fail(res, '推荐商品不存在', 404);
    } else if (!refValue) return fail(res, '请填写标签或场景包名称');
    const id = genId('rr_');
    db.prepare(
      `INSERT INTO recommendation_rules
    (id,tenant_id,department_id,rule_type,ref_id,ref_value,weight,sort,status)
    VALUES (?,?,?,?,?,?,?,?,'active')`
    ).run(id, req.tid, dept.id, type, refId, refValue, parseInt(b.weight, 10) || 0, parseInt(b.sort, 10) || 0);
    recordAudit(req, 'recommend_rule_create', 'recommendation_rule', id, `${dept.name} 新增 ${type} 规则`);
    ok(res, { id });
  });

  app.patch('/api/v1/recommendation-rules/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM recommendation_rules WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '规则不存在', 404);
    const b = req.body || {};
    const before = { status: r.status, weight: r.weight, sort: r.sort, refId: r.ref_id, refValue: r.ref_value };
    db.prepare(`UPDATE recommendation_rules SET ref_id=?,ref_value=?,weight=?,sort=?,status=? WHERE id=?`).run(
      b.refId !== undefined ? String(b.refId) : r.ref_id,
      b.refValue !== undefined ? String(b.refValue) : r.ref_value,
      b.weight !== undefined ? parseInt(b.weight, 10) || 0 : r.weight,
      b.sort !== undefined ? parseInt(b.sort, 10) || 0 : r.sort,
      b.status !== undefined ? String(b.status) : r.status,
      r.id
    );
    recordAudit(req, 'recommend_rule_update', 'recommendation_rule', r.id, `更新病区推荐规则 ${r.id}`, {
      before,
      after: { status: b.status ?? r.status, weight: b.weight ?? r.weight, sort: b.sort ?? r.sort }
    });
    ok(res, { id: r.id, updated: true });
  });

  app.delete('/api/v1/recommendation-rules/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const r = db.prepare('SELECT * FROM recommendation_rules WHERE id=?').get(req.params.id);
    if (!r || (req.tid !== 'ALL' && r.tenant_id !== req.tid)) return fail(res, '规则不存在', 404);
    db.prepare('DELETE FROM recommendation_rules WHERE id=?').run(r.id);
    recordAudit(req, 'recommend_rule_delete', 'recommendation_rule', r.id, `删除病区推荐规则 ${r.id}`, {
      before: { ruleType: r.rule_type, refId: r.ref_id, refValue: r.ref_value },
      after: null
    });
    ok(res, { id: r.id, deleted: true });
  });

  // FR-DLV-004：配送说明按四条结构化配置，版本递增驱动小程序首次弹窗
  app.patch('/api/v1/tenant/delivery-notice', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const keys = ['time', 'handover', 'fee', 'refund'];
    const labels = { time: '配送时段', handover: '交接规范', fee: '配送费用', refund: '退换政策' };
    const b = req.body || {};
    const title = String(b.title || '').trim();
    if (!title) return fail(res, '弹窗标题不能为空');
    const items = keys.map(k => ({ key: k, label: labels[k], content: String(b.items?.[k] || b[k] || '').trim() }));
    if (items.some(i => !i.content)) return fail(res, '配送说明四条款均需填写');
    const t = getTenantOrFail(req.tid);
    db.prepare(
      `UPDATE tenants SET delivery_notice_title=?,delivery_notice_items=?,delivery_notice_version=delivery_notice_version+1 WHERE id=?`
    ).run(title, JSON.stringify(items), req.tid);
    const after = { title, items, version: Number(t?.delivery_notice_version || 1) + 1 };
    recordAudit(req, 'delivery_notice_update', 'tenant', req.tid, '更新配送说明四条配置', {
      before: { title: t?.delivery_notice_title, version: t?.delivery_notice_version },
      after
    });
    ok(res, after);
  });

  // FR-RPT-004：月结积分 → 财务审核 → 返还单 → 打款/挂账 → 科室使用登记
  app.get('/api/v1/rebate-bills', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    let sql = `SELECT b.*,d.name department_name FROM rebate_bills b
    LEFT JOIN departments d ON d.id=b.department_id WHERE 1=1 ${tc.sql.replace(/(\w+\.)?tenant_id/g, 'b.tenant_id')}`;
    const args = [...tc.args];
    if (req.query.month) {
      sql += ' AND b.month=?';
      args.push(req.query.month);
    }
    ok(
      res,
      db
        .prepare(sql + ' ORDER BY b.month DESC,b.created_at DESC')
        .all(...args)
        .map(camel)
    );
  });

  app.post('/api/v1/rebate-bills/generate', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const month = String(req.body?.month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, '月份格式应为 YYYY-MM');
    const t = getTenantOrFail(req.tid);
    if (!t) return fail(res, '租户不存在', 404);
    const rows = db
      .prepare(
        `SELECT o.department_id deptId,d.name deptName,
    COALESCE(SUM(o.goods_amount),0) gmv
    FROM orders o LEFT JOIN departments d ON d.id=o.department_id
    WHERE o.tenant_id=? AND o.pay_status='paid' AND o.status<>'cancelled'
      AND strftime('%Y-%m',o.created_at)=?
    GROUP BY o.department_id`
      )
      .all(req.tid, month);
    const refunds = db
      .prepare(
        `SELECT r.department_id deptId,
      COALESCE(SUM(r.refund_amount - CASE WHEN r.include_delivery_fee=1 THEN COALESCE(o.delivery_fee,0) ELSE 0 END),0) amt
    FROM returns r LEFT JOIN orders o ON o.id=r.order_id
    WHERE r.tenant_id=? AND strftime('%Y-%m',r.created_at)=? AND r.status IN ('refund_processing','refund_succeeded')
    GROUP BY r.department_id`
      )
      .all(req.tid, month);
    const refundMap = new Map(refunds.map(r => [r.deptId, Number(r.amt) || 0]));
    const rate = Number(t.points_rate) || 1,
      unit = Number(t.rebate_unit_price) || 0.01;
    const created = [];
    const tx = db.transaction(() => {
      for (const r of rows) {
        const net = Math.max(0, Math.round((Number(r.gmv) - (refundMap.get(r.deptId) || 0)) * 100) / 100);
        const points = Math.round(net * rate * 100) / 100;
        const amount = Math.round(points * unit * 100) / 100;
        const id = genId('rb_');
        const info = db
          .prepare(
            `INSERT OR IGNORE INTO rebate_bills
        (id,tenant_id,month,department_id,points,amount,status) VALUES (?,?,?,?,?,?,'draft')`
          )
          .run(id, req.tid, month, r.deptId, points, amount);
        if (info.changes) created.push({ id, deptId: r.deptId, deptName: r.deptName, points, amount });
      }
    });
    tx();
    recordAudit(req, 'rebate_generate', 'rebate_bill', month, `生成 ${month} 科室返还单 ${created.length} 份`);
    ok(res, { month, created });
  });

  app.patch('/api/v1/rebate-bills/:id/review', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
    if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
    if (b.status !== 'draft') return fail(res, '当前状态不可审核');
    if (!String(req.body?.approve || '').trim()) return fail(res, '请填写财务审核意见');
    db.prepare("UPDATE rebate_bills SET status='approved',finance_reviewer=?,reviewed_at=? WHERE id=?").run(
      req.body.approve,
      fmt(new Date()),
      b.id
    );
    recordAudit(req, 'rebate_review', 'rebate_bill', b.id, `财务审核通过：${req.body.approve}`, {
      before: { status: b.status },
      after: { status: 'approved' }
    });
    ok(res, { id: b.id, status: 'approved' });
  });

  app.patch('/api/v1/rebate-bills/:id/pay', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
    if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
    if (b.status !== 'approved') return fail(res, '请先完成财务审核');
    if (b.payment_status !== 'unpaid') return fail(res, '该返还单已完成打款或挂账');
    const mode = String(req.body?.mode || 'paid');
    if (!['paid', 'on_account', '挂在账'].includes(mode)) return fail(res, '处理方式无效');
    const normMode = mode === 'on_account' || mode === '挂在账' ? 'on_account' : 'paid';
    db.prepare('UPDATE rebate_bills SET payment_status=?,paid_at=? WHERE id=?').run(normMode, fmt(new Date()), b.id);
    recordAudit(req, 'rebate_pay', 'rebate_bill', b.id, `返还处理：${normMode}`, {
      before: { paymentStatus: b.payment_status },
      after: { paymentStatus: normMode }
    });
    ok(res, { id: b.id, paymentStatus: normMode });
  });

  app.patch('/api/v1/rebate-bills/:id/usage', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const b = db.prepare('SELECT * FROM rebate_bills WHERE id=?').get(req.params.id);
    if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '返还单不存在', 404);
    if (b.payment_status === 'unpaid') return fail(res, '尚未完成返还，不能登记使用');
    const note = String(req.body?.note || '').trim();
    if (!note) return fail(res, '请填写科室活动使用登记');
    db.prepare('UPDATE rebate_bills SET usage_note=? WHERE id=?').run(note, b.id);
    recordAudit(req, 'rebate_usage', 'rebate_bill', b.id, `科室活动使用登记：${note}`, {
      before: { usageNote: b.usage_note },
      after: { usageNote: note }
    });
    ok(res, { id: b.id, usageNote: note });
  });

  // 第 7 章埋点：小程序上报 + 后台查询；只记录业务参数，不做个人画像
  app.post('/api/v1/mp/analytics', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.body?.appid || req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    const event = String(req.body?.event || '');
    const allowed = [
      'home_view',
      'scene_click',
      'product_view',
      'product_click',
      'add_to_cart',
      'checkout_fail',
      'payment_success',
      'payment_fail',
      'delivery_duration',
      'refund'
    ];
    if (!allowed.includes(event)) return fail(res, '埋点事件未定义');
    trackEvent(t.id, event, req.body?.openid || '', req.body?.params || {});
    ok(res, { recorded: true });
  });

  app.get('/api/v1/analytics/events', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
    let sql = `SELECT * FROM analytics_events WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    if (req.query.event) {
      sql += ' AND event=?';
      args.push(req.query.event);
    }
    const rows = db
      .prepare(sql + ' ORDER BY created_at DESC,id DESC LIMIT ' + limit)
      .all(...args)
      .map(r => {
        let params = {};
        try {
          params = JSON.parse(r.params || '{}');
        } catch {}
        return { ...camel(r), params };
      });
    ok(res, rows);
  });

  // FR-STF-003：接口定义保留，本期不开放职工身份额度
  app.get('/api/v1/audience/quota', auth, (req, res) =>
    ok(res, { enabled: false, quota: 0, message: '职工身份额度接口已预留，本期未开放' })
  );

  // 操作审计日志（P0-5）：仅系统管理员与医院管理员可查看；
  // 系统管理员可查看全系统日志，医院管理员仅可查看归属于其名下医院账号的日志
  app.get('/api/v1/audit-logs', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
    if (req.user.role === R.PLATFORM) {
      const showAll = req.tid === 'ALL' || String(req.query.scope || '') === 'all';
      const rows = showAll
        ? db
            .prepare(
              `SELECT a.*, COALESCE(t.name, '') AS tenant_name
               FROM audit_logs a
               LEFT JOIN tenants t ON t.id = COALESCE(NULLIF(a.actor_tenant_id, ''), a.tenant_id)
               ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
            )
            .all(limit)
        : db
            .prepare(
              `SELECT a.*, COALESCE(t.name, '') AS tenant_name
               FROM audit_logs a
               LEFT JOIN tenants t ON t.id = COALESCE(NULLIF(a.actor_tenant_id, ''), a.tenant_id)
               WHERE a.tenant_id = ? OR a.actor_tenant_id = ?
               ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
            )
            .all(req.tid, req.tid, limit);
      return ok(res, rows.map(camel));
    }
    const myTid = req.user.tenantId || '';
    if (!myTid) return ok(res, []);
    const rows = db
      .prepare(
        `SELECT a.*, COALESCE(t.name, '') AS tenant_name
         FROM audit_logs a
         LEFT JOIN tenants t ON t.id = COALESCE(NULLIF(a.actor_tenant_id, ''), a.tenant_id)
         WHERE a.actor_role NOT IN ('platform_admin', '')
           AND (
             a.actor_tenant_id = ?
             OR (a.actor_tenant_id = '' AND a.actor_id = '' AND a.tenant_id = ?)
             OR (a.actor_id <> '' AND EXISTS (SELECT 1 FROM staff s WHERE s.id = a.actor_id AND s.tenant_id = ?))
           )
         ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
      )
      .all(myTid, myTid, myTid, limit);
    ok(res, rows.map(camel));
  });
};
