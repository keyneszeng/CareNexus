'use strict';
/**
 * 小程序店面管理领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function storefrontRoutes(app, ctx) {
  const { db, fmt, R, MANAGERS, ok, fail, auth, requireRole, tenant, getTenantOrFail, recordAudit, jsonArray, camel } = ctx;

  // ==================== 小程序店面管理 ====================
  const STOREFRONT_COMPONENTS = [
    { type: 'hero', title: '品牌头部（本院 · 店名 · Logo）', enabled: true },
    { type: 'search', title: '搜索框', enabled: true },
    { type: 'banner', title: '运营 Banner', enabled: true },
    { type: 'categories', title: '分类宫格', enabled: true },
    { type: 'recommend', title: '专属推荐', enabled: true },
    { type: 'departments', title: '科室导航', enabled: true },
    { type: 'coupons', title: '优惠券', enabled: true },
    { type: 'goods', title: '精选热卖', enabled: true }
  ];
  const STOREFRONT_CATEGORIES = [
    { label: '职工专区', icon: '👔', scene: '全部', hl: true },
    { label: '住院必需', icon: '🛏', scene: '入院必备' },
    { label: '特殊食品', icon: '🥛', scene: '住院期间' },
    { label: '药食同源', icon: '🌿', scene: '住院期间' },
    { label: '康复保健', icon: '🩺', scene: '术后康复' },
    { label: '科室导航', icon: '🏥', scene: '科室导航' },
    { label: '食品饮料', icon: '🥤', scene: '住院期间' },
    { label: '日用百货', icon: '🧻', scene: '入院必备' },
    { label: '水果鲜花', icon: '🍎', scene: '住院期间' },
    { label: '快递到家', icon: '📦', scene: '居家管理', hl: true }
  ];
  const COMPONENT_ALIAS = { wardbar: 'hero', scenes: 'categories', notice: 'notice' };

  function storefrontActiveComponents(t, campusId) {
    const row =
      db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '') ||
      db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
    const custom = row ? jsonArray(row.components_json) : [];
    if (custom.length) return { list: custom.map(c => ({ ...c, type: COMPONENT_ALIAS[c.type] || c.type })), source: 'storefront' };
    // 兼容已发布的可视化装修方案
    let sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '');
    if (!sp) sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
    if (sp) {
      const s = db.prepare("SELECT * FROM page_schemas WHERE id=? AND status='published'").get(sp.schema_id);
      if (s) {
        const list = jsonArray(s.schema_json)
          .filter(c => c.enabled !== false)
          .map(c => ({ ...c, type: COMPONENT_ALIAS[c.type] || c.type }));
        if (list.length) return { list, source: 'decoration' };
      }
    }
    return { list: STOREFRONT_COMPONENTS, source: 'default' };
  }

  function storefrontPayload(t, campusId) {
    const row =
      db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=? AND status='active'").get(t.id, campusId || '') ||
      db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id='' AND status='active'").get(t.id);
    const active = storefrontActiveComponents(t, campusId);
    const cats = row ? jsonArray(row.categories_json) : [];
    return {
      tenantId: t.id,
      campusId: campusId || '',
      storeName: (row && row.store_name) || t.name,
      logoUrl: (row && row.logo_url) || '',
      bannerTitle: (row && row.banner_title) || t.banner_title || '新品推荐',
      bannerSub: (row && row.banner_sub) || t.banner_sub || '',
      bannerImage: (row && row.banner_image) || '',
      noticeTitle: (row && row.notice_title) || '',
      noticeContent: (row && row.notice_content) || '',
      themePrimary: (row && row.theme_primary) || '',
      themeSecondary: (row && row.theme_secondary) || '',
      categories: cats.length ? cats : STOREFRONT_CATEGORIES,
      components: active.list,
      componentSource: active.source,
      updatedAt: (row && row.updated_at) || '',
      updatedBy: (row && row.updated_by) || ''
    };
  }

  app.get('/api/v1/tenant/storefront', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const rows = db.prepare('SELECT * FROM storefront_configs WHERE tenant_id=? ORDER BY campus_id').all(req.tid);
    ok(
      res,
      rows.map(r => ({
        ...camel(r),
        categories: jsonArray(r.categories_json),
        components: jsonArray(r.components_json)
      }))
    );
  });

  app.patch('/api/v1/tenant/storefront', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const campusId = String(b.campusId || '');
    if (campusId && !db.prepare('SELECT 1 FROM campuses WHERE id=? AND tenant_id=?').get(campusId, req.tid))
      return fail(res, '院区不存在', 404);
    const colors = [
      ['themePrimary', b.themePrimary],
      ['themeSecondary', b.themeSecondary]
    ];
    for (const [label, val] of colors) {
      if (val && !/^#[0-9a-fA-F]{6}$/.test(String(val))) return fail(res, label + ' 必须是 #RRGGBB 格式');
    }
    const vals = [
      String(b.storeName || '').trim(),
      String(b.logoUrl || '').trim(),
      String(b.bannerTitle || '').trim(),
      String(b.bannerSub || '').trim(),
      String(b.bannerImage || '').trim(),
      String(b.noticeTitle || '').trim(),
      String(b.noticeContent || '').trim(),
      String(b.themePrimary || '').trim(),
      String(b.themeSecondary || '').trim(),
      JSON.stringify(Array.isArray(b.categories) ? b.categories : []),
      JSON.stringify(Array.isArray(b.components) ? b.components : []),
      fmt(new Date()),
      req.user.name || req.user.id || ''
    ];
    const cur = db.prepare('SELECT id FROM storefront_configs WHERE tenant_id=? AND campus_id=?').get(req.tid, campusId);
    if (cur) {
      db.prepare(
        `UPDATE storefront_configs SET store_name=?,logo_url=?,banner_title=?,banner_sub=?,banner_image=?,
      notice_title=?,notice_content=?,theme_primary=?,theme_secondary=?,categories_json=?,components_json=?,
      updated_at=?,updated_by=? WHERE id=?`
      ).run(...vals, cur.id);
    } else {
      db.prepare(
        `INSERT INTO storefront_configs
      (tenant_id,campus_id,store_name,logo_url,banner_title,banner_sub,banner_image,notice_title,notice_content,
       theme_primary,theme_secondary,categories_json,components_json,updated_at,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(req.tid, campusId, ...vals);
    }
    recordAudit(req, 'storefront_update', 'tenant', req.tid, `更新${campusId ? '院区' : '全院'}小程序店面配置（店名/展示样式/组件编排）`);
    ok(res, storefrontPayload(getTenantOrFail(req.tid), campusId));
  });

  app.delete('/api/v1/tenant/storefront', auth, tenant, requireRole(R.PLATFORM, R.HOSPITAL), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const campusId = String(req.query.campusId || '');
    const r = db.prepare('DELETE FROM storefront_configs WHERE tenant_id=? AND campus_id=?').run(req.tid, campusId);
    if (!r.changes) return fail(res, '该配置不存在', 404);
    recordAudit(req, 'storefront_delete', 'tenant', req.tid, `删除${campusId ? '院区' : '全院'}小程序店面配置，恢复默认`);
    ok(res, { deleted: true });
  });

  app.get('/api/v1/mp/storefront', (req, res) => {
    const t = db.prepare('SELECT * FROM tenants WHERE appid=? AND status=1').get(req.query.appid);
    if (!t) return fail(res, '未知租户', 404);
    ok(res, storefrontPayload(t, String(req.query.campusId || '')));
  });
};
