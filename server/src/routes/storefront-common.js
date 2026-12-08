'use strict';
/**
 * 统一店面装修的共享领域逻辑。
 * 店面管理与可视化装修的旧路由、新统一路由都复用这里的数据结构与发布物化逻辑。
 */

const DEFAULT_COMPONENTS = [
  { type: 'hero', title: '品牌头部（本院 · 店名 · Logo）', enabled: true },
  { type: 'search', title: '搜索框', enabled: true },
  { type: 'banner', title: '运营 Banner', enabled: true },
  { type: 'categories', title: '分类宫格', enabled: true },
  { type: 'recommend', title: '专属推荐', enabled: true },
  { type: 'departments', title: '科室导航', enabled: true },
  { type: 'coupons', title: '优惠券', enabled: true },
  { type: 'goods', title: '精选热卖', enabled: true }
];

const DEFAULT_CATEGORIES = [
  { label: '职工专区', icon: '\u{1F454}', scene: '全部', hl: true },
  { label: '住院必需', icon: '\u{1F6CF}', scene: '入院必备' },
  { label: '特殊食品', icon: '\u{1F955}', scene: '住院期间' },
  { label: '药食同源', icon: '\u{1F33F}', scene: '住院期间' },
  { label: '康复保健', icon: '\u{1FA7A}', scene: '术后康复' },
  { label: '科室导航', icon: '\u{1F3E5}', scene: '科室导航' },
  { label: '食品饮料', icon: '\u{1F964}', scene: '住院期间' },
  { label: '日用百货', icon: '\u{1F9FB}', scene: '入院必备' },
  { label: '水果鲜花', icon: '\u{1F34E}', scene: '住院期间' },
  { label: '快递到家', icon: '\u{1F4E6}', scene: '居家管理', hl: true }
];

const COMPONENT_ALIAS = { wardbar: 'hero', scenes: 'categories', notice: 'notice' };
const COMPONENT_TITLES = Object.fromEntries(DEFAULT_COMPONENTS.map(c => [c.type, c.title]));
COMPONENT_TITLES.notice = '配送说明入口';

function parseJson(value, fallback) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (_) {
    return fallback;
  }
}

function normalizeComponents(input) {
  const list = Array.isArray(input) ? input : [];
  return list
    .filter(c => c && typeof c === 'object')
    .map(c => {
      const type = COMPONENT_ALIAS[String(c.type || '')] || String(c.type || '');
      return {
        ...c,
        type,
        title: String(c.title || COMPONENT_TITLES[type] || type),
        enabled: c.enabled !== false
      };
    });
}

function normalizeCategories(input) {
  const list = Array.isArray(input) ? input : [];
  return list
    .filter(c => c && typeof c === 'object' && String(c.label || '').trim())
    .map(c => ({
      label: String(c.label).trim(),
      icon: String(c.icon || ''),
      iconUrl: String(c.iconUrl || ''),
      scene: String(c.scene || '全部'),
      hl: !!c.hl
    }));
}

function defaultBrand(t) {
  return {
    storeName: t?.name || '',
    logoUrl: '',
    bannerTitle: t?.banner_title || '新品推荐',
    bannerSub: t?.banner_sub || '',
    bannerImage: '',
    noticeTitle: '',
    noticeContent: ''
  };
}

function defaultTheme() {
  return { primary: '#1E5B96', secondary: '#2E7AC4' };
}

function defaultPayload(t, campusId = '') {
  return {
    pageKey: 'home',
    campusId,
    brand: defaultBrand(t),
    theme: defaultTheme(),
    categories: DEFAULT_CATEGORIES.map(c => ({ ...c })),
    components: DEFAULT_COMPONENTS.map(c => ({ ...c })),
    schemaId: '',
    version: 1,
    source: 'default',
    publishedAt: '',
    updatedAt: '',
    updatedBy: ''
  };
}

