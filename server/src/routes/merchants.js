'use strict';
/**
 * 多商户与结算领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function merchantRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel } = ctx;

  // ==================== 多商户与结算（P1-1） ====================
  app.get('/api/v1/merchants', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const list = db.prepare(`SELECT * FROM merchants WHERE 1=1 ${tc.sql} ORDER BY type,created_at`).all(...tc.args);
    ok(
      res,
      list.map(m => ({
        ...camel(m),
        productCount: db.prepare('SELECT COUNT(*) c FROM products WHERE merchant_id=?').get(m.id).c,
        orderCount: db.prepare('SELECT COUNT(*) c FROM orders WHERE merchant_id=?').get(m.id).c
      }))
    );
  });
  app.post('/api/v1/merchants', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return fail(res, '请填写店铺名称');
    const type = b.type === 'partner' ? 'partner' : 'self';
    if (type === 'self' && db.prepare("SELECT 1 FROM merchants WHERE tenant_id=? AND type='self'").get(req.tid)) {
      return fail(res, '每个租户只能有一个自营店铺');
    }
    const rate = Number(b.commissionRate) || 0;
    if (rate < 0 || rate > 100) return fail(res, '分成比例应在 0-100 之间');
    const id = genId('m_');
    db.prepare(
      `INSERT INTO merchants (id,tenant_id,name,type,level,contact_name,contact_phone,commission_rate,settlement_cycle,status)
    VALUES (?,?,?,?,?,?,?,?,?,'active')`
    ).run(
      id,
      req.tid,
      name,
      type,
      String(b.level || 'standard'),
      String(b.contactName || ''),
      String(b.contactPhone || ''),
      rate,
      b.settlementCycle === 'weekly' ? 'weekly' : 'monthly'
    );
    recordAudit(req, 'merchant_create', 'merchant', id, `${name}（${type === 'self' ? '自营' : '入驻'}）`);
    ok(res, { id });
  });
  app.patch('/api/v1/merchants/:id', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const m = db.prepare('SELECT * FROM merchants WHERE id=?').get(req.params.id);
    if (!m || (req.tid !== 'ALL' && m.tenant_id !== req.tid)) return fail(res, '店铺不存在', 404);
    const b = req.body || {};
    const rate = b.commissionRate === undefined ? Number(m.commission_rate) : Number(b.commissionRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) return fail(res, '分成比例应在 0-100 之间');
    db.prepare(
      `UPDATE merchants SET name=?,level=?,contact_name=?,contact_phone=?,commission_rate=?,settlement_cycle=?,status=? WHERE id=?`
    ).run(
      b.name ? String(b.name).trim() : m.name,
      b.level || m.level,
      b.contactName !== undefined ? String(b.contactName) : m.contact_name,
      b.contactPhone !== undefined ? String(b.contactPhone) : m.contact_phone,
      rate,
      b.settlementCycle || m.settlement_cycle,
      b.status || m.status,
      m.id
    );
    recordAudit(req, 'merchant_update', 'merchant', m.id, `店铺 ${m.name} 配置更新`);
    ok(res, { id: m.id });
  });

  app.get('/api/v1/settlements', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const period = String(req.query.period || '').trim();
    const rows = db
      .prepare(`SELECT * FROM settlement_bills WHERE 1=1 ${tc.sql}${period ? ' AND period=?' : ''} ORDER BY period DESC`)
      .all(...tc.args, ...(period ? [period] : []));
    ok(res, rows.map(camel));
  });
  // 生成月结账单：按店铺汇总订单商品实付与退款，扣除平台分成（自营分成 0）
  app.post('/api/v1/settlements/generate', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const period = String(req.body?.period || '').trim();
    if (!/^\d{4}-\d{2}$/.test(period)) return fail(res, '账期格式应为 YYYY-MM');
    const merchants = db.prepare("SELECT * FROM merchants WHERE tenant_id=? AND status='active'").all(req.tid);
    let created = 0;
    const tx = db.transaction(() => {
      for (const m of merchants) {
        const o = db
          .prepare(
            `SELECT COUNT(*) c, COALESCE(SUM(goods_amount),0) g
        FROM orders WHERE tenant_id=? AND merchant_id=? AND pay_status='paid' AND status<>'cancelled'
          AND strftime('%Y-%m',created_at)=?`
          )
          .get(req.tid, m.id, period);
        const r = db
          .prepare(
            `SELECT COALESCE(SUM(refund_amount),0) a FROM returns
        WHERE tenant_id=? AND status IN ('refund_processing','refund_succeeded')
          AND strftime('%Y-%m',created_at)=? AND order_id IN (SELECT id FROM orders WHERE merchant_id=?)`
          )
          .get(req.tid, period, m.id);
        const gmv = Math.round(Number(o.g) * 100) / 100;
        const refundAmt = Math.round(Number(r.a) * 100) / 100;
        const commission = Math.round(((gmv * (Number(m.commission_rate) || 0)) / 100) * 100) / 100;
        const net = Math.round((gmv - refundAmt - commission) * 100) / 100;
        db.prepare(
          `INSERT INTO settlement_bills
        (id,tenant_id,merchant_id,period,order_cnt,gmv,refund_amt,commission,settlement_amount,status)
        VALUES (?,?,?,?,?,?,?,?,?,'pending')
        ON CONFLICT(tenant_id,merchant_id,period) DO UPDATE SET
          order_cnt=excluded.order_cnt,gmv=excluded.gmv,refund_amt=excluded.refund_amt,
          commission=excluded.commission,settlement_amount=excluded.settlement_amount`
        ).run(genId('st_'), req.tid, m.id, period, o.c, gmv, refundAmt, commission, net);
        created++;
      }
    });
    tx();
    recordAudit(req, 'settlement_generate', 'tenant', req.tid, `${period} 账期生成 ${created} 张结算单`);
    ok(res, { period, created });
  });
  app.patch('/api/v1/settlements/:id/confirm', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const b = db.prepare('SELECT * FROM settlement_bills WHERE id=?').get(req.params.id);
    if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '结算单不存在', 404);
    if (b.status !== 'pending') return fail(res, '仅待确认结算单可确认');
    db.prepare("UPDATE settlement_bills SET status='confirmed', confirmed_at=? WHERE id=?").run(fmt(new Date()), b.id);
    recordAudit(req, 'settlement_confirm', 'settlement', b.id, `确认账期 ${b.period} 结算金额 ${b.settlement_amount}`);
    ok(res, { id: b.id, status: 'confirmed' });
  });
  app.patch('/api/v1/settlements/:id/pay', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    const b = db.prepare("SELECT * FROM settlement_bills WHERE id=? AND status='confirmed'").get(req.params.id);
    if (!b || (req.tid !== 'ALL' && b.tenant_id !== req.tid)) return fail(res, '仅已确认结算单可打款', 404);
    db.prepare("UPDATE settlement_bills SET status='paid', paid_at=? WHERE id=?").run(fmt(new Date()), b.id);
    recordAudit(req, 'settlement_pay', 'settlement', b.id, `账期 ${b.period} 打款 ${b.settlement_amount}`);
    ok(res, { id: b.id, status: 'paid' });
  });
};
