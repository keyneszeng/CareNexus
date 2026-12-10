'use strict';
/**
 * 科室业绩报表领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function reportRoutes(app, ctx) {
  const { db, fmt, MANAGERS, ok, fail, auth, requireRole, tenant, scopeOf, tenantClause } = ctx;

  // ============ 科室销售业绩报表（替代消费者积分，评审文档 6.3） ============
  // 口径：归属按收货病区；金额按商品实付（不含配送费）；跨月退款冲减退款发生月；积分按月封账
  app.get('/api/v1/dept-performance', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const month = String(req.query.month || '').trim() || fmt(new Date()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, '月份格式应为 YYYY-MM');
    const campusId = String(req.query.campusId || '');
    const tc = tenantClause(req.tid);
    const extra = campusId ? ' AND campus_id=?' : '';
    const args = [...tc.args, month, ...(campusId ? [campusId] : [])];
    const sc = scopeOf(req);
    const scopeSql = sc
      ? sc.departmentIds.length
        ? ` AND department_id IN (${sc.departmentIds.map(() => '?').join(',')})`
        : ' AND 1=0'
      : '';
    const scopeArgs = sc ? [...sc.departmentIds] : [];

    // 科室与院区名称均以主数据表 name 为准（历史快照或全平台视图下前端无单租户 config 时也能显示中文全称）
    const deptMetaRows = db
      .prepare(`SELECT id,name,code,campus_id FROM departments WHERE 1=1${req.tid === 'ALL' ? '' : ' AND tenant_id=?'}`)
      .all(...(req.tid === 'ALL' ? [] : [req.tid]));
    const deptMeta = new Map(deptMetaRows.map(d => [d.id, d]));

    const campusMetaRows = db
      .prepare(
        `SELECT c.id, c.name, c.tenant_id tenantId, t.name tenantName
         FROM campuses c LEFT JOIN tenants t ON t.id=c.tenant_id
         WHERE 1=1${req.tid === 'ALL' ? '' : ' AND c.tenant_id=?'}
         ORDER BY c.tenant_id, c.id`
      )
      .all(...(req.tid === 'ALL' ? [] : [req.tid]));
    const campusMeta = new Map(campusMetaRows.map(c => [c.id, c]));
    const visibleCampuses = (sc ? campusMetaRows.filter(c => sc.campusIds.includes(c.id)) : campusMetaRows).map(c => ({
      id: c.id,
      name: req.tid === 'ALL' && c.tenantName ? `${c.tenantName} · ${c.name}` : c.name,
      rawName: c.name,
      tenantId: c.tenantId,
      tenantName: c.tenantName || ''
    }));

    const gmvRows = db
      .prepare(
        `SELECT department_id deptId, dept_snapshot deptName, campus_id campusId,
      COUNT(*) orderCnt, COALESCE(SUM(goods_amount),0) gmv
    FROM orders WHERE 1=1 ${tc.sql}${extra}${scopeSql}
      AND strftime('%Y-%m',created_at)=? AND pay_status='paid' AND status<>'cancelled'
    GROUP BY department_id`
      )
      .all(...tc.args, ...(campusId ? [campusId] : []), ...scopeArgs, month);
    const refundScopeSql = sc
      ? sc.departmentIds.length
        ? ` AND r.department_id IN (${sc.departmentIds.map(() => '?').join(',')})`
        : ' AND 1=0'
      : '';
    const refundRows = db
      .prepare(
        `SELECT r.department_id deptId,
      COALESCE(SUM(r.refund_amount - CASE WHEN r.include_delivery_fee=1 THEN COALESCE(o.delivery_fee,0) ELSE 0 END),0) refundAmt
    FROM returns r JOIN orders o ON o.id=r.order_id
    WHERE 1=1 ${tc.sql.replace(/tenant_id/g, 'r.tenant_id')}
      AND strftime('%Y-%m',r.created_at)=? ${campusId ? ' AND r.campus_id=?' : ''}${refundScopeSql}
      AND r.status IN ('refund_processing','refund_succeeded')
    GROUP BY r.department_id`
      )
      .all(...tc.args, month, ...(campusId ? [campusId] : []), ...(sc ? sc.departmentIds : []));
    const refundMap = new Map(refundRows.map(r => [r.deptId, Number(r.refundAmt) || 0]));

    // 上月 GMV 用于环比
    const prev = month.replace(/(\d{4})-(\d{2})/, (_, y, m) =>
      m === '01' ? `${Number(y) - 1}-12` : `${y}-${String(Number(m) - 1).padStart(2, '0')}`
    );
    const prevRows = db
      .prepare(
        `SELECT department_id deptId, COALESCE(SUM(goods_amount),0) gmv
    FROM orders WHERE 1=1 ${tc.sql}${extra}${scopeSql} AND strftime('%Y-%m',created_at)=?
      AND pay_status='paid' AND status<>'cancelled' GROUP BY department_id`
      )
      .all(...tc.args, ...(campusId ? [campusId] : []), ...scopeArgs, prev);
    const prevMap = new Map(prevRows.map(r => [r.deptId, Number(r.gmv) || 0]));

    const list = gmvRows
      .map(r => {
        const t = db
          .prepare('SELECT points_rate,rebate_unit_price FROM tenants WHERE id=?')
          .get(r.campusId ? (db.prepare('SELECT tenant_id FROM campuses WHERE id=?').get(r.campusId) || {}).tenant_id : '');
        const rate = Number(t?.points_rate) || 1;
        const rebateUnit = Number(t?.rebate_unit_price) || 0.01;
        const gmv = Math.round((Number(r.gmv) || 0) * 100) / 100;
        const refund = Math.round((refundMap.get(r.deptId) || 0) * 100) / 100;
        const net = Math.round((gmv - refund) * 100) / 100;
        const points = Math.round(net * rate * 100) / 100;
        const prevGmv = prevMap.get(r.deptId) || 0;
        const sealed = db
          .prepare('SELECT sealed FROM dept_perf_month WHERE tenant_id=? AND dept_id=? AND stat_month=?')
          .get(req.tid === 'ALL' ? '' : req.tid, r.deptId, month);
        const meta = deptMeta.get(r.deptId);
        const resolvedCampusId = r.campusId || meta?.campus_id || '';
        const cMeta = campusMeta.get(resolvedCampusId);
        const snapshot = r.deptName && r.deptName !== r.deptId && r.deptName !== meta?.code ? r.deptName : '';
        return {
          deptId: r.deptId,
          deptName: meta?.name || snapshot || r.deptId,
          campusId: resolvedCampusId,
          campusName: cMeta?.name || resolvedCampusId,
          tenantName: cMeta?.tenantName || '',
          orderCnt: r.orderCnt,
          gmv,
          refundAmt: refund,
          netGmv: net,
          points,
          mom: prevGmv > 0 ? Math.round(((gmv - prevGmv) / prevGmv) * 10000) / 100 : null,
          rebateAmount: Math.round(points * rebateUnit * 100) / 100,
          sealed: !!(sealed && sealed.sealed)
        };
      })
      .sort((a, b) => b.points - a.points);
    ok(res, {
      month,
      list,
      campuses: visibleCampuses,
      pointsRate: 1,
      note: '归属按收货病区；金额为商品实付不含配送费；退款冲减发生月；返还对象为科室活动经费，不是个人'
    });
  });
};