function payloadFromRow(row, t) {
  const components = normalizeComponents(parseJson(row.components_json, []));
  const categories = normalizeCategories(parseJson(row.categories_json, []));
  return {
    pageKey: 'home',
    campusId: row.campus_id || '',
    brand: {
      storeName: row.store_name || t?.name || '',
      logoUrl: row.logo_url || '',
      bannerTitle: row.banner_title || t?.banner_title || '新品推荐',
      bannerSub: row.banner_sub || t?.banner_sub || '',
      bannerImage: row.banner_image || '',
      noticeTitle: row.notice_title || '',
      noticeContent: row.notice_content || ''
    },
    theme: {
      primary: row.theme_primary || defaultTheme().primary,
      secondary: row.theme_secondary || row.theme_primary || defaultTheme().secondary
    },
    categories: categories.length ? categories : DEFAULT_CATEGORIES.map(c => ({ ...c })),
    components: components.length ? components : DEFAULT_COMPONENTS.map(c => ({ ...c })),
    schemaId: row.schema_id || '',
    version: Number(row.version || 1),
    source: row.source || 'storefront',
    publishedAt: row.published_at || '',
    updatedAt: row.updated_at || '',
    updatedBy: row.updated_by || ''
  };
}

function payloadFromSchema(schema, t, campusId = '') {
  const cfg = parseJson(schema.config_json, {});
  const legacyComponents = parseJson(schema.schema_json, []);
  const components = normalizeComponents(
    Array.isArray(cfg.components) && cfg.components.length ? cfg.components : legacyComponents
  );
  const categories = normalizeCategories(cfg.categories);
  return {
    pageKey: String(cfg.pageKey || schema.page_key || 'home'),
    campusId,
    brand: { ...defaultBrand(t), ...(cfg.brand && typeof cfg.brand === 'object' ? cfg.brand : {}) },
    theme: { ...defaultTheme(), ...(cfg.theme && typeof cfg.theme === 'object' ? cfg.theme : {}) },
    categories: categories.length ? categories : DEFAULT_CATEGORIES.map(c => ({ ...c })),
    components,
    schemaId: schema.id,
    version: Number(schema.version || 1),
    source: 'published_schema',
    publishedAt: schema.published_at || '',
    updatedAt: schema.updated_at || '',
    updatedBy: schema.updated_by || ''
  };
}

function configFromPayload(payload) {
  return {
    pageKey: String(payload?.pageKey || 'home'),
    brand: payload?.brand && typeof payload.brand === 'object' ? payload.brand : defaultBrand(null),
    theme: payload?.theme && typeof payload.theme === 'object' ? payload.theme : defaultTheme(),
    categories: normalizeCategories(payload?.categories),
    components: normalizeComponents(payload?.components)
  };
}

function schemaJsonFromComponents(components) {
  return normalizeComponents(components).map(({ type, title, enabled }) => ({ type, title, enabled }));
}

function toLegacyPayload(t, campusId, payload) {
  const source = payload.source || 'storefront';
  const componentSource = source === 'published_schema' ? 'decoration' : source === 'default' ? 'default' : 'storefront';
  return {
    tenantId: t.id,
    campusId: campusId || '',
    storeName: payload.brand.storeName,
    logoUrl: payload.brand.logoUrl,
    bannerTitle: payload.brand.bannerTitle,
    bannerSub: payload.brand.bannerSub,
    bannerImage: payload.brand.bannerImage,
    noticeTitle: payload.brand.noticeTitle,
    noticeContent: payload.brand.noticeContent,
    themePrimary: payload.theme.primary,
    themeSecondary: payload.theme.secondary,
    categories: payload.categories,
    components: payload.components,
    componentSource,
    source,
    schemaId: payload.schemaId || '',
    version: payload.version || 1,
    publishedAt: payload.publishedAt || '',
    updatedAt: payload.updatedAt || '',
    updatedBy: payload.updatedBy || ''
  };
}

