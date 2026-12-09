'use strict';
/**
 * 租户与租户配置领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function tenantRoutes(app, ctx) {
  const {
    db,
    hashPassword,
    R,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    getTenantOrFail,
    genId,
    PAYMENT_ADAPTERS,
    recordAudit,
    jsonArray,
    camel
  } = ctx;

  // ================= 租户 =================
  app.get('/api/v1/tenant/resolve', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    ok(res, {
      tenantId: t.id,
      code: t.code,
      name: t.name,
      config: {
        brand: t.name,
        theme: t.ui_preset,
        bannerTitle: t.banner_title,
        bannerSub: t.banner_sub,
        serviceHours: t.service_hours,
        hotline: t.contact_phone,
        baseFee: Number(t.base_fee),
        freeThreshold: Number(t.free_threshold),
        expressFee: t.express_fee !== undefined && t.express_fee !== null ? Number(t.express_fee) : 8,
        expressFreeThreshold: t.express_free_threshold !== undefined && t.express_free_threshold !== null ? Number(t.express_free_threshold) : 99,
        notice: { enabled: !!t.notice_enabled, title: t.notice_title, items: JSON.parse(t.notice_items || '[]') }
      }
    });
  });

  function tenantConfigPayload(t) {
    const campuses = db
      .prepare('SELECT id,name,min_order_amount FROM campuses WHERE tenant_id=? ORDER BY sort')
      .all(t.id)
      .map(c => ({
        id: c.id,
        name: c.name,
        minOrderAmount: Number(c.min_order_amount) || 0,
        departments: db
          .prepare("SELECT * FROM departments WHERE campus_id=? AND status='active' ORDER BY sort")
          .all(c.id)
          .map(d => ({
            id: d.id,
            name: d.name,
            code: d.code,
            building: d.building,
            floor: d.floor,
            aliases: jsonArray(d.aliases),
            isIcu: !!d.is_icu,
            isIsolation: !!d.is_isolation,
            needNurseCollect: !!d.need_nurse_collect,
            deliveryWindow: d.delivery_window,
            nursePhone: d.nurse_phone,
            bedCount: d.bed_count,
            deliveryNotice: d.delivery_notice,
            deliveryGroup: d.delivery_group,
            version: d.version,
            effectiveFrom: d.effective_from
          }))
      }));
    return {
      id: t.id,
      name: t.name,
      code: t.code,
      appid: t.appid,
      subMchid: t.sub_mchid,
      contactPhone: t.contact_phone,
      serviceHours: t.service_hours,
      baseFee: Number(t.base_fee),
      freeThreshold: Number(t.free_threshold),
      expressFee: t.express_fee !== undefined && t.express_fee !== null ? Number(t.express_fee) : 8,
      expressFreeThreshold: t.express_free_threshold !== undefined && t.express_free_threshold !== null ? Number(t.express_free_threshold) : 99,
      pointsRate: Number(t.points_rate) || 1,
      rebateUnitPrice: Number(t.rebate_unit_price) || 0.01,
      audienceEnabled: !!t.audience_enabled,
      paymentAdapters: PAYMENT_ADAPTERS,
      uiPreset: t.ui_preset,
      customUi: (() => { try { return t.ui_custom_json ? JSON.parse(t.ui_custom_json) : null; } catch { return null; } })(),
      bannerTitle: t.banner_title,
      bannerSub: t.banner_sub,
      notice: { enabled: !!t.notice_enabled, title: t.notice_title, items: jsonArray(t.notice_items) },
      // FR-DLV-004：配送说明按「时段 / 交接 / 费用 / 退换」四条下发，改后小程序即时生效
      deliveryNotice: {
        title: t.delivery_notice_title || t.notice_title || '',
        items: jsonArray(t.delivery_notice_items),
        version: Number(t.delivery_notice_version) || 1
      },
      autoPrint: !!t.auto_print,
      printCopies: Number(t.print_copies) || 1,
      subscription: (() => {
        const s = db
          .prepare(
            `SELECT s.*, p.name plan_name FROM tenant_subscriptions s
        JOIN plans p ON p.id=s.plan_id WHERE s.tenant_id=?`
          )
          .get(t.id);
        if (!s) return null;
        const days = Math.ceil((new Date(s.expire_at).getTime() - Date.now()) / 86400000);
        return { ...camel(s), daysLeft: days, expiring: days <= 30 };
      })(),
      // 患者端订阅消息授权只需要模板 ID 与场景，不暴露后台维护字段
      messageTemplates: db
        .prepare('SELECT scene,template_id,enabled FROM message_templates WHERE tenant_id=? AND enabled=1')
        .all(t.id)
        .map(m => ({ scene: m.scene, templateId: m.template_id, enabled: !!m.enabled })),
      campuses
    };
  }

  // 小程序端公开配置（支持游客模式浏览院区、科室与配送说明）
  app.get('/api/v1/mp/config', (req, res) => {
    const appid = String(req.query.appid || '').trim();
    const tid = String(req.query.tenantId || '').trim();
    const t = appid
      ? db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(appid)
      : tid
        ? db.prepare('SELECT * FROM tenants WHERE id=? AND status=1').get(tid)
        : db.prepare('SELECT * FROM tenants WHERE status=1 ORDER BY created_at LIMIT 1').get();
    if (!t) return fail(res, '未知租户', 404);
    const payload = tenantConfigPayload(t);
    delete payload.subMchid;
    delete payload.subscription;
    ok(res, payload);
  });

  app.get('/api/v1/tenant/config', auth, tenant, (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const t = getTenantOrFail(req.tid);
    if (!t) return fail(res, '租户不存在', 404);
    ok(res, tenantConfigPayload(t));
  });

  app.get('/api/v1/tenants', auth, requireRole(R.PLATFORM), (req, res) => {
    const list = db
      .prepare('SELECT * FROM tenants ORDER BY created_at')
      .all()
      .map(t => ({
        id: t.id,
        name: t.name,
        code: t.code,
        appid: t.appid,
        subMchid: t.sub_mchid,
        contactPhone: t.contact_phone,
        serviceHours: t.service_hours,
        baseFee: Number(t.base_fee),
        freeThreshold: Number(t.free_threshold),
        expressFee: t.express_fee !== undefined && t.express_fee !== null ? Number(t.express_fee) : 8,
        expressFreeThreshold: t.express_free_threshold !== undefined && t.express_free_threshold !== null ? Number(t.express_free_threshold) : 99,
        staffCount: db.prepare('SELECT COUNT(*) c FROM staff WHERE tenant_id=?').get(t.id).c,
        productCount: db.prepare('SELECT COUNT(*) c FROM products WHERE tenant_id=?').get(t.id).c,
        orderCount: db.prepare('SELECT COUNT(*) c FROM orders WHERE tenant_id=?').get(t.id).c
      }));
    ok(res, list);
  });

  app.post('/api/v1/tenants', auth, requireRole(R.PLATFORM), (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const code = String(b.code || '')
      .trim()
      .toUpperCase();
    if (!name || !code) return fail(res, '请填写医院名称与租户编码');
    if (db.prepare('SELECT 1 FROM tenants WHERE code=?').get(code)) return fail(res, '租户编码已存在');
    const baseFee = Number(b.baseFee ?? 3),
      freeThreshold = Number(b.freeThreshold ?? 38);
    if (!Number.isFinite(baseFee) || baseFee < 0 || !Number.isFinite(freeThreshold) || freeThreshold < 0)
      return fail(res, '配送费配置必须是非负数字');
    const campusName = String(b.campusName || '主院区').trim();
    const deptName = String(b.departmentName || '内科一病区').trim();
    if (!campusName || !deptName) return fail(res, '请填写首个院区与病区名称');
    const adminPhone = String(b.adminPhone || '').trim();
    if (adminPhone && !/^1\d{10}$/.test(adminPhone)) return fail(res, '管理员手机号格式不正确');
    if (adminPhone && db.prepare('SELECT 1 FROM staff WHERE phone=?').get(adminPhone)) return fail(res, '该手机号已在白名单中');

    const tid = genId('t_'),
      cid = genId('c_'),
      did = genId('d_');
    const customAppid = String(b.appid || '').trim();
    if (customAppid) {
      if (!/^wx[a-zA-Z0-9_-]{4,60}$/.test(customAppid)) return fail(res, '小程序 AppID 格式不正确（需以 wx 开头）');
      if (db.prepare('SELECT 1 FROM tenants WHERE appid=?').get(customAppid)) return fail(res, '该小程序 AppID 已被其他医院租户绑定');
    }
    const appid = customAppid || ('wx_' + code.toLowerCase().replace(/[^a-z0-9]/g, '') + '_' + Date.now().toString(36).slice(-4));
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO tenants (id,name,code,appid,sub_mchid,contact_phone,service_hours,base_fee,free_threshold,ui_preset,banner_title,banner_sub,notice_enabled,notice_title,notice_items)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        tid,
        name,
        code,
        appid,
        String(b.subMchid || ''),
        String(b.contactPhone || ''),
        String(b.serviceHours || '08:00 - 20:00'),
        baseFee,
        freeThreshold,
        'medical_blue',
        name + ' · 住院生活物资院内直供',
        '下单后由院内配送员按病区床号配送至护士站或床旁',
        1,
        '病区物资配送服务说明',
        JSON.stringify([
          '配送时段：' + (b.serviceHours || '08:00 - 20:00') + '，下单后预计 30-45 分钟内送达对应病区。',
          '交接规范：隔离病房及重症监护病区统一交由病区护士站代收转交。'
        ])
      );
      db.prepare('INSERT INTO campuses (id,tenant_id,name,sort) VALUES (?,?,?,1)').run(cid, tid, campusName);
      db.prepare('INSERT INTO departments (id,tenant_id,campus_id,name,sort) VALUES (?,?,?,?,1)').run(did, tid, cid, deptName);
      if (adminPhone) {
        const sid = genId('sw_');
        db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)').run(
          sid,
          tid,
          String(b.adminName || '医院管理员'),
          adminPhone,
          hashPassword('123456'),
          R.HOSPITAL,
          'active'
        );
        db.prepare('INSERT INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)').run(sid, cid, did);
      }
    });
    tx();
    ok(res, { id: tid, appid, code, initialPassword: adminPhone ? '123456' : null });
  });

  // 平台总管理员绑定/更新医院租户的真实微信小程序 AppID（支持 1 Web + N 独立小程序部署）
  app.patch('/api/v1/tenants/:id/appid', auth, tenant, requireRole(R.PLATFORM), (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE id=?').get(req.params.id);
    if (!t) return fail(res, '租户不存在', 404);
    const appid = String(req.body?.appid || '').trim();
    if (!/^wx[a-zA-Z0-9_-]{4,60}$/.test(appid)) return fail(res, '小程序 AppID 格式不正确（需以 wx 开头）');
    const dup = db.prepare('SELECT id FROM tenants WHERE appid=? AND id<>?').get(appid, t.id);
    if (dup) return fail(res, '该小程序 AppID 已被其他医院租户绑定');
    const prev = t.appid;
    db.prepare('UPDATE tenants SET appid=? WHERE id=?').run(appid, t.id);
    recordAudit(req, 'tenant_appid_update', 'tenant', t.id, `更新医院「${t.name}」小程序 AppID：${prev} -> ${appid}`);
    ok(res, { id: t.id, appid });
  });

  app.patch('/api/v1/tenant/delivery-fee', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const cur = getTenantOrFail(req.tid);
    if (!cur) return fail(res, '租户不存在', 404);
    const b = req.body || {};
    const baseFee = b.baseFee !== undefined ? Number(b.baseFee) : Number(cur.base_fee || 0);
    const freeThreshold = b.freeThreshold !== undefined ? Number(b.freeThreshold) : Number(cur.free_threshold || 0);
    const expressFee = b.expressFee !== undefined ? Number(b.expressFee) : Number(cur.express_fee ?? 8);
    const expressFreeThreshold = b.expressFreeThreshold !== undefined ? Number(b.expressFreeThreshold) : Number(cur.express_free_threshold ?? 99);
    if (!Number.isFinite(baseFee) || baseFee < 0) return fail(res, '配送费必须是非负数字');
    if (!Number.isFinite(freeThreshold) || freeThreshold < 0) return fail(res, '免配送费门槛必须是非负数字');
    if (!Number.isFinite(expressFee) || expressFee < 0) return fail(res, '快递到家运费必须是非负数字');
    if (!Number.isFinite(expressFreeThreshold) || expressFreeThreshold < 0) return fail(res, '快递到家满免门槛必须是非负数字');
    db.prepare('UPDATE tenants SET base_fee=?, free_threshold=?, express_fee=?, express_free_threshold=? WHERE id=?').run(
      baseFee,
      freeThreshold,
      expressFee,
      expressFreeThreshold,
      req.tid
    );
    recordAudit(
      req,
      'tenant_delivery_fee_update',
      'tenant',
      req.tid,
      `更新运费规则：院内 ¥${baseFee}/满¥${freeThreshold}免；快递到家 ¥${expressFee}/满¥${expressFreeThreshold}免`
    );
    ok(res, { baseFee, freeThreshold, expressFee, expressFreeThreshold });
  });

  // 科室业绩积分系数与返还单价：财务配置，不写死在代码中
  app.patch('/api/v1/tenant/points-config', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const rate = Number(req.body?.pointsRate);
    const unit = Number(req.body?.rebateUnitPrice);
    if (!Number.isFinite(rate) || rate <= 0) return fail(res, '积分系数必须大于 0');
    if (!Number.isFinite(unit) || unit < 0) return fail(res, '返还单价必须是非负数字');
    db.prepare('UPDATE tenants SET points_rate=?,rebate_unit_price=? WHERE id=?').run(rate, unit, req.tid);
    recordAudit(req, 'points_config_update', 'tenant', req.tid, `积分系数 ${rate}，返还单价 ${unit}`);
    ok(res, { pointsRate: rate, rebateUnitPrice: unit });
  });

  app.patch('/api/v1/tenant/notice', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const title = String(req.body?.title || '').trim();
    const items = Array.isArray(req.body?.items) ? req.body.items.map(s => String(s).trim()).filter(Boolean) : [];
    if (!title) return fail(res, '弹窗标题不能为空');
    if (!items.length) return fail(res, '请至少填写一条说明条款');
    db.prepare('UPDATE tenants SET notice_title=?, notice_items=?, notice_enabled=1 WHERE id=?').run(title, JSON.stringify(items), req.tid);
    ok(res, { title, items });
  });

  app.patch('/api/v1/tenant/ui', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const cur = getTenantOrFail(req.tid);
    if (!cur) return fail(res, '租户不存在', 404);
    const preset = b.preset ? String(b.preset) : cur.ui_preset;
    const bt = b.bannerTitle !== undefined ? String(b.bannerTitle) : cur.banner_title;
    const bs = b.bannerSub !== undefined ? String(b.bannerSub) : cur.banner_sub;
    let customJson = cur.ui_custom_json || '';
    let customUi = null;
    if (b.customTemplate && typeof b.customTemplate === 'object') {
      const ct = b.customTemplate;
      const primary = String(ct.primary || '').trim();
      const secondary = String(ct.secondary || primary).trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(primary) || !/^#[0-9a-fA-F]{6}$/.test(secondary)) {
        return fail(res, '自定义模板主色与辅色必须是合法 #RRGGBB 色值');
      }
      customUi = {
        name: String(ct.name || '自定义品牌模板').trim().slice(0, 40),
        primary,
        secondary,
        matchedPreset: String(ct.matchedPreset || 'medical_blue'),
        previewUrl: String(ct.previewUrl || '').trim(),
        updatedAt: new Date().toISOString()
      };
      customJson = JSON.stringify(customUi);
    } else if (customJson) {
      try { customUi = JSON.parse(customJson); } catch {}
    }
    db.prepare('UPDATE tenants SET ui_preset=?, banner_title=?, banner_sub=?, ui_custom_json=? WHERE id=?').run(
      preset,
      bt,
      bs,
      customJson,
      req.tid
    );
    // 若应用了自定义品牌模板，同步主辅色到全院默认店面配置，小程序即时生效
    if (preset === 'custom' && customUi && customUi.primary) {
      const sf = db.prepare("SELECT id FROM storefront_configs WHERE tenant_id=? AND campus_id=''").get(req.tid);
      if (sf) {
        db.prepare('UPDATE storefront_configs SET theme_primary=?, theme_secondary=? WHERE id=?').run(
          customUi.primary,
          customUi.secondary || customUi.primary,
          sf.id
        );
      } else {
        db.prepare(
          `INSERT INTO storefront_configs (tenant_id,campus_id,store_name,theme_primary,theme_secondary)
          VALUES (?,'',?,?,?)`
        ).run(req.tid, cur.name, customUi.primary, customUi.secondary || customUi.primary);
      }
    }
    recordAudit(req, 'tenant_ui_update', 'tenant', req.tid, `更新视觉风格：${preset}${customUi ? '（' + customUi.name + '）' : ''}`);
    ok(res, { preset, bannerTitle: bt, bannerSub: bs, customUi });
  });

  // 自动打印设置：运营管理员开启后，前端轮询新订单自动打印并推进到备货
  app.patch('/api/v1/tenant/print-config', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL, R.OPS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const autoPrint = req.body?.autoPrint ? 1 : 0;
    const copies = parseInt(req.body?.printCopies, 10);
    if (!Number.isInteger(copies) || copies < 1 || copies > 10) return fail(res, '打印份数需为 1-10 之间的整数');
    db.prepare('UPDATE tenants SET auto_print=?, print_copies=? WHERE id=?').run(autoPrint, copies, req.tid);
    ok(res, { autoPrint: !!autoPrint, printCopies: copies });
  });
};
