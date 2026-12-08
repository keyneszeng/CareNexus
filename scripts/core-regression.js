#!/usr/bin/env node
/**
 * CareNexus 核心回归（黑盒，仅走 HTTP API）
 * 覆盖：鉴权与权限、商品与三维库存、下单支付履约、退货对账、店面与商品图、并发
 * 用法：node scripts/core-regression.js [baseUrl]
 * 前置：后端已启动；脚本会自行清理产生的订单与权限，可重复运行
 */
const B = (process.env.CARENA_TEST_BASE_URL || process.argv[2] || 'http://127.0.0.1:8090') + '/api/v1';
if (!process.env.CARENA_DB_PATH || !process.env.CARENA_TEST_BASE_URL) {
  console.error('请通过 npm run test:regression 使用隔离测试数据库运行本脚本');
  process.exit(2);
}
let pass = 0,
  fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log('OK   ' + name.padEnd(34) + detail);
  } else {
    fail++;
    failures.push(name + ' ' + detail);
    console.log('FAIL ' + name.padEnd(34) + detail);
  }
}
async function api(path, opt = {}) {
  const { method = 'GET', body, token, tenant } = opt;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (tenant) headers['X-Tenant-Id'] = tenant;
  try {
    const r = await fetch(B + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return await r.json();
  } catch (e) {
    return { code: -1, message: e.message };
  }
}
(async () => {
  const h = await api('/health');
  check('健康检查', h.code === 0 && h.data?.status === 'ok');

  const login = async p => (await api('/auth/login', { method: 'POST', body: { phone: p, password: '123456' } })).data?.token;
  const A = await login('13800000001'),
    H = await login('13910001001');
  const O = await login('13910001002'),
    R = await login('13910002001');
  const P = (
    await api('/auth/patient-login', { method: 'POST', body: { phone: '13900139000', name: '回归患者', appid: 'wx_yixian_demo' } })
  ).data?.token;
  check('五类角色登录', !!A && !!H && !!O && !!R && !!P);

  // ---- 权限 ----
  await api('/permissions/grants', {
    method: 'PATCH',
    token: A,
    tenant: 't_01',
    body: { items: [{ key: 'products', read: false, write: false }] }
  });
  check('医院默认零权限', (await api('/products', { token: H, tenant: 't_01' })).code === 403);
  await api('/permissions/grants', {
    method: 'PATCH',
    token: A,
    tenant: 't_01',
    body: { items: [{ key: 'products', read: true, write: false }] }
  });
  check('下发读权限后医院可读', (await api('/products', { token: H, tenant: 't_01' })).code === 0);
  check('只读不能写', (await api('/products/p_01', { method: 'PATCH', token: H, tenant: 't_01', body: { spec: 'x' } })).code === 403);
  check('患者不能访问管理接口', (await api('/products', { token: P })).code === 403);
  const riderOrders = await api('/orders', { token: R, tenant: 't_01' });
  check(
    '骑手订单仅本人',
    riderOrders.code === 0 && Array.isArray(riderOrders.data) && riderOrders.data.every(o => o.riderId === 'sw_03')
  );

  // ---- 商品与库存 ----
  const prods = await api('/products', { token: A, tenant: 't_01' });
  check('商品列表可读', prods.code === 0 && (prods.data || []).length > 0);
  check('配送标签回显', Array.isArray((prods.data || []).find(p => p.id === 'p_01')?.deliveryModes));
  const badTag = await api('/products', {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: { name: 'x', sku: 'SKU-REG-' + Date.now(), price: 10, stock: 10, deliveryModes: [] }
  });
  check('空配送标签被拒', badTag.code !== 0);
  const inv = await api('/inventory', { token: A, tenant: 't_01' });
  check('三维库存台账可读', inv.code === 0 && (inv.data || []).length > 0);

  // ---- 下单与支付 ----
  const idem = 'reg_' + Date.now();
  const orderBody = {
    items: [{ productId: 'p_01', qty: 1 }],
    patientName: '回归患者',
    contactPhone: '13900139000',
    bedNo: '9-17-13',
    departmentId: 'd_01',
    deliveryMode: 'bed',
    payChannel: 'wechat',
    idempotencyKey: idem
  };
  const o1 = await api('/orders', { method: 'POST', token: P, body: orderBody });
  const oid = o1.data?.id;
  check('下单成功', o1.code === 0 && !!oid, oid);
  const dup = await api('/orders', { method: 'POST', token: P, body: orderBody });
  check('幂等键返回原单', dup.code === 0 && dup.data?.id === oid && dup.data?.duplicated === true);
  check(
    '非法配送方式被拒',
    (await api('/orders', { method: 'POST', token: P, body: { ...orderBody, deliveryMode: 'x', idempotencyKey: idem + '_x' } })).code !== 0
  );
  check(
    '超库存被拒',
    (
      await api('/orders', {
        method: 'POST',
        token: P,
        body: { ...orderBody, items: [{ productId: 'p_01', qty: 999999 }], idempotencyKey: idem + '_y' }
      })
    ).code !== 0
  );
  const pay = await api(`/orders/${oid}/pay-confirm`, { method: 'POST', token: P, body: {} });
  check('支付成功', pay.code === 0 && pay.data?.status === 'pending_print');
  check('重复支付被拒', (await api(`/orders/${oid}/pay-confirm`, { method: 'POST', token: P, body: {} })).code !== 0);

  // ---- 履约 ----
  const pr = await api(`/orders/${oid}/print-and-advance`, { method: 'POST', token: A, tenant: 't_01', body: {} });
  check('打印进入待配货', pr.code === 0 && pr.data?.status === 'printed');
  const rp = await api(`/orders/${oid}/print-and-advance`, { method: 'POST', token: A, tenant: 't_01', body: {} });
  check('补打不改状态', rp.code === 0 && rp.data?.reprinted === true && rp.data?.status === 'printed');
  check(
    '配货完成',
    (await api(`/orders/${oid}/advance`, { method: 'POST', token: A, tenant: 't_01', body: { nextStatus: 'prepared' } })).data?.status ===
      'prepared'
  );
  const asg = await api(`/orders/${oid}/assign`, { method: 'POST', token: A, tenant: 't_01', body: { riderId: 'sw_03' } });
  check('指派骑手', asg.code === 0 && asg.data?.status === 'assigned');
  const re = await api(`/orders/${oid}/assign`, { method: 'POST', token: A, tenant: 't_01', body: { riderId: 'sw_04' } });
  check('改派必须填原因', re.code !== 0 && /原因/.test(re.message));
  check(
    '骑手取货',
    (await api(`/orders/${oid}/advance`, { method: 'POST', token: R, tenant: 't_01', body: { nextStatus: 'delivering' } })).data?.status ===
      'delivering'
  );
  check(
    '骑手上报轨迹',
    (
      await api(`/orders/${oid}/track`, {
        method: 'POST',
        token: R,
        tenant: 't_01',
        body: { latitude: 39.9, longitude: 116.4, locationName: '回归测试' }
      })
    ).code === 0
  );
  check(
    '骑手送达',
    (await api(`/orders/${oid}/advance`, { method: 'POST', token: R, tenant: 't_01', body: { nextStatus: 'delivered' } })).data?.status ===
      'delivered'
  );
  check(
    '订单完成',
    (await api(`/orders/${oid}/advance`, { method: 'POST', token: A, tenant: 't_01', body: { nextStatus: 'completed' } })).data?.status ===
      'completed'
  );

  // ---- 退货与对账 ----
  const rt = await api('/returns', { method: 'POST', token: P, body: { orderId: oid, productId: 'p_01', qty: 1, reason: '回归退货' } });
  check('退货申请', rt.code === 0 && !!rt.data?.id);
  check(
    '重复退货被拒',
    (await api('/returns', { method: 'POST', token: P, body: { orderId: oid, productId: 'p_01', qty: 1, reason: '重复' } })).code !== 0
  );
  const ap = await api(`/returns/${rt.data?.id}/approve`, {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: { approveReason: '回归审核' }
  });
  check('退货审核通过', ap.code === 0, ap.message || '');
  const rec = await api('/payments/reconcile?date=' + new Date().toISOString().slice(0, 10), { token: A, tenant: 't_01' });
  check('日对账可执行', rec.code === 0);

  // ---- 店面与商品图 ----
  const sf = await api('/tenant/storefront', { token: A, tenant: 't_01' });
  check('店面配置可读', sf.code === 0);
  const mp = await api('/mp/storefront?appid=wx_yixian_demo&campusId=');
  check('小程序店面可读', mp.code === 0);
  const img = await api('/upload/image', {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: { data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }
  });
  check('商品图上传', img.code === 0 && /^https?:\/\/.+\/uploads\//.test(img.data?.url || ''));
  check(
    '非图片被拒',
    (await api('/upload/image', { method: 'POST', token: A, tenant: 't_01', body: { data: 'data:image/png;base64,aGVsbG8=' } })).code !== 0
  );

  // ---- 外部配送 ----
  const pv = await api('/delivery/providers', { token: A, tenant: 't_01' });
  check('配送服务方列表', pv.code === 0);
  check(
    '非法服务方地址被拒',
    (
      await api('/delivery/providers', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { code: 'REG_BAD_' + Date.now(), name: 'x', baseUrl: 'ftp://x', appKey: 'k', appSecret: 's' }
      })
    ).code !== 0
  );

  // ---- 供应商台账：完整字段录入、校验、回显与删除 ----
  const supplierPayload = {
    name: '回归供应商',
    contactName: '张联系人',
    contactPhone: '13800138000',
    qualificationNo: 'SUP-REG-001'
  };
  const createdSupplier = await api('/suppliers', {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: supplierPayload
  });
  check('供应商完整字段可保存', createdSupplier.code === 0, JSON.stringify(createdSupplier));
  const supplierList = await api('/suppliers', { token: A, tenant: 't_01' });
  const echoed = supplierList.data?.find(s => s.id === createdSupplier.data?.id);
  check(
    '供应商字段回显正确',
    !!echoed && Object.keys(supplierPayload).every(k => echoed[k] === supplierPayload[k]),
    JSON.stringify(echoed || null)
  );
  check(
    '供应商手机号校验',
    (
      await api('/suppliers', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { ...supplierPayload, name: '校验供应商', contactPhone: '12345' }
      })
    ).code !== 0
  );
  const del = await api(`/suppliers/${createdSupplier.data?.id}`, { method: 'DELETE', token: A, tenant: 't_01' });
  check('供应商可删除并刷新列表', del.code === 0, JSON.stringify(del));
  const afterDel = await api('/suppliers', { token: A, tenant: 't_01' });
  check('删除后列表不再包含该供应商', !afterDel.data?.some(s => s.id === createdSupplier.data?.id));

  // ---- 采购入库：自定义产品字段、回显与收货 ----
  const poSupplierId = supplierList.data?.[0]?.id;
  const customPo = await api('/purchase-orders', {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: {
      supplierId: poSupplierId,
      items: [{ productName: '自定义护理垫', sku: 'CUSTOM-001', spec: '60×90cm', qty: 7, unitCost: 3.5 }]
    }
  });
  check('自定义入库产品可保存', customPo.code === 0, JSON.stringify(customPo));
  const poList = await api('/purchase-orders', { token: A, tenant: 't_01' });
  const poEcho = poList.data?.find(x => x.id === customPo.data?.id);
  const poItem = poEcho?.items?.[0];
  check(
    '自定义入库字段回显',
    !!poItem && poItem.productName === '自定义护理垫' && poItem.sku === 'CUSTOM-001' && poItem.spec === '60×90cm' && poItem.qty === 7,
    JSON.stringify(poItem || null)
  );
  check(
    '自定义入库字段校验',
    (
      await api('/purchase-orders', {
        method: 'POST',
        token: A,
        tenant: 't_01',
        body: { supplierId: poSupplierId, items: [{ productName: 'x', qty: 0, unitCost: -1 }] }
      })
    ).code !== 0
  );
  const recv = await api(`/purchase-orders/${customPo.data?.id}/receive`, { method: 'POST', token: A, tenant: 't_01', body: {} });
  check('自定义入库单可确认收货', recv.code === 0, JSON.stringify(recv));

  // ---- 并发 ----
  const base = {
    items: [{ productId: 'p_01', qty: 1 }],
    patientName: '回归患者',
    contactPhone: '13900139000',
    bedNo: '9-17-13',
    departmentId: 'd_01',
    deliveryMode: 'bed',
    payChannel: 'wechat'
  };
  const conc = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      api('/orders', { method: 'POST', token: P, body: { ...base, idempotencyKey: 'reg_c_' + Date.now() + '_' + i } })
    )
  );
  const created = conc.filter(x => x.code === 0);
  check('10 并发下单全部成功', created.length === 10, 'created=' + created.length);
  const ids = created.map(x => x.data.id);
  const dupPay = await Promise.all(
    ids
      .slice(0, 3)
      .flatMap(id => [
        api(`/orders/${id}/pay-confirm`, { method: 'POST', token: P, body: {} }),
        api(`/orders/${id}/pay-confirm`, { method: 'POST', token: P, body: {} })
      ])
  );
  check('并发支付每单只成功一次', dupPay.filter(x => x.code === 0).length === 3);

  // 科室业绩报表应显示科室全称，而不是 d_01 这类内部代号
  const perfMonth = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
  const perf = await api(`/dept-performance?month=${perfMonth}`, { token: A, tenant: 't_01' });
  const d01 = perf.data?.list?.find(x => x.deptId === 'd_01');
  check(
    '科室业绩报表显示科室全称',
    !!d01 && d01.deptName !== 'd_01' && d01.deptName.includes('心血管内科'),
    'deptName=' + String(d01?.deptName)
  );

  // ---- 演示短信验证码与员工自助改密 ----
  const sms = await api('/auth/sms/send', { method: 'POST', body: { phone: '13800000001' } });
  check('演练短信验证码固定为 654321', sms.data?.demoCode === '654321', 'demoCode=' + sms.data?.demoCode);
  const changed = await api('/auth/password', {
    method: 'POST',
    token: A,
    body: { oldPassword: '123456', newPassword: 'RegNewPass123', smsCode: '654321' }
  });
  check('员工可凭验证码自行改密', changed.code === 0, JSON.stringify(changed));
  const reused = await api('/auth/password', {
    method: 'POST',
    token: A,
    body: { oldPassword: 'RegNewPass123', newPassword: 'RegNewPass456', smsCode: '654321' }
  });
  check('短信验证码一次性使用', reused.code !== 0, JSON.stringify(reused));
  const relogin = await api('/auth/login', {
    method: 'POST',
    body: { phone: '13800000001', password: 'RegNewPass123' }
  });
  check('新密码可登录', !!relogin.data?.token);

  // 清理
  const all = [oid, ...ids].filter(Boolean);
  const fs = require('fs');
  const path = require('path');
  const Database = require(path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'));
  const db = new Database(process.env.CARENA_DB_PATH);
  for (const id of all) {
    db.prepare('DELETE FROM returns WHERE order_id=?').run(id);
    db.prepare('DELETE FROM order_items WHERE order_id=?').run(id);
    db.prepare('DELETE FROM payment_transactions WHERE order_id=?').run(id);
    db.prepare('DELETE FROM delivery_tracks WHERE order_id=?').run(id);
    db.prepare('DELETE FROM audit_logs WHERE target_id=?').run(id);
    db.prepare('DELETE FROM orders WHERE id=?').run(id);
  }
  db.prepare('DELETE FROM permission_grants').run();
  db.close();
  if (img.data?.url) {
    const f = path.join(__dirname, '..', 'server', 'uploads', path.basename(img.data.url));
    if (fs.existsSync(f)) fs.renameSync(f, '/tmp/' + path.basename(f));
  }

  console.log(`\n核心回归结果：${pass} 通过 / ${fail} 失败`);
  if (fail) {
    console.log('失败项：' + failures.join(' | '));
    process.exit(1);
  }
})().catch(e => {
  console.error('ERR', e.stack);
  process.exit(1);
});
