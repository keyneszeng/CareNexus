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

  // ---- 统一店面装修：方案库、发布物化、组件归一与旧接口兼容 ----
  const pagesBefore = await api('/storefront/pages', { token: A, tenant: 't_01' });
  check(
    '统一方案库可读且含完整配置',
    pagesBefore.code === 0 && Array.isArray(pagesBefore.data) && pagesBefore.data.every(s => !!s.config),
    'n=' + pagesBefore.data?.length
  );

  const createdPage = await api('/storefront/pages', {
    method: 'POST',
    token: A,
    tenant: 't_01',
    body: {
      name: '回归统一装修方案',
      brand: { storeName: '回归统一装修', noticeTitle: '提示', noticeContent: '统一装修回归' },
      theme: { primary: '#123456', secondary: '#654321' },
      categories: [{ label: '回归分类', icon: 'R', scene: '全部' }],
      components: [
        { type: 'wardbar', title: '病区栏', enabled: true },
        { type: 'scenes', title: '场景入口', enabled: true },
        { type: 'notice', title: '配送说明入口', enabled: true }
      ]
    }
  });
  check('统一方案可新建', createdPage.code === 0 && !!createdPage.data?.id, JSON.stringify(createdPage));
  const schemaId = createdPage.data?.id;
  const patchedPage = await api(`/storefront/pages/${schemaId}`, {
    method: 'PATCH',
    token: A,
    tenant: 't_01',
    body: { name: '回归统一装修方案V2', brand: { storeName: '回归统一装修V2' }, components: [
      { type: 'wardbar', title: '病区栏', enabled: true },
      { type: 'scenes', title: '场景入口', enabled: true },
      { type: 'notice', title: '配送说明入口', enabled: true }
    ] }
  });
  check('统一方案编辑递增版本', patchedPage.code === 0 && patchedPage.data?.version === 2, JSON.stringify(patchedPage));
  const published = await api(`/storefront/pages/${schemaId}/publish`, {
    method: 'POST', token: A, tenant: 't_01', body: { campusId: 'c_01' }
  });
  check('统一方案可按院区发布', published.code === 0 && published.data?.status === 'published', JSON.stringify(published));

  const campusMp = await api('/mp/storefront?appid=wx_yixian_demo&campusId=c_01');
  const campusTypes = (campusMp.data?.components || []).map(c => c.type);
  check(
    '发布快照对小程序生效',
    campusMp.code === 0 &&
      campusMp.data?.storeName === '回归统一装修V2' &&
      campusMp.data?.source === 'published_schema' &&
      campusMp.data?.schemaId === schemaId,
    JSON.stringify({ storeName: campusMp.data?.storeName, source: campusMp.data?.source })
  );
  check(
    '旧装修组件名已归一',
    campusTypes.includes('hero') && campusTypes.includes('categories') && campusTypes.includes('notice') &&
      !campusTypes.includes('wardbar') && !campusTypes.includes('scenes'),
    campusTypes.join(',')
  );
  const defaultMpAfterPublish = await api('/mp/storefront?appid=wx_yixian_demo&campusId=');
  check(
    '院区发布不影响全院默认',
    defaultMpAfterPublish.code === 0 && defaultMpAfterPublish.data?.storeName !== '回归统一装修V2',
    'storeName=' + defaultMpAfterPublish.data?.storeName
  );

  const preview = await api(`/storefront/preview?campusId=c_01&schemaId=${schemaId}`, { token: A, tenant: 't_01' });
  check(
    '方案预览与发布快照内容一致',
    preview.code === 0 && preview.data?.preview === true &&
      preview.data?.storeName === campusMp.data?.storeName &&
      JSON.stringify(preview.data?.components) === JSON.stringify(campusMp.data?.components),
    'preview=' + preview.code
  );

  const legacySchema = await api('/decoration/schemas', {
    method: 'POST', token: A, tenant: 't_01',
    body: { name: '旧装修兼容方案', components: [{ type: 'notice', title: '配送说明入口' }, { type: 'goods', title: '精选热卖' }] }
  });
  const legacyPublish = await api(`/decoration/schemas/${legacySchema.data?.id}/publish`, {
    method: 'POST', token: A, tenant: 't_01', body: { campusId: 'c_02' }
  });
  const legacyMp = await api('/mp/storefront?appid=wx_yixian_demo&campusId=c_02');
  const legacyDeco = await api('/mp/decoration?appid=wx_yixian_demo&campusId=c_02');
  check(
    '旧装修发布仍影响统一读取口',
    legacySchema.code === 0 && legacyPublish.code === 0 &&
      (legacyMp.data?.components || []).some(c => c.type === 'notice') &&
      legacyMp.data?.source === 'published_schema',
    'mpSource=' + legacyMp.data?.source
  );
  check(
    '旧小程序装修接口标记兼容',
    legacyDeco.code === 0 && legacyDeco.data?.deprecated === true &&
      (legacyDeco.data?.components || []).some(c => c.type === 'notice'),
    'deprecated=' + legacyDeco.data?.deprecated
  );

  await api('/permissions/grants', {
    method: 'PATCH', token: A, tenant: 't_01',
    body: { targetId: 'sw_01', items: [{ key: 'config', read: true, write: true }] }
  });
  const mappedPerm = await api('/storefront/pages', { token: H, tenant: 't_01' });
  check('旧 config 权限自动映射统一装修', mappedPerm.code === 0, 'code=' + mappedPerm.code);

  const quick = await api('/tenant/storefront', {
    method: 'PATCH', token: A, tenant: 't_01',
    body: {
      campusId: 'c_01',
      brand: { storeName: '快速发布验证' },
      theme: { primary: '#1E5B96', secondary: '#2E7AC4' },
      components: [{ type: 'hero', title: '品牌头部', enabled: true }]
    }
  });
  const quickMp = await api('/mp/storefront?appid=wx_yixian_demo&campusId=c_01');
  check(
    '旧店面管理接口保持快速发布',
    quick.code === 0 && quickMp.data?.storeName === '快速发布验证' && quickMp.data?.source === 'quick',
    JSON.stringify({ code: quick.code, source: quickMp.data?.source })
  );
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

  // ---- 带水印导出：标签勾选 / 记录勾选 / 预览快照一致性 ----
  const expOpt = await api('/import-export/export-options', { token: A, tenant: 't_01' });
  const orderOpt = expOpt.data?.targets?.find(t => t.key === 'orders');
  check(
    '导出选项返回四类标签范围',
    expOpt.code === 0 && (expOpt.data.targets || []).length === 4 && expOpt.data.watermarkFormat === '医院名称 + 操作者信息 + 时间',
    'targets=' + (expOpt.data?.targets || []).length
  );
  check(
    '订单类目标签范围明确',
    !!orderOpt && orderOpt.columns.length === 10 && orderOpt.columns.some(c => c.key === 'patientName'),
    orderOpt ? orderOpt.columns.map(c => c.label).join('/') : ''
  );

  const expRecords = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders' }
  });
  const otherOrderId = (expRecords.data?.records || []).map(r => r.id).find(id => id && id !== oid);
  check(
    '订单记录可逐条勾选',
    expRecords.code === 0 && (expRecords.data.records || []).some(r => r.id === oid),
    'records=' + (expRecords.data?.records || []).length
  );

  const tagKeys = ['id', 'status', 'patientName'];
  const expPreview = await api('/import-export/export-preview', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', tagKeys, recordIds: [oid] }
  });
  check(
    '按标签与记录生成预览',
    expPreview.code === 0 && expPreview.data.rowCount === 1 && expPreview.data.columns.length === 3,
    JSON.stringify({ code: expPreview.code, rows: expPreview.data?.rowCount, cols: expPreview.data?.columns?.length })
  );
  check(
    '预览水印标签格式正确',
    /^.+\s\+\s.+\s\+\s\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expPreview.data?.watermark || '') &&
      expPreview.data.watermark.includes('协和中心医院') &&
      expPreview.data.watermark.includes('平台管理员'),
    expPreview.data?.watermark || ''
  );
  check(
    '预览只含所选标签与记录',
    expPreview.data.csv.includes('患者姓名') &&
      !expPreview.data.csv.includes('配送方式') &&
      expPreview.data.csv.includes(oid) &&
      (!otherOrderId || !expPreview.data.csv.includes(otherOrderId)),
    'oid=' + oid + ' other=' + String(otherOrderId)
  );
  check(
    '预览 CSV 首行显示水印位置',
    expPreview.data.csv.split('\n')[0] === `# 水印标签：${expPreview.data.watermark}`
  );
  const noTag = await api('/import-export/export-preview', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', tagKeys: [], recordIds: [oid] }
  });
  check('未勾选数据标签时拒绝预览', noTag.code !== 0);
  const noRecord = await api('/import-export/export-preview', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', tagKeys, recordIds: [] }
  });
  check('未勾选数据记录时拒绝预览', noRecord.code !== 0);

  const expDownload = await api('/import-export/export', {
    method: 'POST', token: A, tenant: 't_01', body: { snapshotId: expPreview.data.snapshotId }
  });
  check(
    '下载内容与预览完全一致',
    expDownload.code === 0 &&
      expDownload.data.csv === expPreview.data.csv &&
      expDownload.data.checksum === expPreview.data.checksum &&
      expDownload.data.rowCount === 1 &&
      expDownload.data.filename === expPreview.data.filename,
    'checksum=' + String(expDownload.data?.checksum).slice(0, 12)
  );
  const crossTenantDownload = await api('/import-export/export', {
    method: 'POST', token: A, tenant: 't_02', body: { snapshotId: expPreview.data.snapshotId }
  });
  check('预览快照不可跨租户下载', crossTenantDownload.code === 410, 'code=' + crossTenantDownload.code);
  const legacyExport = await api('/import-export/export', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders' }
  });
  check(
    '旧版全量导出保持兼容',
    legacyExport.code === 0 && String(legacyExport.data.csv.split('\n')[0]).startsWith('# 水印标签：')
  );
  const expLogs = await api('/import-export/logs', { token: A, tenant: 't_01' });
  check(
    '导出审计记录水印标签',
    (expLogs.data || []).some(l => l.filename === expDownload.data.filename && l.watermark === expPreview.data.watermark)
  );

  // ---- 带水印导出：四类目独立数据量筛选 ----
  const bjToday = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const oldRange = { startDate: '2020-01-01', endDate: '2020-01-02' };
  const todayRange = { startDate: bjToday, endDate: bjToday };
  const ordersToday = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', filters: todayRange }
  });
  const ordersOld = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', filters: oldRange }
  });
  check(
    '订单时间段筛选命中当日记录',
    ordersToday.code === 0 && (ordersToday.data.records || []).some(r => r.id === oid)
  );
  check(
    '订单时间段筛选排除范围外记录',
    ordersOld.code === 0 && !(ordersOld.data.records || []).some(r => r.id === oid) && (ordersOld.data.records || []).length === 0
  );

  const returnsToday = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'returns', filters: todayRange }
  });
  const returnsOld = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'returns', filters: oldRange }
  });
  check('退货时间段筛选命中当日记录', returnsToday.code === 0 && (returnsToday.data.records || []).length > 0);
  check('退货时间段筛选排除范围外记录', returnsOld.code === 0 && (returnsOld.data.records || []).length === 0);

  const productTarget = expOpt.data.targets.find(t => t.key === 'products');
  const catOption = (productTarget.filter.options || []).find(o => o.value.startsWith('category:'));
  const catId = String(catOption?.value || '').slice(9);
  const catName = String(catOption?.label || '').split('类目：')[1] || '';
  const scopedProductsByCat = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'products', filters: { productScopes: [catOption.value] } }
  });
  check(
    '商品按类目筛选结果一致',
    scopedProductsByCat.code === 0 &&
      (scopedProductsByCat.data.records || []).length > 0 &&
      scopedProductsByCat.data.records.every(r => r.meta?.categoryId === catId || r.meta?.category === catName),
    'category=' + catName + ' n=' + (scopedProductsByCat.data?.records || []).length
  );

  const inventoryTarget = expOpt.data.targets.find(t => t.key === 'inventory');
  const campusOption = (inventoryTarget.filter.options || []).find(o => o.value);
  const scopedInventory = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'inventory', filters: { campusIds: [campusOption.value] } }
  });
  check(
    '库存按院区标签筛选结果一致',
    scopedInventory.code === 0 &&
      (scopedInventory.data.records || []).length > 0 &&
      scopedInventory.data.records.every(r => r.meta?.campusId === campusOption.value),
    'campus=' + campusOption.value + ' n=' + (scopedInventory.data?.records || []).length
  );

  const productsIgnoreDate = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'products', filters: oldRange }
  });
  const ordersIgnoreCampus = await api('/import-export/export-records', {
    method: 'POST', token: A, tenant: 't_01', body: { target: 'orders', filters: { campusIds: [campusOption.value] } }
  });
  check(
    '各导出类目筛选条件相互独立',
    productsIgnoreDate.code === 0 &&
      (productsIgnoreDate.data.records || []).length > 0 &&
      ordersIgnoreCampus.code === 0 &&
      (ordersIgnoreCampus.data.records || []).some(r => r.id === oid)
  );

  const scopedPreview = await api('/import-export/export-preview', {
    method: 'POST', token: A, tenant: 't_01',
    body: { target: 'orders', tagKeys: ['id', 'createdAt'], recordIds: [oid], filters: todayRange }
  });
  check(
    '筛选后预览含范围摘要与正常水印',
    scopedPreview.code === 0 &&
      scopedPreview.data.filter.summary.includes(bjToday) &&
      scopedPreview.data.csv.split('\n')[0] === `# 水印标签：${scopedPreview.data.watermark}`
  );
  const scopedDownload = await api('/import-export/export', {
    method: 'POST', token: A, tenant: 't_01', body: { snapshotId: scopedPreview.data.snapshotId }
  });
  check(
    '下载严格复用带筛选条件的预览快照',
    scopedDownload.code === 0 &&
      scopedDownload.data.csv === scopedPreview.data.csv &&
      scopedDownload.data.filter?.summary === scopedPreview.data.filter.summary
  );

  // ---- 商品上架合规审核：同院 H/O 互审，不受上下级层级限制 ----
  const makeReviewProduct = async suffix =>
    api('/products', {
      method: 'POST',
      token: A,
      tenant: 't_01',
      body: {
        name: `互审测试商品${suffix}`,
        sku: `SKU-REVIEW-${suffix}-${Date.now()}`,
        category: '临床护理',
        spec: '标准装',
        price: 12,
        costPrice: 6,
        stock: 10,
        deliveryModes: ['bed'],
        qualificationNo: 'REVIEW-TEST-001',
        certExpireAt: '2028-12-31'
      }
    });

  const rp1 = await makeReviewProduct('A');
  const noPermSubmit = await api(`/compliance/products/${rp1.data?.id}/submit-review`, {
    method: 'POST', token: O, tenant: 't_01'
  });
  check('未获合规写权限不可提审', noPermSubmit.code === 403, 'code=' + noPermSubmit.code);

  const grantPerm = await api('/permissions/grants', {
    method: 'PATCH',
    token: A,
    tenant: 'ALL',
    body: {
      items: [
        { key: 'compliance', read: true, write: true },
        { key: 'grantManage', read: true, write: true }
      ]
    }
  });
  const grantOps = await api('/permissions/grants', {
    method: 'PATCH',
    token: H,
    tenant: 't_01',
    body: { targetId: 'sw_02', items: [{ key: 'compliance', read: true, write: true }] }
  });
  check('同院互审权限已下发', grantPerm.code === 0 && grantOps.code === 0);

  const hSubmit = await api(`/compliance/products/${rp1.data?.id}/submit-review`, {
    method: 'POST', token: H, tenant: 't_01'
  });
  check('医院管理员可提审', hSubmit.code === 0, JSON.stringify(hSubmit));
  const selfReview = await api(`/compliance/products/${rp1.data?.id}/review`, {
    method: 'POST', token: H, tenant: 't_01', body: { action: 'approve' }
  });
  check('不能审核本人提审的商品', selfReview.code === 403, 'code=' + selfReview.code);
  const oApprove = await api(`/compliance/products/${rp1.data?.id}/review`, {
    method: 'POST', token: O, tenant: 't_01', body: { action: 'approve' }
  });
  check(
    '运营管理员可审批医院管理员提审',
    oApprove.code === 0 && oApprove.data.reviewStatus === 'approved' && oApprove.data.status === 'on_sale',
    JSON.stringify(oApprove)
  );

  const rp2 = await makeReviewProduct('B');
  const oSubmit = await api(`/compliance/products/${rp2.data?.id}/submit-review`, {
    method: 'POST', token: O, tenant: 't_01'
  });
  const hApprove = await api(`/compliance/products/${rp2.data?.id}/review`, {
    method: 'POST', token: H, tenant: 't_01', body: { action: 'approve' }
  });
  check(
    '医院管理员可审批运营管理员提审',
    oSubmit.code === 0 && hApprove.code === 0 && hApprove.data.reviewStatus === 'approved',
    JSON.stringify({ submit: oSubmit.code, approve: hApprove.code })
  );

  const rp3 = await makeReviewProduct('C');
  await api(`/compliance/products/${rp3.data?.id}/submit-review`, { method: 'POST', token: H, tenant: 't_01' });
  const H2 = await login('13920001001');
  const crossTenantReview = await api(`/compliance/products/${rp3.data?.id}/review`, {
    method: 'POST', token: H2, tenant: 't_02', body: { action: 'approve' }
  });
  check('跨医院租户不可审批', crossTenantReview.code !== 0, 'code=' + crossTenantReview.code);

  const rp4 = await makeReviewProduct('D');
  const platformSubmit = await api(`/compliance/products/${rp4.data?.id}/submit-review`, {
    method: 'POST', token: A, tenant: 't_01'
  });
  check('平台账号不参与同院互审提审', platformSubmit.code === 403, 'code=' + platformSubmit.code);

  const rp5 = await makeReviewProduct('E');
  await api(`/compliance/products/${rp5.data?.id}/submit-review`, { method: 'POST', token: H, tenant: 't_01' });
  const riderReview = await api(`/compliance/products/${rp5.data?.id}/review`, {
    method: 'POST', token: R, tenant: 't_01', body: { action: 'approve' }
  });
  check('配送员不可审批上架合规', riderReview.code === 403, 'code=' + riderReview.code);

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
