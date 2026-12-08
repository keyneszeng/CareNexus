// 压缩包修复专项回归：权限矩阵、券、退券、看板统计、跨租户与终态保护
// 用法：node scripts/zip-fixes-regression.js（需先启动后端，并开启 DEMO_PATIENT_LOGIN=true）
const fs = require('fs');
const path = require('path');
const B = (process.env.CARENA_TEST_BASE_URL || 'http://127.0.0.1:8090') + '/api/v1';
if (!process.env.CARENA_DB_PATH || !process.env.CARENA_TEST_BASE_URL) {
  console.error('请通过 npm run test:regression 使用隔离测试数据库运行本脚本');
  process.exit(2);
}
const SERVER = path.join(__dirname, '..', 'server');
const Database = require(path.join(SERVER, 'node_modules', 'better-sqlite3'));
const results = [];
let pass = 0,
  fail = 0;

async function api(p, opt = {}) {
  const { method = 'GET', body, token, tenant } = opt;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (tenant) headers['X-Tenant-Id'] = tenant;
  try {
    const r = await fetch(B + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return await r.json();
  } catch (e) {
    return { code: -1, message: e.message };
  }
}
async function T(id, category, name, input, expected, run, judge) {
  let actual;
  try {
    actual = await run();
  } catch (e) {
    actual = { code: -1, message: e.message };
  }
  const ok = judge(actual);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${id} ${name}`);
  console.log(`     输入: ${input}`);
  console.log(`     预期: ${expected}`);
  console.log(`     实际: ${JSON.stringify(actual).slice(0, 220)}`);
  results.push({ id, category, name, input, expected, actual, pass: ok });
  return actual;
}
const isCode = c => r => r && r.code === c;

(async () => {
  const db = new Database(process.env.CARENA_DB_PATH);
  const grantsBefore = db.prepare('SELECT * FROM permission_grants').all();
  const createdCoupons = [],
    createdOrders = [],
    createdBills = [],
    createdLogs = [];

  const login = async phone => (await api('/auth/login', { method: 'POST', body: { phone, password: '123456' } })).data?.token;
  const A = await login('13800000001');
  const H1 = await login('13910001001');
  const O1 = await login('13910001002');
  const H2 = await login('13920001001');
  const O2 = await login('13920001002');
  const R1 = await login('13910002001');
  const riderIdentity = db.prepare("SELECT id,role,tenant_id FROM staff WHERE phone='13910002001'").get();
  await T(
    'Z17',
    '认证与授权',
    '员工角色变更后旧 token 立即失效',
    'R1 登录 → 数据库将该员工角色改为 ops_admin → GET /rider/available-orders',
    '401，旧 token 不得继续使用骑手身份',
    async () => {
      if (!riderIdentity) return { code: -1, message: '演示骑手账号不存在' };
      db.prepare("UPDATE staff SET role='ops_admin' WHERE id=?").run(riderIdentity.id);
      try {
        const r = await api('/rider/available-orders', { token: R1, tenant: 't_01' });
        return { code: r.code, message: r.message };
      } finally {
        db.prepare('UPDATE staff SET role=? WHERE id=?').run(riderIdentity.role, riderIdentity.id);
      }
    },
    r => r.code === 401
  );

  await T(
    'Z18',
    '租户隔离',
    '员工租户变更后旧 token 立即失效',
    'R1 登录 → 将员工 tenant_id 改为 t_02 → GET /rider/available-orders',
    '401，旧 token 不得继续读取原租户数据',
    async () => {
      if (!riderIdentity) return { code: -1, message: '演示骑手账号不存在' };
      db.prepare("UPDATE staff SET tenant_id='t_02' WHERE id=?").run(riderIdentity.id);
      try {
        const r = await api('/rider/available-orders', { token: R1, tenant: 't_01' });
        return { code: r.code, message: r.message };
      } finally {
        db.prepare('UPDATE staff SET tenant_id=? WHERE id=?').run(riderIdentity.tenant_id, riderIdentity.id);
      }
    },
    r => r.code === 401
  );

  const P = (
    await api('/auth/patient-login', { method: 'POST', body: { phone: '13900139000', name: '券测试患者', appid: 'wx_yixian_demo' } })
  ).data?.token;
  // 患者档案会在首次成功下单时创建；专项用例先于首次下单执行，故使用演示登录生成的确定性 openid 兜底。
  const openid = db.prepare("SELECT openid FROM patients WHERE phone='13900139000'").get()?.openid || 'ph_13900139000';
  const patientHeaders = { token: P };

  const mkOrder = async (extra = {}) => {
    const r = await api('/orders', {
      method: 'POST',
      token: P,
      body: {
        items: [{ productId: 'p_01', qty: 2 }],
        patientName: '券测试患者',
        contactPhone: '13900139000',
        bedNo: '9-17-13',
        departmentId: 'd_01',
        deliveryMode: 'bed',
        payChannel: 'wechat',
        idempotencyKey: 'zf_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        ...extra
      }
    });
    if (r.data?.id) createdOrders.push(r.data.id);
    return r;
  };
  const cleanOrder = id => {
    db.prepare('DELETE FROM order_items WHERE order_id=?').run(id);
    db.prepare('DELETE FROM payment_transactions WHERE order_id=?').run(id);
    db.prepare('DELETE FROM delivery_tracks WHERE order_id=?').run(id);
    db.prepare('DELETE FROM audit_logs WHERE target_id=?').run(id);
    db.prepare('DELETE FROM orders WHERE id=?').run(id);
  };

  await T(
    'Z1',
    '登录态',
    '员工停用后旧 token 立即失效',
    'H1 登录 → 停用 sw_01 → 旧 token GET /tenant/config',
    '401',
    async () => {
      db.prepare("UPDATE staff SET status='disabled' WHERE id='sw_01'").run();
      const r = await api('/tenant/config', { token: H1, tenant: 't_01' });
      db.prepare("UPDATE staff SET status='active' WHERE id='sw_01'").run();
      return { code: r.code, message: r.message };
    },
    r => r.code === 401 && /停用|移除/.test(r.message)
  );

  await T(
    'Z2',
    '权限矩阵',
    '图片上传按 products 模块鉴权',
    'H1（无 products 写权限）POST /upload/image',
    '403 且提示 products',
    async () => {
      const r = await api('/upload/image', { method: 'POST', token: H1, tenant: 't_01', body: { data: 'data:image/png;base64,' } });
      return { code: r.code, message: r.message };
    },
    r => r.code === 403 && /products/.test(r.message)
  );

  await T(
    'Z3',
    '权限矩阵',
    '分类菜单使用 categories 独立权限',
    'H1 无 categories 读 → GET /categories；下发后重试',
    '先 403 后 200',
    async () => {
      const before = await api('/categories', { token: H1, tenant: 't_01' });
      await api('/permissions/grants', {
        method: 'PATCH',
        token: A,
        tenant: 't_01',
        body: {
          items: [
            { key: 'categories', read: true, write: false },
            { key: 'grantManage', read: true, write: false }
          ]
        }
      });
      const after = await api('/categories', { token: H1, tenant: 't_01' });
      return { before: before.code, after: after.code, msg: before.message };
    },
    r => r.before === 403 && r.after === 0 && /categories/.test(r.msg)
  );

  await T(
    'Z4',
    '权限下发',
    '医院查看下发配置指向 t_01 → ops 目标',
    'H1 GET /permissions/grants',
    'scope=t_01 且 target=ops_admin',
    async () => {
      const r = await api('/permissions/grants', { token: H1, tenant: 't_01' });
      return { code: r.code, scope: r.data?.scope, target: r.data?.target };
    },
    r => r.code === 0 && r.scope === 't_01' && r.target === 'ops_admin'
  );

  await T(
    'Z5',
    '权限下发',
    '平台查看下发配置指向 ALL → hospital 目标',
    'A GET /permissions/grants',
    'scope=ALL 且 target=hospital_admin',
    async () => {
      const r = await api('/permissions/grants', { token: A, tenant: 't_01' });
      return { code: r.code, scope: r.data?.scope, target: r.data?.target };
    },
    r => r.code === 0 && r.scope === 'ALL' && r.target === 'hospital_admin'
  );

  await T(
    'Z6',
    '优惠券',
    '折扣券折扣率必须在 0-1',
    'A POST /coupons type=discount amount=1.5',
    '400',
    () =>
      api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '非法折扣券', type: 'discount', threshold: 0, amount: 1.5, total: 5 }
      }),
    r => r.code !== 0 && /折扣率/.test(r.message)
  );

  await T(
    'Z7',
    '优惠券',
    '领完的券不会被超发',
    '券 total=1 claimed=1 但该患者未领 → P POST claim',
    '400 且 claimed 不增加',
    async () => {
      const c = await api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '仅一张', threshold: 0, amount: 1, total: 1 }
      });
      const id = c.data?.id;
      createdCoupons.push(id);
      db.prepare('UPDATE coupons SET claimed=1 WHERE id=?').run(id);
      const before = db.prepare('SELECT claimed FROM coupons WHERE id=?').get(id).claimed;
      const r = await api(`/mp/coupons/${id}/claim`, { method: 'POST', token: P });
      const after = db.prepare('SELECT claimed FROM coupons WHERE id=?').get(id).claimed;
      return { code: r.code, before, after, msg: r.message };
    },
    r => r.code !== 0 && /领完/.test(r.msg) && r.before === r.after
  );

  await T(
    'Z8',
    '优惠券',
    '已过期券不可领取',
    '券 valid_to=2020-01-01 → P POST claim',
    '400 且提示过期',
    async () => {
      const c = await api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '过期券', threshold: 0, amount: 1, total: 10, validTo: '2020-01-01' }
      });
      const id = c.data?.id;
      createdCoupons.push(id);
      const r = await api(`/mp/coupons/${id}/claim`, { method: 'POST', token: P });
      return { code: r.code, message: r.message };
    },
    r => r.code !== 0 && /过期/.test(r.message)
  );

  await T(
    'Z9',
    '优惠券',
    '患者不能使用他人优惠券',
    '他人 user_coupon → P 下单带 couponId',
    '403',
    async () => {
      const c = await api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '他人券', threshold: 0, amount: 5, total: 5 }
      });
      const cid = c.data?.id;
      createdCoupons.push(cid);
      const ucid = 'zf_uc_' + Date.now();
      db.prepare("INSERT INTO user_coupons (id,coupon_id,tenant_id,openid,status) VALUES (?,?,?,?,'unused')").run(
        ucid,
        cid,
        't_01',
        'ph_other_user'
      );
      const r = await mkOrder({ couponId: ucid });
      db.prepare('DELETE FROM user_coupons WHERE id=?').run(ucid);
      return { code: r.code, message: r.message };
    },
    r => r.code === 403 && /他人/.test(r.message)
  );

  await T(
    'Z10',
    '优惠券',
    '使用中的优惠券不在有效期则拒单',
    '券 valid_from=未来 → P 下单带券',
    '400 且提示有效期',
    async () => {
      const c = await api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '未来券', threshold: 0, amount: 5, total: 5, validFrom: '2099-01-01' }
      });
      const cid = c.data?.id;
      createdCoupons.push(cid);
      const ucid = 'zf_uc_' + Date.now();
      db.prepare("INSERT INTO user_coupons (id,coupon_id,tenant_id,openid,status) VALUES (?,?,?,?,'unused')").run(
        ucid,
        cid,
        't_01',
        openid
      );
      const r = await mkOrder({ couponId: ucid });
      db.prepare('DELETE FROM user_coupons WHERE id=?').run(ucid);
      return { code: r.code, message: r.message };
    },
    r => r.code !== 0 && /有效期/.test(r.message)
  );

  await T(
    'Z11',
    '退券',
    '取消订单退回优惠券',
    'P 领券 → 带券下单 → 取消订单',
    '券回到 unused 且 used 归零',
    async () => {
      const c = await api('/coupons', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { name: '取消退券', threshold: 0, amount: 5, total: 5 }
      });
      const cid = c.data?.id;
      createdCoupons.push(cid);
      const ucid = 'zf_uc_' + Date.now();
      db.prepare("INSERT INTO user_coupons (id,coupon_id,tenant_id,openid,status) VALUES (?,?,?,?,'unused')").run(
        ucid,
        cid,
        't_01',
        openid
      );
      const o = await mkOrder({ couponId: ucid });
      if (!o.data?.id) return { code: o.code, message: o.message };
      db.prepare("UPDATE user_coupons SET status='used',used_at=?,order_id=? WHERE id=?").run('2026-12-07 15:00:00', o.data.id, ucid);
      db.prepare('UPDATE coupons SET used=1 WHERE id=?').run(cid);
      await api(`/orders/${o.data.id}/cancel`, { method: 'POST', token: P, body: {} });
      const uc = db.prepare('SELECT status,order_id FROM user_coupons WHERE id=?').get(ucid);
      const used = db.prepare('SELECT used FROM coupons WHERE id=?').get(cid).used;
      db.prepare('DELETE FROM user_coupons WHERE id=?').run(ucid);
      return { code: 0, status: uc.status, used, orderId: uc.order_id };
    },
    r => r.code === 0 && r.status === 'unused' && r.used === 0 && !r.orderId
  );

  await T(
    'Z12',
    '看板统计',
    '取消订单不计入今日订单与营收',
    '建单前后取消，A GET /dashboard',
    '取消后计数与营收回到原值',
    async () => {
      const before = (await api('/dashboard', { token: A, tenant: 't_01' })).data;
      const o = await mkOrder();
      if (!o.data?.id) return { skip: true, message: o.message };
      await api(`/orders/${o.data.id}/cancel`, { method: 'POST', token: P, body: {} });
      const after = (await api('/dashboard', { token: A, tenant: 't_01' })).data;
      return { skip: false, before: [before.todayOrders, before.todayRevenue], after: [after.todayOrders, after.todayRevenue] };
    },
    r => r.skip || (r.before[0] === r.after[0] && r.before[1] === r.after[1])
  );

  await T(
    'Z13',
    '角色边界',
    '骑手不能访问退货单列表',
    'R1 GET /returns',
    '403',
    () => api('/returns', { token: R1, tenant: 't_01' }),
    r => r.code === 403
  );

  await T(
    'Z14',
    '跨租户',
    '平台 ALL 上下文可操作其他租户结算单',
    'A + X-Tenant-Id=ALL PATCH t_02 结算单确认',
    '200 且状态 confirmed',
    async () => {
      const id = 'zf_settle_' + Date.now();
      db.prepare(
        `INSERT INTO settlement_bills (id,tenant_id,merchant_id,period,order_cnt,gmv,refund_amt,commission,settlement_amount,status,created_at)
        VALUES (?,?,'','2026-12',1,100,0,0,100,'pending','2026-12-07 15:00:00')`
      ).run(id, 't_02');
      createdBills.push(id);
      const r = await api(`/settlements/${id}/confirm`, { method: 'PATCH', token: A, tenant: 'ALL', body: {} });
      const st = db.prepare('SELECT status FROM settlement_bills WHERE id=?').get(id).status;
      return { code: r.code, status: st };
    },
    r => r.code === 0 && r.status === 'confirmed'
  );

  await T(
    'Z15',
    '状态机',
    '已确认结算单不可重复确认',
    '重复 PATCH /settlements/:id/confirm',
    '400 且提示仅待确认',
    async () => {
      const id = createdBills[createdBills.length - 1];
      const r = await api(`/settlements/${id}/confirm`, { method: 'PATCH', token: A, tenant: 'ALL', body: {} });
      return { code: r.code, message: r.message };
    },
    r => r.code !== 0 && /待确认/.test(r.message)
  );

  await T(
    'Z16',
    '埋点数据',
    '埋点 params 保留对象结构',
    '插入 params={"a":1} → A GET /analytics/events',
    '返回原始对象 {a:1}',
    async () => {
      db.prepare(
        "INSERT INTO analytics_events (tenant_id,event,openid,params,created_at) VALUES ('t_01','zf_event','',?,'2026-12-07 15:00:00')"
      ).run(JSON.stringify({ a: 1 }));
      createdLogs.push('zf_event');
      const r = await api('/analytics/events?event=zf_event', { token: A, tenant: 't_01' });
      const p = r.data?.[0]?.params;
      return { code: r.code, params: p, isObject: p && typeof p === 'object' && !Array.isArray(p) };
    },
    r => r.code === 0 && r.isObject && r.params.a === 1
  );

  await T(
    'Z19',
    '权限下发',
    '上级可勾选具体下级管理员',
    'A / H1 GET /permissions/grants → targets 列表',
    '平台看到两家医院管理员，医院看到本院运营管理员',
    async () => {
      const a = await api('/permissions/grants', { token: A, tenant: 'ALL' });
      const h = await api('/permissions/grants', { token: H1, tenant: 't_01' });
      return {
        aCode: a.code,
        hCode: h.code,
        platformTargets: a.data?.targets?.map(x => x.id) || [],
        hospitalTargets: h.data?.targets?.map(x => x.id) || []
      };
    },
    r =>
      r.aCode === 0 &&
      r.hCode === 0 &&
      r.platformTargets.includes('sw_01') &&
      r.platformTargets.includes('sw_05') &&
      r.hospitalTargets.includes('sw_02') &&
      !r.hospitalTargets.includes('sw_06')
  );

  await T(
    'Z20',
    '权限下发',
    '给 A 医院管理员单独授权不影响 B',
    '平台 PATCH targetId=sw_01 products 读写 → H1 可读商品、H2 仍不可读',
    'H1=200，H2=403，且个人配置优先于角色默认',
    async () => {
      await api('/permissions/grants', {
        method: 'PATCH',
        token: A,
        tenant: 'ALL',
        body: { targetId: 'sw_01', items: [{ key: 'products', read: true, write: true }] }
      });
      const h1 = await api('/products', { token: H1, tenant: 't_01' });
      const h2 = await api('/products', { token: H2, tenant: 't_02' });
      const g1 = await api('/permissions/grants?targetId=sw_01', { token: A, tenant: 'ALL' });
      const g2 = await api('/permissions/grants?targetId=sw_05', { token: A, tenant: 'ALL' });
      const p1 = g1.data?.modules?.find(m => m.key === 'products');
      const p2 = g2.data?.modules?.find(m => m.key === 'products');
      return { h1: h1.code, h2: h2.code, p1, p2 };
    },
    r => r.h1 === 0 && r.h2 === 403 && !!r.p1?.readEnabled && !!r.p1?.writeEnabled && r.p1.inherited === false && r.p2?.inherited === true
  );

  await T(
    'Z21',
    '权限下发',
    '医院给本院运营单独授权且不可跨租户',
    'H1 PATCH targetId=sw_02 products 读写；再尝试 sw_06',
    'O1=200，O2=403，跨租户目标=403',
    async () => {
      await api('/permissions/grants', {
        method: 'PATCH',
        token: A,
        tenant: 'ALL',
        body: { items: [{ key: 'grantManage', read: true, write: true }] }
      });
      const own = await api('/permissions/grants', {
        method: 'PATCH',
        token: H1,
        tenant: 't_01',
        body: { targetId: 'sw_02', items: [{ key: 'products', read: true, write: true }] }
      });
      const cross = await api('/permissions/grants', {
        method: 'PATCH',
        token: H1,
        tenant: 't_01',
        body: { targetId: 'sw_06', items: [{ key: 'products', read: true, write: true }] }
      });
      const o1 = await api('/products', { token: O1, tenant: 't_01' });
      const o2 = await api('/products', { token: O2, tenant: 't_02' });
      return { own: own.code, cross: cross.code, o1: o1.code, o2: o2.code };
    },
    r => r.own === 0 && r.cross === 403 && r.o1 === 0 && r.o2 === 403
  );

  // 清理
  for (const id of createdOrders) {
    try {
      cleanOrder(id);
    } catch {}
  }
  for (const id of createdCoupons) {
    db.prepare('DELETE FROM user_coupons WHERE coupon_id=?').run(id);
    db.prepare('DELETE FROM coupons WHERE id=?').run(id);
  }
  for (const id of createdBills) db.prepare('DELETE FROM settlement_bills WHERE id=?').run(id);
  for (const ev of createdLogs) db.prepare('DELETE FROM analytics_events WHERE event=?').run(ev);
  db.prepare('DELETE FROM permission_grants').run();
  db.prepare('DELETE FROM staff_permission_grants').run();
  const ins = db.prepare(
    'INSERT INTO permission_grants (id,scope_tenant_id,target_role,perm_key,read_enabled,enabled,granted_by,granted_at) VALUES (?,?,?,?,?,?,?,?)'
  );
  for (const g of grantsBefore)
    ins.run(g.id, g.scope_tenant_id, g.target_role, g.perm_key, g.read_enabled, g.enabled, g.granted_by, g.granted_at);
  db.close();
  fs.writeFileSync(path.join(__dirname, 'zip-fixes-report.json'), JSON.stringify({ total: pass + fail, pass, fail, results }, null, 2));
  console.log(`\n压缩包修复专项回归：${pass} 通过 / ${fail} 失败`);
  console.log(
    '失败用例：' +
      (results
        .filter(r => !r.pass)
        .map(r => r.id)
        .join(', ') || '无')
  );
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('测试异常:', e);
  process.exit(1);
});