function resolveActive(ctx, tenant, campusId, options = {}) {
  const { db } = ctx;
  if (options.schemaId) {
    const s = db.prepare('SELECT * FROM page_schemas WHERE id=? AND tenant_id=?').get(options.schemaId, tenant.id);
    if (!s) return null;
    const payload = payloadFromSchema(s, tenant, campusId);
    return { ...payload, source: options.preview ? 'preview' : payload.source };
  }
  const row =
    db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id=? AND status='active'").get(tenant.id, campusId || '') ||
    db.prepare("SELECT * FROM storefront_configs WHERE tenant_id=? AND campus_id='' AND status='active'").get(tenant.id);
  if (row) return payloadFromRow(row, tenant);

  let sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id=? AND status='active'").get(tenant.id, campusId || '');
  if (!sp) sp = db.prepare("SELECT * FROM shop_pages WHERE tenant_id=? AND campus_id='' AND status='active'").get(tenant.id);
  if (sp) {
    const s = db
      .prepare("SELECT * FROM page_schemas WHERE id=? AND tenant_id=? AND status='published'")
      .get(sp.schema_id, tenant.id);
    if (s) return payloadFromSchema(s, tenant, campusId);
  }
  return defaultPayload(tenant, campusId);
}

function materialize(ctx, { tenantId, campusId, payload, actor, source = 'published_schema', publishedAt = '' }) {
  const { db, fmt } = ctx;
  const now = fmt(new Date());
  const stamp = publishedAt || now;
  const values = [
    payload.brand.storeName || '',
    payload.brand.logoUrl || '',
    payload.brand.bannerTitle || '',
    payload.brand.bannerSub || '',
    payload.brand.bannerImage || '',
    payload.brand.noticeTitle || '',
    payload.brand.noticeContent || '',
    payload.theme.primary || defaultTheme().primary,
    payload.theme.secondary || defaultTheme().secondary,
    JSON.stringify(payload.categories || []),
    JSON.stringify(payload.components || []),
    payload.schemaId || '',
    stamp,
    actor || '',
    Number(payload.version || 1),
    source,
    now,
    actor || ''
  ];
  const cur = db.prepare('SELECT id FROM storefront_configs WHERE tenant_id=? AND campus_id=?').get(tenantId, campusId || '');
  if (cur) {
    db.prepare(
      `UPDATE storefront_configs SET store_name=?,logo_url=?,banner_title=?,banner_sub=?,banner_image=?,
        notice_title=?,notice_content=?,theme_primary=?,theme_secondary=?,categories_json=?,components_json=?,
        schema_id=?,published_at=?,published_by=?,version=?,source=?,updated_at=?,updated_by=? WHERE id=?`
    ).run(...values, cur.id);
  } else {
    db.prepare(
      `INSERT INTO storefront_configs
        (tenant_id,campus_id,store_name,logo_url,banner_title,banner_sub,banner_image,notice_title,notice_content,
         theme_primary,theme_secondary,categories_json,components_json,schema_id,published_at,published_by,version,source,
         updated_at,updated_by,status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active')`
    ).run(tenantId, campusId || '', ...values);
  }
  db.prepare(
    `INSERT INTO shop_pages (id,tenant_id,campus_id,page_key,schema_id,status) VALUES (?,?,?,?,?,'active')
     ON CONFLICT(tenant_id,campus_id,page_key) DO UPDATE SET schema_id=excluded.schema_id,status='active'`
  ).run(ctx.genId('sp_'), tenantId, campusId || '', payload.pageKey || 'home', payload.schemaId || '');
}

module.exports = {
  DEFAULT_COMPONENTS,
  DEFAULT_CATEGORIES,
  COMPONENT_ALIAS,
  parseJson,
  normalizeComponents,
  normalizeCategories,
  defaultBrand,
  defaultTheme,
  defaultPayload,
  payloadFromRow,
  payloadFromSchema,
  configFromPayload,
  schemaJsonFromComponents,
  toLegacyPayload,
  resolveActive,
  materialize
};
