'use strict';
/**
 * 统一店面装修领域路由。
 * 新版 /storefront/* 为统一入口；/tenant/storefront 与 /mp/storefront 保留为兼容别名。
 * 共享的数据结构与发布物化逻辑在 storefront-common.js，装修旧路由复用同一套实现。
 */
const common = require('./storefront-common.js');

module.exports = function storefrontRoutes(app, ctx) {
  const {
    db,
    fmt,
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
    camel
  } = ctx;

  function requireTenant(req, res) {
    if (req.tid === 'ALL') {
      fail(res, '请先选择具体租户');
      return null;
    }
    return getTenantOrFail(req.tid);
  }

  function checkCampus(t, campusId, res) {
    if (campusId && !db.prepare('SELECT 1 FROM campuses WHERE id=? AND tenant_id=?').get(campusId, t.id)) {
      fail(res, '院区不存在', 404);
      return false;
    }
    return true;
  }

  function validateTheme(payload, res) {
    for (const [label, val] of [
      ['themePrimary', payload.theme.primary],
      ['themeSecondary', payload.theme.secondary]
    ]) {
      if (val && !/^#[0-9a-fA-F]{6}$/.test(String(val))) {
        fail(res, label + ' 必须是 #RRGGBB 格式');
        return false;
      }
    }
    return true;
  }

  function payloadFromBody(body, t) {
    const payload = common.defaultPayload(t);
    const b = body || {};
    if (b.pageKey !== undefined) payload.pageKey = String(b.pageKey || 'home');
    const flatBrand = {};
    for (const key of ['storeName', 'logoUrl', 'bannerTitle', 'bannerSub', 'bannerImage', 'noticeTitle', 'noticeContent']) {
      if (b[key] !== undefined) flatBrand[key] = String(b[key] || '');
    }
    payload.brand = { ...payload.brand, ...(b.brand || {}), ...flatBrand };
    const flatTheme = {};
    if (b.themePrimary !== undefined) flatTheme.primary = String(b.themePrimary || '');
    if (b.themeSecondary !== undefined) flatTheme.secondary = String(b.themeSecondary || '');
    payload.theme = { ...payload.theme, ...(b.theme || {}), ...flatTheme };
    if (b.categories !== undefined) payload.categories = common.normalizeCategories(b.categories);
    if (b.components !== undefined) payload.components = common.normalizeComponents(b.components);
    return payload;
  }

  function schemaResponse(schema, campusId = '') {
    const t = getTenantOrFail(schema.tenant_id);
    const payload = common.payloadFromSchema(schema, t, campusId);
    return {
      ...camel(schema),
      name: schema.name,
      pageKey: schema.page_key,
      status: schema.status,
      publishedAt: schema.published_at || '',
      version: Number(schema.version || 1),
      components: payload.components,
      config: common.configFromPayload(payload)
    };
  }

  // ==================== 统一店面装修：方案库 ====================
  app.get('/api/v1/storefront/pages', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    const rows = db.prepare(`SELECT * FROM page_schemas WHERE 1=1 ${tc.sql} ORDER BY updated_at DESC, created_at DESC`).all(...tc.args);
    ok(res, rows.map(s => schemaResponse(s)));
  });

  app.post('/api/v1/storefront/pages', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const b = req.body || {};
    const payload = payloadFromBody(b, t);
    if (!validateTheme(payload, res)) return;
    const id = genId('ps_');
    const now = fmt(new Date());
    db.prepare(
      `INSERT INTO page_schemas
        (id,tenant_id,page_key,name,schema_json,config_json,version,updated_at,updated_by,status)
       VALUES (?,?,?,?,?,?,1,?,?,'draft')`
    ).run(
      id,
      t.id,
      payload.pageKey,
      String(b.name || '未命名页面').trim() || '未命名页面',
      JSON.stringify(common.schemaJsonFromComponents(payload.components)),
      JSON.stringify(common.configFromPayload(payload)),
      now,
      req.user.name || req.user.id || ''
    );
    recordAudit(req, 'storefront_schema_create', 'page_schema', id, `新建统一店面装修方案「${b.name || '未命名页面'}」`);
    ok(res, { id, status: 'draft', version: 1 });
  });

  app.patch('/api/v1/storefront/pages/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || s.tenant_id !== t.id) return fail(res, '页面方案不存在', 404);
    const b = req.body || {};
    const payload = payloadFromBody(b, t);
    if (!validateTheme(payload, res)) return;
    const name = b.name !== undefined ? String(b.name).trim() || s.name : s.name;
    db.prepare(
      `UPDATE page_schemas SET name=?,page_key=?,schema_json=?,config_json=?,version=?,updated_at=?,updated_by=? WHERE id=?`
    ).run(
      name,
      payload.pageKey,
      JSON.stringify(common.schemaJsonFromComponents(payload.components)),
      JSON.stringify(common.configFromPayload(payload)),
      Number(s.version || 1) + 1,
      fmt(new Date()),
      req.user.name || req.user.id || '',
      s.id
    );
    recordAudit(req, 'storefront_schema_update', 'page_schema', s.id, `更新统一店面装修方案「${name}」`);
    ok(res, { id: s.id, version: Number(s.version || 1) + 1 });
  });

  app.post('/api/v1/storefront/pages/:id/publish', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const campusId = String(req.body?.campusId || '');
    if (!checkCampus(t, campusId, res)) return;
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || s.tenant_id !== t.id) return fail(res, '页面方案不存在', 404);
    const now = fmt(new Date());
    const version = Number(s.version || 1) + 1;
    const tx = db.transaction(() => {
      db.prepare("UPDATE page_schemas SET status='draft' WHERE tenant_id=? AND page_key=? AND id<>? AND status='published'").run(
        t.id,
        s.page_key,
        s.id
      );
      db.prepare("UPDATE page_schemas SET status='published', published_at=?, version=?, updated_at=? WHERE id=?").run(
        now,
        version,
        now,
        s.id
      );
      const payload = common.payloadFromSchema({ ...s, version, published_at: now }, t, campusId);
      common.materialize(ctx, {
        tenantId: t.id,
        campusId,
        payload,
        actor: req.user.name || req.user.id || '',
        source: 'published_schema',
        publishedAt: now
      });
    });
    tx();
    recordAudit(
      req,
      'storefront_publish',
      'page_schema',
      s.id,
      `发布统一店面装修方案「${s.name}」${campusId ? `（${campusId} 院区）` : '（全院）'}`
    );
    ok(res, { id: s.id, status: 'published', version, schemaId: s.id, campusId });
  });

  app.post('/api/v1/storefront/pages/:id/copy', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=?').get(req.params.id);
    if (!s || s.tenant_id !== t.id) return fail(res, '页面方案不存在', 404);
    const id = genId('ps_');
    db.prepare(
      `INSERT INTO page_schemas
        (id,tenant_id,page_key,name,schema_json,config_json,version,updated_at,updated_by,status)
       VALUES (?,?,?,?,?,?,1,?,?,'draft')`
    ).run(
      id,
      t.id,
      s.page_key,
      (s.name || '未命名页面') + '（副本）',
      s.schema_json,
      s.config_json,
      fmt(new Date()),
      req.user.name || req.user.id || ''
    );
    recordAudit(req, 'storefront_schema_copy', 'page_schema', id, `复制统一店面装修方案「${s.name}」`);
    ok(res, { id, status: 'draft' });
  });

  app.get('/api/v1/storefront/preview', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const campusId = String(req.query.campusId || '');
    const schemaId = String(req.query.schemaId || '');
    if (schemaId) {
      const s = db.prepare('SELECT * FROM page_schemas WHERE id=? AND tenant_id=?').get(schemaId, t.id);
      if (!s) return fail(res, '页面方案不存在', 404);
    }
    const payload = common.resolveActive(ctx, t, campusId, { schemaId, preview: !!schemaId });
    const legacy = common.toLegacyPayload(t, campusId, payload);
    ok(res, {
      ...legacy,
      config: common.configFromPayload(payload),
      preview: !!schemaId
    });
  });

  // ==================== 兼容别名：旧店面管理 ====================
  app.get('/api/v1/tenant/storefront', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const rows = db.prepare('SELECT * FROM storefront_configs WHERE tenant_id=? ORDER BY campus_id').all(req.tid);
    ok(
      res,
      rows.map(r => ({
        ...camel(r),
        categories: common.parseJson(r.categories_json, []),
        components: common.normalizeComponents(common.parseJson(r.components_json, []))
      }))
    );
  });

  app.patch('/api/v1/tenant/storefront', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const t = requireTenant(req, res);
    if (!t) return;
    const b = req.body || {};
    const campusId = String(b.campusId || '');
    if (!checkCampus(t, campusId, res)) return;
    const payload = payloadFromBody(b, t);
    if (!validateTheme(payload, res)) return;
    payload.campusId = campusId;

    const cur = db.prepare('SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=?').get(t.id, campusId);
    let schemaId = cur?.schema_id || '';
    if (!schemaId) {
      const name = `快速发布-${campusId || '全院'}`;
      const found = db.prepare('SELECT id FROM page_schemas WHERE tenant_id=? AND name=?').get(t.id, name);
      schemaId = found?.id || genId('ps_');
      if (!found) {
        db.prepare(
          `INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,config_json,version,status)
           VALUES (?,?,'home',?,?,?,1,'published')`
        ).run(
          schemaId,
          t.id,
          name,
          JSON.stringify(common.schemaJsonFromComponents(payload.components)),
          JSON.stringify(common.configFromPayload(payload))
        );
      }
    } else {
      db.prepare('UPDATE page_schemas SET schema_json=?,config_json=?,version=?,status=? WHERE id=?').run(
        JSON.stringify(common.schemaJsonFromComponents(payload.components)),
        JSON.stringify(common.configFromPayload(payload)),
        Number(db.prepare('SELECT version FROM page_schemas WHERE id=?').get(schemaId)?.version || 1) + 1,
        'published',
        schemaId
      );
    }
    payload.schemaId = schemaId;
    common.materialize(ctx, {
      tenantId: t.id,
      campusId,
      payload,
      actor: req.user.name || req.user.id || '',
      source: 'quick',
      publishedAt: fmt(new Date())
    });
    recordAudit(req, 'storefront_update', 'tenant', t.id, `更新${campusId ? '院区' : '全院'}统一店面装修配置（快速保存并生效）`);
    ok(res, common.toLegacyPayload(t, campusId, common.resolveActive(ctx, t, campusId)));
  });

  app.delete('/api/v1/tenant/storefront', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const campusId = String(req.query.campusId || '');
    const cur = db.prepare('SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=?').get(req.tid, campusId);
    if (!cur) return fail(res, '该配置不存在', 404);
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM storefront_configs WHERE id=?').run(cur.id);
      if (cur.schema_id) {
        const s = db.prepare("SELECT id,name FROM page_schemas WHERE id=? AND name LIKE '快速发布-%'").get(cur.schema_id);
        if (s) {
          db.prepare('DELETE FROM page_schemas WHERE id=?').run(s.id);
          db.prepare('DELETE FROM shop_pages WHERE tenant_id=? AND campus_id=? AND schema_id=?').run(req.tid, campusId, s.id);
        }
      }
    });
    tx();
    recordAudit(req, 'storefront_delete', 'tenant', req.tid, `删除${campusId ? '院区' : '全院'}统一店面装修配置，恢复默认`);
    ok(res, { deleted: true });
  });

  app.get('/api/v1/mp/storefront', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    const campusId = String(req.query.campusId || '');
    const payload = common.resolveActive(ctx, t, campusId);
    ok(res, common.toLegacyPayload(t, campusId, payload));
  });
};
