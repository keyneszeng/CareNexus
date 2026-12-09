'use strict';
/**
 * PRD v1.3 配送员排班负载与考核（4.20 FR-RDR-001~003）
 * + 异常订单工单与赔付留痕（第 12 章 FR-CS-002 / FR-CS-004）
 * + 登录安全审计日志（4.17 FR-SEC-002）
 */
module.exports = function riderManageRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, scopeOf, tenantClause, genId, recordAudit, emitOrderNotification, camel } = ctx;

  // ---- 1. 配送员档案、排班负载与时效考核（FR-RDR-001~003） ----
  app.get('/api/v1/riders/manage', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 's');
    const today = fmt(new Date()).slice(0, 10);
    const riders = db
      .prepare(`SELECT s.id, s.tenant_id, s.name, s.phone, s.status FROM staff s WHERE s.role=? ${tc.sql} ORDER BY s.created_at ASC`)
      .all(R.RIDER, ...tc.args);

    const result = riders.map(r => {
      const scopes = db
        .prepare(
          `SELECT ss.campus_id campusId, c.name campusName, ss.department_id departmentId, d.name deptName
           FROM staff_scopes ss
           LEFT JOIN campuses c ON c.id=ss.campus_id
           LEFT JOIN departments d ON d.id=ss.department_id
           WHERE ss.staff_id=?`
        )
        .all(r.id);
      const shift = db
        .prepare('SELECT * FROM rider_shifts WHERE rider_id=? ORDER BY shift_date DESC, created_at DESC LIMIT 1')
        .get(r.id);
      const activeLoad = db
        .prepare(`SELECT COUNT(*) cnt FROM orders WHERE rider_id=? AND status IN ('assigned','delivering')`)
        .get(r.id).cnt;
      const deliveredOrders = db
        .prepare(`SELECT id, created_at, delivered_at FROM orders WHERE rider_id=? AND status IN ('delivered','completed')`)
        .all(r.id);
      const durations = deliveredOrders
        .map(o => {
          const a = Date.parse(o.created_at);
          const b = Date.parse(o.delivered_at);
          return Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round((b - a) / 60000) : null;
        })
        .filter(v => v !== null);
      const avgDeliveryMin = durations.length ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : 0;
      const onTimeCnt = durations.filter(d => d <= 45).length;
      const onTimeRate = durations.length ? Math.round((onTimeCnt / durations.length) * 100) : 100;
      const exceptionCount = db
        .prepare(
          `SELECT COUNT(*) cnt FROM order_exceptions e
           JOIN orders o ON o.id=e.order_id WHERE o.rider_id=?`
        )
        .get(r.id).cnt;
      return {
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        phone: r.phone,
        status: r.status,
        scopes,
        shiftDate: shift?.shift_date || today,
        shiftSlot: shift?.shift_slot || '08:00-20:00',
        onlineStatus: shift?.online_status || 'online',
        maxLoad: shift?.max_load || 10,
        activeLoad,
        deliveredCount: deliveredOrders.length,
        avgDeliveryMin,
        onTimeRate,
        exceptionCount
      };
    });
    ok(res, result);
  });

  app.post('/api/v1/riders/shifts', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const riderId = String(b.riderId || '').trim();
    if (!riderId) return fail(res, '请选择配送员');
    const rider = db.prepare('SELECT id, name FROM staff WHERE id=? AND tenant_id=? AND role=?').get(riderId, req.tid, R.RIDER);
    if (!rider) return fail(res, '配送员不存在', 404);
    const shiftDate = String(b.shiftDate || fmt(new Date()).slice(0, 10));
    const shiftSlot = String(b.shiftSlot || '08:00-20:00');
    const onlineStatus = ['online', 'busy', 'offline'].includes(b.onlineStatus) ? b.onlineStatus : 'online';
    const maxLoad = Math.max(1, parseInt(b.maxLoad || '10', 10) || 10);
    const id = genId('rs_');
    db.prepare(
      `INSERT INTO rider_shifts (id,tenant_id,rider_id,campus_id,shift_date,shift_slot,online_status,max_load,note,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(id, req.tid, riderId, String(b.campusId || ''), shiftDate, shiftSlot, onlineStatus, maxLoad, String(b.note || ''), fmt(new Date()));
    recordAudit(req, 'rider_shift_save', 'rider', riderId, `更新配送员「${rider.name}」排班 ${shiftDate} ${shiftSlot}（${onlineStatus}，最大负载 ${maxLoad}）`);
    ok(res, { id, riderId, shiftDate, shiftSlot, onlineStatus, maxLoad });
  });

  // ---- 2. 五类异常订单工单与赔付留痕（FR-CS-002 / FR-CS-004） ----
  app.get('/api/v1/order-exceptions', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'e');
    const rows = db
      .prepare(
        `SELECT e.*, o.patient_name, o.bed_no, o.total_amount, o.status order_status
         FROM order_exceptions e
         LEFT JOIN orders o ON o.id=e.order_id
         WHERE 1=1 ${tc.sql} ORDER BY e.created_at DESC LIMIT 100`
      )
      .all(...tc.args)
      .map(r => ({ ...camel(r), compensationAmount: Number(r.compensation_amount || 0) }));
    ok(res, rows);
  });

  app.post('/api/v1/order-exceptions', auth, tenant, requireRole(...MANAGERS, R.RIDER), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const orderId = String(b.orderId || '').trim();
    const exceptionType = String(b.exceptionType || '').trim();
    if (!orderId) return fail(res, '请填写订单号');
    if (!['out_of_stock', 'wrong_item', 'damaged', 'lost', 'overdue'].includes(exceptionType)) {
      return fail(res, '异常类型仅支持缺货/错发/破损/丢件/超时');
    }
    const order = db.prepare('SELECT id, tenant_id, rider_id FROM orders WHERE id=? AND tenant_id=?').get(orderId, req.tid);
    if (!order) return fail(res, '订单不存在', 404);
    if (req.user.role === R.RIDER && order.rider_id !== req.user.id) {
      return fail(res, '配送员仅可上报本人名下订单的配送异常', 403);
    }
    const compensationAmount = Math.max(0, Number(b.compensationAmount || 0) || 0);
    const id = genId('exc_');
    db.prepare(
      `INSERT INTO order_exceptions
       (id,tenant_id,order_id,exception_type,responsibility,resolution,compensation_amount,note,status,operator,created_at)
       VALUES (?,?,?,?,?,?,?,?,'open',?,?)`
    ).run(
      id,
      req.tid,
      orderId,
      exceptionType,
      String(b.responsibility || 'platform'),
      String(b.resolution || 'refund'),
      compensationAmount,
      String(b.note || ''),
      req.user.name || 'system',
      fmt(new Date())
    );
    recordAudit(req, 'order_exception_create', 'order', orderId, `登记异常工单 ${id}（${exceptionType}，赔付 ¥${compensationAmount.toFixed(2)}）`);
    ok(res, { id });
  });

  app.patch('/api/v1/order-exceptions/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM order_exceptions WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '异常工单不存在', 404);
    const b = req.body || {};
    const status = ['open', 'resolved', 'closed'].includes(b.status) ? b.status : row.status;
    const comp = b.compensationAmount !== undefined ? Math.max(0, Number(b.compensationAmount) || 0) : Number(row.compensation_amount || 0);
    const resolvedAt = status === 'resolved' || status === 'closed' ? fmt(new Date()) : row.resolved_at;
    db.prepare('UPDATE order_exceptions SET status=?, resolution=?, compensation_amount=?, note=?, resolved_at=? WHERE id=?').run(
      status,
      b.resolution || row.resolution,
      comp,
      b.note !== undefined ? String(b.note) : row.note,
      resolvedAt,
      row.id
    );
    recordAudit(req, 'order_exception_update', 'order', row.order_id, `更新异常工单 ${row.id} 状态→${status}，赔付 ¥${comp.toFixed(2)}`);
    ok(res, { id: row.id, status });
  });

  // ---- 3. 登录安全审计日志（FR-SEC-002）：仅系统管理员与医院管理员可查看 ----
  app.get('/api/v1/login-logs', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.user.role === R.PLATFORM) {
      const showAll = req.tid === 'ALL' || String(req.query.scope || '') === 'all';
      const tc = showAll ? { sql: '', args: [] } : tenantClause(req.tid);
      const rows = db
        .prepare(`SELECT * FROM login_logs WHERE 1=1 ${tc.sql} ORDER BY id DESC LIMIT 100`)
        .all(...tc.args)
        .map(r => ({ ...camel(r), success: !!r.success }));
      return ok(res, rows);
    }
    const myTid = req.user.tenantId || '';
    if (!myTid) return ok(res, []);
    const rows = db
      .prepare(
        `SELECT * FROM login_logs
         WHERE tenant_id = ? AND role NOT IN ('platform_admin', '')
         ORDER BY id DESC LIMIT 100`
      )
      .all(myTid)
      .map(r => ({ ...camel(r), success: !!r.success }));
    ok(res, rows);
  });

  // ---- 4. 按负载自动派单（FR-DLV-002 / FR-RDR-002） ----
  app.post('/api/v1/orders/:id/auto-assign', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!order || (req.tid !== 'ALL' && order.tenant_id !== req.tid)) return fail(res, '订单不存在', 404);
    if (order.pay_status !== 'paid') return fail(res, '订单尚未支付，无法派单');
    const sc = scopeOf(req);
    if (sc && !sc.departmentIds.includes(order.department_id)) return fail(res, '无权限操作非管辖病区的订单', 403);
    const riders = db
      .prepare(`SELECT id, name FROM staff WHERE tenant_id=? AND role=? AND status='active'`)
      .all(order.tenant_id, R.RIDER);
    if (!riders.length) return fail(res, '当前租户暂无可用配送员');

    const scored = riders.map(r => {
      const shift = db
        .prepare('SELECT online_status, max_load FROM rider_shifts WHERE rider_id=? ORDER BY shift_date DESC, created_at DESC LIMIT 1')
        .get(r.id);
      const onlineStatus = shift?.online_status || 'online';
      const maxLoad = shift?.max_load || 10;
      const activeLoad = db
        .prepare(`SELECT COUNT(*) c FROM orders WHERE rider_id=? AND status IN ('assigned','delivering')`)
        .get(r.id).c;
      const inScope = !!db
        .prepare('SELECT 1 FROM staff_scopes WHERE staff_id=? AND (department_id=? OR campus_id=?)')
        .get(r.id, order.department_id, order.campus_id);
      return { ...r, onlineStatus, maxLoad, activeLoad, inScope };
    });

    const candidates = scored
      .filter(r => r.onlineStatus !== 'offline' && r.activeLoad < r.maxLoad)
      .sort((a, b) => (b.inScope ? 1 : 0) - (a.inScope ? 1 : 0) || a.activeLoad - b.activeLoad);
    if (!candidates.length) return fail(res, '当前在线配送员均已满载，请手动调度或调高负载上限');

    const chosen = candidates[0];
    const nextStatus = ['pending_print', 'printed', 'prepared'].includes(order.status) ? 'assigned' : order.status;
    db.prepare(`UPDATE orders SET rider_id=?, rider_source='self_operated', status=? WHERE id=?`).run(chosen.id, nextStatus, order.id);
    recordAudit(req, 'order_auto_assign', 'order', order.id, `自动按负载派单给「${chosen.name}」（当前在途 ${chosen.activeLoad}/${chosen.maxLoad}）`);
    emitOrderNotification({ ...order, rider_id: chosen.id, status: nextStatus }, 'order_assigned', {
      fromStatus: order.status,
      toStatus: nextStatus,
      riderId: chosen.id,
      title: '智能自动派单成功',
      message: `已按负载自动派单给「${chosen.name}」（在途 ${chosen.activeLoad}/${chosen.maxLoad}）`,
      actorName: req.user.name || ''
    });
    ok(res, { orderId: order.id, riderId: chosen.id, riderName: chosen.name, activeLoad: chosen.activeLoad, maxLoad: chosen.maxLoad });
  });

  // ---- 5. 出院准备清单与随访计划（FR-PAT-002 一期连接接口） ----
  app.post('/api/v1/patient/discharge-plan', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const userId = String(b.userId || b.phone || '').trim();
    const disease = String(b.disease || '术后康复').trim();
    const homeAddress = String(b.homeAddress || '').trim();
    if (!userId) return fail(res, '请提供患者标识（手机号/用户ID）');
    const pid = genId('pat_');
    const planId = genId('fup_');
    const now = fmt(new Date());
    const nextDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const checklist = [
      `${disease}居家护理耗材（无菌敷料/护理垫）`,
      '每日体温与创面观察记录',
      `术后第 7 天（${nextDate}）门诊复诊预约提醒`
    ];
    db.prepare(
      `INSERT INTO patient_profile (id,tenant_id,user_id,disease_tags,discharged_at,followup_status,home_address,created_at)
       VALUES (?,?,?,?,?,'scheduled',?,?)`
    ).run(pid, req.tid, userId, JSON.stringify([disease]), now, homeAddress, now);
    db.prepare(
      `INSERT INTO followup_plan (id,tenant_id,patient_id,planned_at,content_type,status,source,created_at)
       VALUES (?,?,?,?,'rehab','pending','discharge',?)`
    ).run(planId, req.tid, pid, nextDate, now);
    recordAudit(req, 'discharge_plan_create', 'patient_profile', pid, `生成出院准备清单与随访计划（${disease}，下次随访 ${nextDate}）`);
    ok(res, { patientId: pid, planId, disease, nextFollowupDate: nextDate, checklist });
  });
};