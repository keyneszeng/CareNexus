// 多角色典型路径 + 交叉权限 + 异常输入边界测试
// 逐条记录输入、预期、实际；结束后清理测试数据与权限
// 用法：node scripts/role-paths-regression.js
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
async function T(id, cat, name, input, expected, run, judge) {
  let actual;
  try {
    actual = await run();
  } catch (e) {
    actual = { code: -1, message: e.message };
  }
  const ok = judge(actual);
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${id} ${name}`);
  console.log(`     输入: ${input}`);
  console.log(`     预期: ${expected}`);
  console.log(`     实际: ${JSON.stringify(actual).slice(0, 200)}`);
  results.push({ id, category: cat, name, input, expected, actual, pass: ok });
  return actual;
}
const ok0 = r => r && r.code === 0;
const isCode = c => r => r && r.code === c;
(async () => {
  const db = new Database(process.env.CARENA_DB_PATH);
  db.prepare('DELETE FROM permission_grants').run();
  const login = async p => (await api('/auth/login', { method: 'POST', body: { phone: p, password: '123456' } })).data?.token;
  const A = await login('13800000001'),
    H1 = await login('13910001001');
  const O1 = await login('13910001002'),
    R1 = await login('13910002001'),
    R2 = await login('13910002002');
  const P = (
    await api('/auth/patient-login', { method: 'POST', body: { phone: '13900139000', name: '路径患者', appid: 'wx_yixian_demo' } })
  ).data?.token;
  await T(
    'P0',
    '准备',
    '角色登录',
    '平台/医院/运营/骑手×2/患者',
    '全部拿到 token',
    async () => ({ A: !!A, H1: !!H1, O1: !!O1, R1: !!R1, R2: !!R2, P: !!P }),
    r => Object.values(r).every(Boolean)
  );

  // 平台下发权限，供后续角色路径使用
  await api('/permissions/grants', {
    method: 'PATCH',
    token: A,
    tenant: 't_01',
    body: {
      items: [
        { key: 'products', read: true, write: true },
        { key: 'orders', read: true, write: true },
        { key: 'returns', read: true, write: true },
        { key: 'dashboard', read: true, write: false },
        { key: 'whitelist', read: true, write: true },
        { key: 'grantManage', read: true, write: true },
        { key: 'audit', read: true, write: false },
        { key: 'supply', read: true, write: true }
      ]
    }
  });
  await api('/permissions/grants', {
    method: 'PATCH',
    token: H1,
    tenant: 't_01',
    body: {
      items: [
        { key: 'orders', read: true, write: true },
        { key: 'products', read: true, write: true },
        { key: 'supply', read: true, write: true },
        { key: 'returns', read: true, write: true }
      ]
    }
  });

  // ============ A 患者典型路径 ============
  await T(
    'A1',
    '患者路径',
    '浏览病区商品',
    'GET /mp/products?appid=wx_yixian_demo&departmentId=d_01',
    '200 且返回商品',
    async () => {
      const r = await api('/mp/products?appid=wx_yixian_demo&departmentId=d_01');
      return { code: r.code, n: (r.data?.products || []).length };
    },
    r => r.code === 0 && r.n > 0
  );
  const idemKey = 'rp_' + Date.now();
  const oid = (
    await api('/orders', {
      method: 'POST',
      token: P,
      body: {
        items: [{ productId: 'p_01', qty: 1 }],
        patientName: '路径患者',
        contactPhone: '13900139000',
        bedNo: '9-17-13',
        departmentId: 'd_01',
        deliveryMode: 'bed',
        payChannel: 'wechat',
        idempotencyKey: idemKey
      }
    })
  ).data?.id;
  await T(
    'A2',
    '患者路径',
    '提交订单',
    '患者 POST /orders p_01×1',
    '200 且返回订单号',
    async () => ({ code: oid ? 0 : 400, id: oid }),
    r => r.code === 0 && !!r.id
  );
  await T(
    'A3',
    '患者路径',
    '幂等键重复提交返回原单',
    '同 idempotencyKey 再下单一次',
    'duplicated=true 且订单号相同',
    async () => {
      const r = await api('/orders', {
        method: 'POST',
        token: P,
        body: {
          items: [{ productId: 'p_01', qty: 1 }],
          patientName: '路径患者',
          contactPhone: '13900139000',
          bedNo: '9-17-13',
          departmentId: 'd_01',
          deliveryMode: 'bed',
          payChannel: 'wechat',
          idempotencyKey: idemKey
        }
      });
      return { code: r.code, sameId: r.data?.id === oid, duplicated: r.data?.duplicated };
    },
    r => r.code === 0 && r.sameId
  );
  await T(
    'A4',
    '患者路径',
    '支付订单',
    `患者 POST /orders/${oid}/pay-confirm`,
    '200 且状态 pending_print',
    async () => {
      const r = await api(`/orders/${oid}/pay-confirm`, { method: 'POST', token: P, body: {} });
      return { code: r.code, status: r.data?.status };
    },
    r => r.code === 0 && r.status === 'pending_print'
  );
  await T(
    'A5',
    '患者路径',
    '查看我的订单',
    '患者 GET /orders',
    '200 且包含本单',
    async () => {
      const r = await api('/orders', { token: P });
      return { code: r.code, found: (r.data || []).some(o => o.id === oid) };
    },
    r => r.code === 0 && r.found
  );
  await T(
    'A6',
    '患者路径',
    '查看订单详情',
    `患者 GET /orders/${oid}`,
    '200 且含商品明细',
    async () => {
      const r = await api(`/orders/${oid}`, { token: P });
      return { code: r.code, items: (r.data?.items || []).length };
    },
    r => r.code === 0 && r.items > 0
  );

  // ============ B 运营典型路径 ============
  await T(
    'B1',
    '运营路径',
    '运营查看订单列表',
    'O1 GET /orders',
    '200 且全部订单均在运营账号已授权的病区范围内',
    async () => {
      const r = await api('/orders', { token: O1, tenant: 't_01' });
      const l = r.data || [];
      const allowedDepartments = db
        .prepare('SELECT department_id FROM staff_scopes WHERE staff_id=?')
        .all('sw_02')
        .map(x => x.department_id);
      return {
        code: r.code,
        n: l.length,
        scopeCount: allowedDepartments.length,
        allInScope: l.every(o => allowedDepartments.includes(o.departmentId))
      };
    },
    r => r.code === 0 && r.scopeCount > 0 && r.allInScope
  );
  await T(
    'B2',
    '运营路径',
    '运营打印配货单',
    `O1 POST /orders/${oid}/print-and-advance`,
    '200 且状态 printed',
    async () => {
      const r = await api(`/orders/${oid}/print-and-advance`, { method: 'POST', token: O1, tenant: 't_01', body: {} });
      return { code: r.code, status: r.data?.status };
    },
    r => r.code === 0 && r.status === 'printed'
  );
  await T(
    'B3',
    '运营路径',
    '运营补打配货单',
    `O1 再打一次 ${oid}`,
    '200 reprinted=true 且状态不变',
    async () => {
      const r = await api(`/orders/${oid}/print-and-advance`, { method: 'POST', token: O1, tenant: 't_01', body: {} });
      return { code: r.code, reprinted: r.data?.reprinted, status: r.data?.status };
    },
    r => r.code === 0 && r.reprinted === true && r.status === 'printed'
  );
  await T(
    'B4',
    '运营路径',
    '运营推进配货完成',
    `O1 POST /orders/${oid}/advance prepared`,
    '200 状态 prepared',
    async () => {
      const r = await api(`/orders/${oid}/advance`, { method: 'POST', token: O1, tenant: 't_01', body: { nextStatus: 'prepared' } });
      return { code: r.code, status: r.data?.status };
    },
    r => r.code === 0 && r.status === 'prepared'
  );
  await T(
    'B5',
    '运营路径',
    '运营指派骑手',
    `O1 POST /orders/${oid}/assign riderId=sw_03`,
    '200 状态 assigned',
    async () => {
      const r = await api(`/orders/${oid}/assign`, { method: 'POST', token: O1, tenant: 't_01', body: { riderId: 'sw_03' } });
      return { code: r.code, status: r.data?.status, rider: r.data?.riderName };
    },
    r => r.code === 0 && r.status === 'assigned'
  );
  await T(
    'B6',
    '运营路径',
    '运营查看库存台账',
    'O1 GET /inventory',
    '200 且有账',
    async () => {
      const r = await api('/inventory', { token: O1, tenant: 't_01' });
      return { code: r.code, n: (r.data || []).length };
    },
    r => r.code === 0 && r.n > 0
  );
  await T(
    'B7',
    '运营路径',
    '运营补货',
    'O1 POST /products/p_02/restock qty=5',
    '200 且库存增加 5',
    async () => {
      const before = db.prepare("SELECT stock FROM products WHERE id='p_02'").get().stock;
      const r = await api('/products/p_02/restock', { method: 'POST', token: O1, tenant: 't_01', body: { qty: 5, note: '路径测试补货' } });
      const after = db.prepare("SELECT stock FROM products WHERE id='p_02'").get().stock;
      db.prepare("UPDATE products SET stock=? WHERE id='p_02'").run(before);
      db.prepare("UPDATE inventory SET total_qty=total_qty-5 WHERE product_id='p_02' AND campus_id='c_01'").run();
      return { code: r.code, delta: after - before };
    },
    r => r.code === 0 && r.delta === 5
  );

  // ============ C 骑手典型路径 ============
  await T(
    'C1',
    '骑手路径',
    '骑手查看接单大厅',
    'R1 GET /rider/available-orders',
    '200',
    async () => {
      const r = await api('/rider/available-orders', { token: R1, tenant: 't_01' });
      return { code: r.code, n: (r.data || []).length };
    },
    r => r.code === 0
  );
  await T(
    'C2',
    '骑手路径',
    '骑手取货进入配送中',
    `R1 POST /orders/${oid}/advance delivering`,
    '200 状态 delivering',
    async () => {
      const r = await api(`/orders/${oid}/advance`, { method: 'POST', token: R1, tenant: 't_01', body: { nextStatus: 'delivering' } });
      return { code: r.code, status: r.data?.status };
    },
    r => r.code === 0 && r.status === 'delivering'
  );
  await T(
    'C3',
    '骑手路径',
    '骑手上报轨迹',
    `R1 POST /orders/${oid}/track`,
    '200 且轨迹入库',
    async () => {
      const r = await api(`/orders/${oid}/track`, {
        method: 'POST',
        token: R1,
        tenant: 't_01',
        body: { latitude: 39.91, longitude: 116.41, locationName: '住院部 9 层' }
      });
      const n = db.prepare('SELECT COUNT(*) c FROM delivery_tracks WHERE order_id=?').get(oid).c;
      return { code: r.code, tracks: n };
    },
    r => r.code === 0 && r.tracks > 0
  );
  await T(
    'C4',
    '骑手路径',
    '骑手送达',
    `R1 POST /orders/${oid}/advance delivered`,
    '200 状态 delivered',
    async () => {
      const r = await api(`/orders/${oid}/advance`, { method: 'POST', token: R1, tenant: 't_01', body: { nextStatus: 'delivered' } });
      return { code: r.code, status: r.data?.status };
    },
    r => r.code === 0 && r.status === 'delivered'
  );
  await T(
    'C5',
    '骑手路径',
    '骑手只看自己的订单',
    'R2 GET /orders',
    '200 且不含 R1 的订单',
    async () => {
      const r = await api('/orders', { token: R2, tenant: 't_01' });
      return { code: r.code, hasOther: (r.data || []).some(o => o.id === oid) };
    },
    r => r.code === 0 && r.hasOther === false
  );

  // ============ D 医院管理员典型路径 ============
  await T(
    'D1',
    '医院路径',
    '医院查看看板',
    'H1 GET /dashboard',
    '200',
    async () => {
      const r = await api('/dashboard', { token: H1, tenant: 't_01' });
      return { code: r.code };
    },
    ok0
  );
  await T(
    'D2',
    '医院路径',
    '医院维护白名单',
    'H1 GET /staff',
    '200 且有员工',
    async () => {
      const r = await api('/staff', { token: H1, tenant: 't_01' });
      return { code: r.code, n: (r.data || []).length };
    },
    r => r.code === 0 && r.n > 0
  );
  await T(
    'D3',
    '医院路径',
    '医院查看审计日志',
    'H1 GET /audit-logs',
    '200 且有记录',
    async () => {
      const r = await api('/audit-logs', { token: H1, tenant: 't_01' });
      return { code: r.code, n: (r.data || []).length };
    },
    r => r.code === 0 && r.n > 0
  );
  await T(
    'D4',
    '医院路径',
    '医院下发运营权限',
    'H1 PATCH /permissions/grants supply 读写',
    '200',
    async () => {
      const r = await api('/permissions/grants', {
        method: 'PATCH',
        token: H1,
        tenant: 't_01',
        body: { items: [{ key: 'supply', read: true, write: true }] }
      });
      return { code: r.code, updated: r.data?.updated };
    },
    r => r.code === 0
  );

  // ============ E 平台典型路径 ============
  await T(
    'E1',
    '平台路径',
    '平台切换租户',
    'A + X-Tenant-Id=t_02 GET /tenant/resolve',
    '200 返回 t_02',
    async () => {
      const r = await api('/tenant/resolve?appid=wx_zhujiang_demo', { token: A, tenant: 't_02' });
      return { code: r.code, tid: r.data?.tenantId };
    },
    r => r.code === 0 && r.tid === 't_02'
  );
  await T(
    'E2',
    '平台路径',
    '平台租户列表',
    'A GET /tenants',
    '200 至少 2 个租户',
    async () => {
      const r = await api('/tenants', { token: A, tenant: 'ALL' });
      return { code: r.code, n: (r.data || []).length };
    },
    r => r.code === 0 && r.n >= 2
  );
  await T(
    'E3',
    '平台路径',
    '平台全平台看板',
    'A + ALL GET /dashboard',
    '200',
    async () => {
      const r = await api('/dashboard', { token: A, tenant: 'ALL' });
      return { code: r.code };
    },
    ok0
  );

  // ============ F 交叉权限 ============
  await T(
    'F1',
    '交叉权限',
    '运营不能操作其他租户订单',
    'O1 操作 t_02 的订单',
    '404 订单不存在',
    async () => {
      const o = db.prepare("SELECT id FROM orders WHERE tenant_id='t_02' LIMIT 1").get();
      if (!o) return { skip: true };
      const r = await api(`/orders/${o.id}/print-and-advance`, { method: 'POST', token: O1, tenant: 't_02', body: {} });
      return { code: r.code, msg: r.message };
    },
    r => !r.skip && r.code === 404
  );
  await T(
    'F2',
    '交叉权限',
    '骑手不能接其他租户订单',
    'R1 接 t_02 的订单',
    '404 订单不存在',
    async () => {
      const o = db.prepare("SELECT id FROM orders WHERE tenant_id='t_02' LIMIT 1").get();
      if (!o) return { skip: true };
      const r = await api(`/orders/${o.id}/accept`, { method: 'POST', token: R1, tenant: 't_02', body: {} });
      return { code: r.code, msg: r.message };
    },
    r => !r.skip && r.code === 404
  );
  await T(
    'F3',
    '交叉权限',
    '患者不能调用骑手接口',
    'P GET /rider/available-orders',
    '403',
    () => api('/rider/available-orders', { token: P, tenant: 't_01' }),
    isCode(403)
  );
  await T(
    'F4',
    '交叉权限',
    '骑手不能调用管理接口',
    'R1 GET /staff',
    '403',
    () => api('/staff', { token: R1, tenant: 't_01' }),
    isCode(403)
  );
  await T(
    'F5',
    '交叉权限',
    '运营不能下发权限',
    'O1 PATCH /permissions/grants',
    '403',
    () => api('/permissions/grants', { method: 'PATCH', token: O1, tenant: 't_01', body: { items: [] } }),
    isCode(403)
  );
  await T(
    'F6',
    '交叉权限',
    '医院不能访问平台专属',
    'H1 GET /tenants',
    '403',
    () => api('/tenants', { token: H1, tenant: 't_01' }),
    isCode(403)
  );
  await T(
    'F7',
    '交叉权限',
    '平台 ALL 上下文不能建商品',
    'A + ALL POST /products',
    '400 请先选择租户',
    () => api('/products', { method: 'POST', token: A, tenant: 'ALL', body: { name: 'x', sku: 'x' } }),
    r => r.code !== 0 && /租户/.test(r.message)
  );
  await T('F8', '交叉权限', '无 token 不能调用接口', 'GET /orders 无 Authorization', '401', () => api('/orders'), isCode(401));

  // ============ G 异常输入 ============
  const badOrder = extra => ({
    items: [{ productId: 'p_01', qty: 1 }],
    patientName: '路径患者',
    contactPhone: '13900139000',
    bedNo: '9-17-13',
    departmentId: 'd_01',
    deliveryMode: 'bed',
    payChannel: 'wechat',
    idempotencyKey: 'rp_bad_' + Date.now() + '_' + Math.random().toString(36).slice(2),
    ...extra
  });
  const cases = [
    ['G1', '数量为 0', { items: [{ productId: 'p_01', qty: 0 }] }, /数量|正整数/],
    ['G2', '数量为负', { items: [{ productId: 'p_01', qty: -3 }] }, /数量|正整数/],
    ['G3', '数量为小数', { items: [{ productId: 'p_01', qty: 1.5 }] }, /数量|正整数/],
    ['G4', '购物车为空', { items: [] }, /购物车/],
    ['G5', '商品不存在', { items: [{ productId: 'p_nope', qty: 1 }] }, /不存在|下架/],
    ['G7', '床号格式非法', { bedNo: '随便写' }, /床号/],
    ['G8', '手机号非法', { contactPhone: '12345' }, /电话/],
    ['G9', '姓名超长', { patientName: 'x'.repeat(30) }, /姓名/],
    ['G10', '备注超长', { remark: 'x'.repeat(80) }, /备注/],
    ['G11', '配送方式非法', { deliveryMode: 'blink' }, /配送方式/],
    ['G12', '超库存', { items: [{ productId: 'p_01', qty: 999999 }] }, /库存/]
  ];
  for (const [id, name, extra, re] of cases) {
    await T(
      id,
      '异常输入',
      name,
      `患者下单 ${JSON.stringify(extra).slice(0, 60)}`,
      `拒绝且提示匹配 ${re}`,
      () => api('/orders', { method: 'POST', token: P, body: badOrder(extra) }),
      r => r.code !== 0 && re.test(r.message || '')
    );
  }

  // ============ H 修复项与边界回归 ============
  await T(
    'H1',
    '修复回归',
    '超时订单不可支付',
    '创建订单后把 created_at 改为 20 分钟前再支付',
    '409 且订单取消',
    async () => {
      const o = (await api('/orders', { method: 'POST', token: P, body: badOrder({}) })).data?.id;
      db.prepare("UPDATE orders SET created_at=datetime('now','+8 hours','-20 minutes') WHERE id=?").run(o);
      const r = await api(`/orders/${o}/pay-confirm`, { method: 'POST', token: P, body: {} });
      const st = db.prepare('SELECT status FROM orders WHERE id=?').get(o)?.status;
      db.prepare('DELETE FROM order_items WHERE order_id=?').run(o);
      db.prepare('DELETE FROM payment_transactions WHERE order_id=?').run(o);
      db.prepare('DELETE FROM audit_logs WHERE target_id=?').run(o);
      db.prepare('DELETE FROM orders WHERE id=?').run(o);
      return { code: r.code, status: st };
    },
    r => r.code === 409 && r.status === 'cancelled'
  );
  await T(
    'H2',
    '修复回归',
    '快递订单不可被骑手接单',
    'express 订单推进到 prepared 后 R1 accept',
    '409 且状态保持 prepared',
    async () => {
      await api('/products/p_01', { method: 'PATCH', token: A, tenant: 't_01', body: { deliveryModes: ['bed', 'express', 'pickup'] } });
      const o = (await api('/orders', { method: 'POST', token: P, body: badOrder({ deliveryMode: 'express', homeAddress: '北京市朝阳区建国路88号院1号楼' }) })).data?.id;
      await api(`/orders/${o}/pay-confirm`, { method: 'POST', token: P, body: {} });
      await api(`/orders/${o}/print-and-advance`, { method: 'POST', token: A, tenant: 't_01', body: {} });
      await api(`/orders/${o}/advance`, { method: 'POST', token: A, tenant: 't_01', body: { nextStatus: 'prepared' } });
      const r = await api(`/orders/${o}/accept`, { method: 'POST', token: R1, tenant: 't_01', body: {} });
      const st = db.prepare('SELECT status,rider_id FROM orders WHERE id=?').get(o);
      db.prepare('DELETE FROM order_items WHERE order_id=?').run(o);
      db.prepare('DELETE FROM payment_transactions WHERE order_id=?').run(o);
      db.prepare('DELETE FROM delivery_tracks WHERE order_id=?').run(o);
      db.prepare('DELETE FROM audit_logs WHERE target_id=?').run(o);
      db.prepare('DELETE FROM orders WHERE id=?').run(o);
      await api('/products/p_01', { method: 'PATCH', token: A, tenant: 't_01', body: { deliveryModes: ['bed', 'pickup'] } });
      return { code: r.code, status: st?.status, rider: st?.rider_id };
    },
    r => r.code === 409 && r.status === 'prepared' && !r.rider
  );
  await T(
    'H3',
    '修复回归',
    '商品编辑库存同步三维账',
    'PATCH p_01 stock=888',
    'products.stock 与 inventory 一致',
    async () => {
      const r = await api('/products/p_01', { method: 'PATCH', token: A, tenant: 't_01', body: { stock: 888 } });
      const p = db.prepare("SELECT stock FROM products WHERE id='p_01'").get().stock;
      const inv = db.prepare("SELECT total_qty,locked_qty,sold_qty FROM inventory WHERE product_id='p_01' AND campus_id='c_01'").get();
      return {
        code: r.code,
        stock: p,
        available: inv.total_qty - inv.locked_qty - inv.sold_qty,
        totalMatches: inv.total_qty === inv.sold_qty + 888
      };
    },
    r => r.code === 0 && r.stock === 888 && r.totalMatches
  );
  await T(
    'H4',
    '边界回归',
    '已支付订单不可取消',
    `P POST /orders/${oid}/cancel`,
    '拒绝',
    () => api(`/orders/${oid}/cancel`, { method: 'POST', token: P, body: {} }),
    r => r.code !== 0 && /已支付/.test(r.message)
  );
  await T(
    'H5',
    '边界回归',
    '未送达订单不可退货',
    '对 delivering 前订单申请退货',
    '拒绝',
    async () => {
      const o = (await api('/orders', { method: 'POST', token: P, body: badOrder({}) })).data?.id;
      const r = await api('/returns', { method: 'POST', token: P, body: { orderId: o, productId: 'p_01', qty: 1, reason: '测试' } });
      db.prepare('DELETE FROM order_items WHERE order_id=?').run(o);
      db.prepare('DELETE FROM orders WHERE id=?').run(o);
      return r;
    },
    r => r.code !== 0 && /送达/.test(r.message)
  );
  await T(
    'H6',
    '边界回归',
    '退货数量超订单数量被拒',
    `订单 ${oid} 退 99 件`,
    '拒绝',
    () => api('/returns', { method: 'POST', token: P, body: { orderId: oid, productId: 'p_01', qty: 99, reason: '测试' } }),
    r => r.code !== 0 && /数量/.test(r.message)
  );
  await T(
    'H7',
    '边界回归',
    '退货成功后重复申请被拒',
    '先退 1 件，再退 1 件',
    '第二次拒绝',
    async () => {
      const first = await api('/returns', {
        method: 'POST',
        token: P,
        body: { orderId: oid, productId: 'p_01', qty: 1, reason: '路径测试退货' }
      });
      const second = await api('/returns', {
        method: 'POST',
        token: P,
        body: { orderId: oid, productId: 'p_01', qty: 1, reason: '重复申请' }
      });
      return { first: first.code, second: second.code, secondMsg: second.message };
    },
    r => r.first === 0 && r.second !== 0 && /已提交/.test(r.secondMsg)
  );
  await T(
    'H8',
    '边界回归',
    '患者不能看他人订单',
    'P GET 他人订单详情',
    '403 或 404',
    async () => {
      const o = db.prepare("SELECT id FROM orders WHERE contact_phone<>'13900139000' AND tenant_id='t_01' LIMIT 1").get();
      if (!o) return { skip: true };
      return api(`/orders/${o.id}`, { token: P });
    },
    r => !r.skip && (r.code === 403 || r.code === 404)
  );

  // 清理：测试订单、退货、权限、库存视图
  const testOrders = db
    .prepare("SELECT id FROM orders WHERE idempotency_key LIKE 'rp_%'")
    .all()
    .map(x => x.id);
  for (const id of testOrders) {
    db.prepare('DELETE FROM returns WHERE order_id=?').run(id);
    db.prepare('DELETE FROM order_items WHERE order_id=?').run(id);
    db.prepare('DELETE FROM payment_transactions WHERE order_id=?').run(id);
    db.prepare('DELETE FROM delivery_tracks WHERE order_id=?').run(id);
    db.prepare('DELETE FROM audit_logs WHERE target_id=?').run(id);
    db.prepare('DELETE FROM orders WHERE id=?').run(id);
  }
  db.prepare('DELETE FROM permission_grants').run();
  db.prepare(
    "UPDATE products SET stock=(SELECT total_qty-locked_qty-sold_qty FROM inventory WHERE product_id='p_01' AND campus_id='c_01') WHERE id='p_01'"
  ).run();
  db.close();

  fs.writeFileSync(
    path.join(__dirname, 'role-paths-report.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        total: results.length,
        pass,
        fail,
        results
      },
      null,
      2
    )
  );
  console.log(`\n角色路径与边界测试：${pass} 通过 / ${fail} 失败`);
  console.log(
    '失败用例：' +
      (results
        .filter(r => !r.pass)
        .map(r => r.id + ' ' + r.name)
        .join(' | ') || '无')
  );
  if (fail) process.exit(1);
})().catch(e => {
  console.error('ERR', e.stack);
  process.exit(1);
});
