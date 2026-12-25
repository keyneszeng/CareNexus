const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');

const db = new Database(process.env.CARENA_DB_PATH || path.join(__dirname, 'saas-mall.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -32000');

// ---------- 密码哈希（scrypt + 随机 salt，格式 salt:hash） ----------
// 生产环境建议换成 bcrypt/argon2；此处用 Node 内置 scrypt 避免额外依赖
function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(plain, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(calc, 'hex'));
}

// ---------- 时间工具：全系统统一北京时间（UTC+8） ----------
// 显式按 UTC+8 计算，不依赖服务器本地时区，避免部署到 UTC 机器后时间漂移
const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;
function fmt(d = new Date()) {
  const t = new Date((d instanceof Date ? d.getTime() : Number(d) || Date.now()) + BJ_OFFSET_MS);
  const p = n => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}
function ago(days, hours = 0, minutes = 0) {
  return fmt(new Date(Date.now() - ((days * 24 + hours) * 60 + minutes) * 60000));
}

db.exec(`
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  appid TEXT NOT NULL UNIQUE,
  sub_mchid TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  service_hours TEXT DEFAULT '',
  base_fee REAL DEFAULT 0,
  free_threshold REAL DEFAULT 0,
  express_fee REAL DEFAULT 8,
  express_free_threshold REAL DEFAULT 99,
  points_rate REAL DEFAULT 1,
  rebate_unit_price REAL DEFAULT 0.01,
  audience_enabled INTEGER DEFAULT 0,
  ui_preset TEXT DEFAULT 'medical_blue',
  ui_custom_json TEXT DEFAULT '',
  banner_title TEXT DEFAULT '',
  banner_sub TEXT DEFAULT '',
  notice_enabled INTEGER DEFAULT 1,
  notice_title TEXT DEFAULT '',
  notice_items TEXT DEFAULT '[]',
  auto_print INTEGER DEFAULT 0,
  print_copies INTEGER DEFAULT 1,
  status INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- 小程序店面管理：租户级 / 院区级展示配置，发布即生效
CREATE TABLE IF NOT EXISTS storefront_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  store_name TEXT DEFAULT '',
  logo_url TEXT DEFAULT '',
  banner_title TEXT DEFAULT '',
  banner_sub TEXT DEFAULT '',
  banner_image TEXT DEFAULT '',
  notice_title TEXT DEFAULT '',
  notice_content TEXT DEFAULT '',
  theme_primary TEXT DEFAULT '',
  theme_secondary TEXT DEFAULT '',
  categories_json TEXT DEFAULT '[]',
  components_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'active',
  updated_at TEXT DEFAULT (datetime('now','+8 hours')),
  updated_by TEXT DEFAULT '',
  UNIQUE(tenant_id,campus_id)
);
CREATE TABLE IF NOT EXISTS campuses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort INTEGER DEFAULT 0,
  latitude REAL DEFAULT 0,
  longitude REAL DEFAULT 0,
  address TEXT DEFAULT '',
  min_order_amount REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS patients (
  openid TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  nickname TEXT DEFAULT '',
  avatar TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  latitude REAL DEFAULT 0,
  longitude REAL DEFAULT 0,
  campus_id TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  bed_no TEXT DEFAULT '',
  department_id TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  last_login_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT DEFAULT '',
  building TEXT DEFAULT '',
  floor TEXT DEFAULT '',
  aliases TEXT DEFAULT '[]',
  is_icu INTEGER DEFAULT 0,
  is_isolation INTEGER DEFAULT 0,
  need_nurse_collect INTEGER DEFAULT 0,
  delivery_window TEXT DEFAULT '',
  nurse_phone TEXT DEFAULT '',
  bed_count INTEGER DEFAULT 0,
  delivery_notice TEXT DEFAULT '',
  delivery_group TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  effective_from TEXT DEFAULT '',
  version INTEGER DEFAULT 1,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS platform_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'platform_admin'
);
CREATE TRIGGER IF NOT EXISTS trg_platform_accounts_singleton
BEFORE INSERT ON platform_accounts
WHEN (SELECT COUNT(*) FROM platform_accounts) >= 1
BEGIN
  SELECT RAISE(ABORT, '每个服务器仅允许存在唯一系统管理员账号');
END;
CREATE TRIGGER IF NOT EXISTS trg_platform_accounts_no_delete
BEFORE DELETE ON platform_accounts
WHEN (SELECT COUNT(*) FROM platform_accounts) <= 1
BEGIN
  SELECT RAISE(ABORT, '不能删除服务器唯一的系统管理员账号');
END;
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS staff_scopes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  UNIQUE(staff_id, campus_id, department_id)
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT DEFAULT '',
  spec TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  initial_stock INTEGER DEFAULT 0,
  stock INTEGER DEFAULT 0,
  sold_count INTEGER DEFAULT 0,
  status TEXT DEFAULT 'on_sale',
  category_id TEXT DEFAULT '',
  goods_type TEXT DEFAULT 'goods',
  qualification_no TEXT DEFAULT '',
  audience_scope TEXT DEFAULT '[]',
  merchant_id TEXT DEFAULT '',
  locked_stock INTEGER DEFAULT 0,
  transit_stock INTEGER DEFAULT 0,
  safety_stock INTEGER DEFAULT 0,
  image_url TEXT DEFAULT '',
  delivery_modes TEXT DEFAULT '["bed","pickup"]',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, sku)
);
CREATE TABLE IF NOT EXISTS product_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  UNIQUE(product_id, campus_id, department_id)
);
CREATE TABLE IF NOT EXISTS stock_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  sku TEXT DEFAULT '',
  product_name TEXT DEFAULT '',
  delta INTEGER NOT NULL,
  after_stock INTEGER NOT NULL,
  operator TEXT DEFAULT '',
  note TEXT DEFAULT '',
  time TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  department_id TEXT DEFAULT '',
  bed_no TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  delivery_mode TEXT DEFAULT 'delivery',
  status TEXT DEFAULT 'pending_print',
  rider_id TEXT DEFAULT '',
  pay_channel TEXT DEFAULT '',
  transaction_id TEXT DEFAULT '',
  received_account_hint TEXT DEFAULT '',
  openid TEXT DEFAULT '',
  pay_status TEXT DEFAULT 'unpaid',
  prepay_id TEXT DEFAULT '',
  pay_time TEXT DEFAULT '',
  goods_amount REAL DEFAULT 0,
  delivery_fee REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  dept_snapshot TEXT DEFAULT '',
  bed_no_std TEXT DEFAULT '',
  audience_type TEXT DEFAULT 'patient',
  merchant_id TEXT DEFAULT '',
  coupon_id TEXT DEFAULT '',
  coupon_discount REAL DEFAULT 0,
  order_type TEXT DEFAULT 'goods',
  service_status TEXT DEFAULT '',
  accepted_at TEXT DEFAULT '',
  delivered_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  product_id TEXT DEFAULT '',
  name TEXT DEFAULT '',
  qty INTEGER DEFAULT 0,
  price REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS returns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  department_id TEXT DEFAULT '',
  bed_no TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  product_id TEXT DEFAULT '',
  product_name TEXT DEFAULT '',
  qty INTEGER DEFAULT 0,
  refund_amount REAL DEFAULT 0,
  include_delivery_fee INTEGER DEFAULT 0,
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  pay_channel TEXT DEFAULT '',
  transaction_id TEXT DEFAULT '',
  openid TEXT DEFAULT '',
  out_refund_no TEXT DEFAULT '',
  channel_refund_id TEXT DEFAULT '',
  received_account TEXT DEFAULT '',
  fail_reason TEXT DEFAULT '',
  approve_reason TEXT DEFAULT '',
  approve_by TEXT DEFAULT '',
  approved_at TEXT DEFAULT '',
  refunded_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS sms_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- 商品类目树：type 区分实物/服务/虚拟，合规与配送属性挂在类目上（评审文档 10.4）
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  parent_id TEXT DEFAULT '',
  level INTEGER DEFAULT 1,
  name TEXT NOT NULL,
  code TEXT DEFAULT '',
  type TEXT DEFAULT 'goods',
  qualification_type TEXT DEFAULT '',
  required_certs TEXT DEFAULT '[]',
  delivery_attrs TEXT DEFAULT '[]',
  refund_policy TEXT DEFAULT '',
  infection_control TEXT DEFAULT '[]',
  points_rate REAL DEFAULT 1,
  audience_scope TEXT DEFAULT '[]',
  sort INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  UNIQUE(tenant_id, code)
);
-- 操作审计：改价、指派、退款、授权全量留痕（P0-5）
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT DEFAULT '',
  actor TEXT DEFAULT '',
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT DEFAULT '',
  target_id TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- 科室业绩：日汇总与月结封账（评审文档 6.3，替代消费者积分）
CREATE TABLE IF NOT EXISTS dept_perf_daily (
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  dept_id TEXT NOT NULL,
  stat_date TEXT NOT NULL,
  order_cnt INTEGER DEFAULT 0,
  gmv REAL DEFAULT 0,
  refund_amt REAL DEFAULT 0,
  net_gmv REAL DEFAULT 0,
  points REAL DEFAULT 0,
  PRIMARY KEY (tenant_id, dept_id, stat_date)
);
CREATE TABLE IF NOT EXISTS dept_perf_month (
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  dept_id TEXT NOT NULL,
  stat_month TEXT NOT NULL,
  order_cnt INTEGER DEFAULT 0,
  gmv REAL DEFAULT 0,
  refund_amt REAL DEFAULT 0,
  net_gmv REAL DEFAULT 0,
  points REAL DEFAULT 0,
  rebate_amount REAL DEFAULT 0,
  sealed INTEGER DEFAULT 0,
  PRIMARY KEY (tenant_id, dept_id, stat_month)
);
-- ============ 多商户与结算（P1-1） ============
CREATE TABLE IF NOT EXISTS merchants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'self',
  level TEXT DEFAULT 'standard',
  contact_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  commission_rate REAL DEFAULT 0,
  settlement_cycle TEXT DEFAULT 'monthly',
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS settlement_bills (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  period TEXT NOT NULL,
  order_cnt INTEGER DEFAULT 0,
  gmv REAL DEFAULT 0,
  refund_amt REAL DEFAULT 0,
  commission REAL DEFAULT 0,
  settlement_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  confirmed_at TEXT DEFAULT '',
  paid_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, merchant_id, period)
);
-- ============ 供应链：供应商/入库单/盘点（P1-2） ============
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  qualification_no TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  status TEXT DEFAULT 'draft',
  total_amount REAL DEFAULT 0,
  operator TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  received_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS purchase_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT DEFAULT '',
  qty INTEGER DEFAULT 0,
  unit_cost REAL DEFAULT 0,
  amount REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS stock_checks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  product_id TEXT NOT NULL,
  product_name TEXT DEFAULT '',
  book_stock INTEGER DEFAULT 0,
  actual_stock INTEGER DEFAULT 0,
  difference INTEGER DEFAULT 0,
  note TEXT DEFAULT '',
  operator TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ 订阅消息推送（P0-4 补齐） ============
CREATE TABLE IF NOT EXISTS message_templates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  scene TEXT NOT NULL,
  title TEXT DEFAULT '',
  template_id TEXT DEFAULT '',
  content_template TEXT DEFAULT '',
  enabled INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, scene)
);
CREATE TABLE IF NOT EXISTS message_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT DEFAULT '',
  scene TEXT DEFAULT '',
  openid TEXT DEFAULT '',
  order_id TEXT DEFAULT '',
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  status TEXT DEFAULT 'mock',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ 可视化装修（P2-1 补齐） ============
CREATE TABLE IF NOT EXISTS page_schemas (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  page_key TEXT DEFAULT 'home',
  name TEXT DEFAULT '',
  schema_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'draft',
  published_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS shop_pages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  page_key TEXT DEFAULT 'home',
  schema_id TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  UNIQUE(tenant_id, campus_id, page_key)
);
CREATE TABLE IF NOT EXISTS splash_screens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  image_url TEXT DEFAULT '',
  link_url TEXT DEFAULT '',
  start_at TEXT DEFAULT '',
  end_at TEXT DEFAULT '',
  status TEXT DEFAULT 'active'
);
-- ============ 角色级权限下发矩阵：平台→医院、医院→运营（默认全关，未配置即关闭） ============
CREATE TABLE IF NOT EXISTS permission_grants (
  id TEXT PRIMARY KEY,
  scope_tenant_id TEXT NOT NULL,
  target_role TEXT NOT NULL,
  perm_key TEXT NOT NULL,
  read_enabled INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 0,
  granted_by TEXT DEFAULT '',
  granted_at TEXT DEFAULT '',
  UNIQUE(scope_tenant_id, target_role, perm_key)
);
-- 指定到人的权限下发：上级管理员勾选具体下级管理员后逐项授权；优先于角色级默认配置
CREATE TABLE IF NOT EXISTS staff_permission_grants (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  perm_key TEXT NOT NULL,
  read_enabled INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 0,
  granted_by TEXT DEFAULT '',
  granted_at TEXT DEFAULT '',
  UNIQUE(staff_id, perm_key)
);
-- ============ 优惠券营销（P2-2 补齐：简版满减 + 优惠券） ============
CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'full_reduce',
  threshold REAL DEFAULT 0,
  amount REAL DEFAULT 0,
  total INTEGER DEFAULT 0,
  claimed INTEGER DEFAULT 0,
  used INTEGER DEFAULT 0,
  valid_from TEXT DEFAULT '',
  valid_to TEXT DEFAULT '',
  scope TEXT DEFAULT 'all',
  scope_value TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS user_coupons (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  openid TEXT NOT NULL,
  status TEXT DEFAULT 'unused',
  claimed_at TEXT DEFAULT (datetime('now','+8 hours')),
  used_at TEXT DEFAULT '',
  order_id TEXT DEFAULT ''
);
-- ============ 租户自助计费（P2-4 补齐） ============
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_monthly REAL DEFAULT 0,
  max_departments INTEGER DEFAULT 0,
  max_products INTEGER DEFAULT 0,
  features TEXT DEFAULT '[]',
  status TEXT DEFAULT 'active'
);
CREATE TABLE IF NOT EXISTS tenant_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  start_at TEXT DEFAULT '',
  expire_at TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  auto_renew INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS billing_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  subscription_id TEXT DEFAULT '',
  amount REAL DEFAULT 0,
  period TEXT DEFAULT '',
  status TEXT DEFAULT 'paid',
  paid_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ 服务包履约：预约/随访/协议（第 12 章） ============
CREATE TABLE IF NOT EXISTS service_bookings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  openid TEXT DEFAULT '',
  service_date TEXT DEFAULT '',
  service_time TEXT DEFAULT '',
  staff_name TEXT DEFAULT '',
  address TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS service_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  booking_id TEXT DEFAULT '',
  visit_date TEXT DEFAULT '',
  content TEXT DEFAULT '',
  staff_name TEXT DEFAULT '',
  next_plan TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS service_agreements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  openid TEXT DEFAULT '',
  agreement_text TEXT DEFAULT '',
  signed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ 骑手轨迹（独立骑手端） ============
CREATE TABLE IF NOT EXISTS delivery_tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  rider_id TEXT DEFAULT '',
  latitude REAL DEFAULT 0,
  longitude REAL DEFAULT 0,
  location_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  source TEXT DEFAULT 'self_operated',
  provider_id TEXT DEFAULT '',
  external_track_id TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ 外部配送系统对接 ============
CREATE TABLE IF NOT EXISTS delivery_providers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  app_key TEXT NOT NULL,
  app_secret TEXT NOT NULL,
  dispatch_path TEXT DEFAULT '/orders',
  timeout_ms INTEGER DEFAULT 5000,
  retry_max INTEGER DEFAULT 2,
  enabled INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, code)
);
CREATE TABLE IF NOT EXISTS delivery_dispatch_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  action TEXT NOT NULL,
  request_url TEXT DEFAULT '',
  request_body TEXT DEFAULT '',
  response_body TEXT DEFAULT '',
  http_status INTEGER DEFAULT 0,
  external_code INTEGER DEFAULT 0,
  success INTEGER DEFAULT 0,
  attempts INTEGER DEFAULT 0,
  duration_ms INTEGER DEFAULT 0,
  error_code TEXT DEFAULT '',
  error_message TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS delivery_callback_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(provider_id, event_id)
);
-- ============ PRD 补齐：库存按院区 × 店铺 × 仓库三维建账 ============
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  merchant_id TEXT DEFAULT '',
  warehouse_code TEXT DEFAULT 'MAIN',
  product_id TEXT NOT NULL,
  total_qty INTEGER DEFAULT 0,
  locked_qty INTEGER DEFAULT 0,
  sold_qty INTEGER DEFAULT 0,
  safety_qty INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id,campus_id,merchant_id,warehouse_code,product_id)
);
-- ============ PRD 补齐：支付流水独立成表，支持按日对账 ============
CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  out_trade_no TEXT DEFAULT '',
  transaction_id TEXT DEFAULT '',
  amount REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  paid_at TEXT DEFAULT '',
  raw TEXT DEFAULT '',
  reconcile_status TEXT DEFAULT 'matched',
  reconcile_note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id,out_trade_no)
);
-- ============ PRD 补齐：病区推荐映射配置（FR-RCD-001） ============
CREATE TABLE IF NOT EXISTS recommendation_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  ref_id TEXT DEFAULT '',
  ref_value TEXT DEFAULT '',
  weight INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- ============ PRD 补齐：科室积分返还单（FR-RPT-004） ============
CREATE TABLE IF NOT EXISTS rebate_bills (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  month TEXT NOT NULL,
  department_id TEXT NOT NULL,
  points REAL DEFAULT 0,
  amount REAL DEFAULT 0,
  status TEXT DEFAULT 'draft',
  finance_reviewer TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  payment_status TEXT DEFAULT 'unpaid',
  paid_at TEXT DEFAULT '',
  usage_note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id,month,department_id)
);
-- ============ PRD 补齐：关键行为埋点（第 7 章） ============
CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  event TEXT NOT NULL,
  openid TEXT DEFAULT '',
  params TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories(tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id);
CREATE TABLE IF NOT EXISTS order_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  department_id TEXT DEFAULT '',
  rider_id TEXT DEFAULT '',
  order_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  from_status TEXT DEFAULT '',
  to_status TEXT DEFAULT '',
  title TEXT NOT NULL,
  message TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  bed_no TEXT DEFAULT '',
  total_amount REAL DEFAULT 0,
  actor_name TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE INDEX IF NOT EXISTS idx_order_notif_tenant_id ON order_notifications(tenant_id, id DESC);
CREATE TABLE IF NOT EXISTS order_invoices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  department_id TEXT DEFAULT '',
  order_id TEXT NOT NULL UNIQUE,
  openid TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  invoice_type TEXT DEFAULT 'personal',
  title TEXT NOT NULL,
  tax_no TEXT DEFAULT '',
  email TEXT NOT NULL,
  remark TEXT DEFAULT '',
  amount REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  invoice_no TEXT DEFAULT '',
  invoice_url TEXT DEFAULT '',
  handle_note TEXT DEFAULT '',
  handled_by TEXT DEFAULT '',
  handled_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE INDEX IF NOT EXISTS idx_order_invoices_tenant ON order_invoices(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(tenant_id,status);
CREATE INDEX IF NOT EXISTS idx_returns_tenant ON returns(tenant_id);
CREATE INDEX IF NOT EXISTS idx_listings_product ON product_listings(product_id);
CREATE INDEX IF NOT EXISTS idx_scopes_staff ON staff_scopes(staff_id);
CREATE INDEX IF NOT EXISTS idx_inventory_lookup ON inventory(tenant_id,campus_id,product_id);
CREATE INDEX IF NOT EXISTS idx_paytx_order ON payment_transactions(tenant_id,order_id);
CREATE INDEX IF NOT EXISTS idx_paytx_status ON payment_transactions(tenant_id,status,paid_at);
CREATE INDEX IF NOT EXISTS idx_reco_dept ON recommendation_rules(tenant_id,department_id,status);
CREATE INDEX IF NOT EXISTS idx_rebate_month ON rebate_bills(tenant_id,month);
CREATE INDEX IF NOT EXISTS idx_analytics_event ON analytics_events(tenant_id,event,created_at);

-- ============ PRD v1.3 补齐表：合规禁用词 / 批号效期 / 调价 / 素材库 / 导入导出 / 公告 / 排班 / 异常工单 / 登录日志 / 出院后管理预留 ============
CREATE TABLE IF NOT EXISTS forbidden_words (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  word TEXT NOT NULL,
  category TEXT DEFAULT 'medical_claim',
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, word)
);
CREATE TABLE IF NOT EXISTS inventory_lots (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  lot_no TEXT NOT NULL,
  production_date TEXT DEFAULT '',
  expire_date TEXT NOT NULL,
  qty INTEGER DEFAULT 0,
  locked_qty INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS price_adjustments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  target_type TEXT DEFAULT 'category',
  target_id TEXT DEFAULT '',
  adjust_type TEXT DEFAULT 'percent',
  adjust_value REAL DEFAULT 0,
  affected_count INTEGER DEFAULT 0,
  snapshot_json TEXT DEFAULT '[]',
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'applied',
  operator TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  rolled_back_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'goods',
  url TEXT NOT NULL,
  size_bytes INTEGER DEFAULT 0,
  mime_type TEXT DEFAULT 'image/png',
  uploaded_by TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS import_export_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target TEXT NOT NULL,
  filename TEXT DEFAULT '',
  total_rows INTEGER DEFAULT 0,
  success_rows INTEGER DEFAULT 0,
  fail_rows INTEGER DEFAULT 0,
  watermark TEXT DEFAULT '',
  operator TEXT DEFAULT '',
  status TEXT DEFAULT 'done',
  detail_json TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  level TEXT DEFAULT 'normal',
  display_mode TEXT DEFAULT 'bar',
  start_at TEXT DEFAULT '',
  end_at TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS rider_shifts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  rider_id TEXT NOT NULL,
  campus_id TEXT DEFAULT '',
  shift_date TEXT NOT NULL,
  shift_slot TEXT DEFAULT '08:00-20:00',
  online_status TEXT DEFAULT 'online',
  max_load INTEGER DEFAULT 10,
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS order_exceptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  exception_type TEXT NOT NULL,
  responsibility TEXT DEFAULT 'platform',
  resolution TEXT DEFAULT 'refund',
  compensation_amount REAL DEFAULT 0,
  note TEXT DEFAULT '',
  status TEXT DEFAULT 'open',
  operator TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours')),
  resolved_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS login_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT DEFAULT '',
  account_id TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  role TEXT DEFAULT '',
  ip TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  success INTEGER DEFAULT 1,
  message TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- 第 5 章：出院后患者管理数据模型预留（二期启用）
CREATE TABLE IF NOT EXISTS patient_profile (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  hospital_map_token TEXT DEFAULT '',
  disease_tags TEXT DEFAULT '[]',
  discharged_at TEXT DEFAULT '',
  followup_status TEXT DEFAULT 'none',
  home_address TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS followup_plan (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  planned_at TEXT NOT NULL,
  content_type TEXT DEFAULT 'rehab',
  assignee TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  source TEXT DEFAULT 'discharge',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS followup_record (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  executed_at TEXT DEFAULT '',
  executor TEXT DEFAULT '',
  result TEXT DEFAULT '',
  feedback TEXT DEFAULT '',
  is_abnormal INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS health_metric (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  metric_type TEXT NOT NULL,
  value_text TEXT DEFAULT '',
  collected_at TEXT DEFAULT '',
  source TEXT DEFAULT 'manual',
  is_abnormal INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS caregiver (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  caregiver_user_id TEXT NOT NULL,
  relation TEXT DEFAULT '',
  scope_json TEXT DEFAULT '[]',
  authorized_at TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- FR-CS-006：评价表结构预留（二期启用）
CREATE TABLE IF NOT EXISTS order_reviews (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  openid TEXT DEFAULT '',
  rating INTEGER DEFAULT 5,
  content TEXT DEFAULT '',
  images_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'published',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- FR-INV-006：正式入库单据（提交不可篡改，仅允许冲红）
CREATE TABLE IF NOT EXISTS inbound_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  supplier_id TEXT DEFAULT '',
  inbound_type TEXT DEFAULT 'purchase',
  items_json TEXT DEFAULT '[]',
  total_qty INTEGER DEFAULT 0,
  total_cost REAL DEFAULT 0,
  status TEXT DEFAULT 'confirmed',
  reversed_by TEXT DEFAULT '',
  reversed_at TEXT DEFAULT '',
  reverse_reason TEXT DEFAULT '',
  operator TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- FR-MSG-003：消息频次控制与退订状态
-- 医生服务：医生档案与专属推荐码
CREATE TABLE IF NOT EXISTS doctor_profiles (
  staff_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  referral_code TEXT NOT NULL UNIQUE,
  title TEXT DEFAULT '',
  department_name TEXT DEFAULT '',
  specialty TEXT DEFAULT '',
  qr_scene TEXT DEFAULT '',
  commission_rate REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
-- 医生服务：用户扫码归属审计记录（首次归属永久锁定）
CREATE TABLE IF NOT EXISTS doctor_referral_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  openid TEXT NOT NULL,
  patient_phone TEXT DEFAULT '',
  scanned_doctor_id TEXT NOT NULL,
  scanned_code TEXT NOT NULL,
  effective_doctor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','+8 hours'))
);
CREATE TABLE IF NOT EXISTS message_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  openid TEXT NOT NULL,
  scene TEXT DEFAULT 'all',
  unsubscribed INTEGER DEFAULT 0,
  weekly_limit INTEGER DEFAULT 2,
  updated_at TEXT DEFAULT (datetime('now','+8 hours')),
  UNIQUE(tenant_id, openid, scene)
);
`);

// 兼容已有库：租户自动打印字段自动补列
const tenantCols = db
  .prepare('PRAGMA table_info(tenants)')
  .all()
  .map(c => c.name);
if (!tenantCols.includes('auto_print')) db.exec('ALTER TABLE tenants ADD COLUMN auto_print INTEGER DEFAULT 0');
if (!tenantCols.includes('print_copies')) db.exec('ALTER TABLE tenants ADD COLUMN print_copies INTEGER DEFAULT 1');
if (!tenantCols.includes('express_fee')) db.exec('ALTER TABLE tenants ADD COLUMN express_fee REAL DEFAULT 8');
if (!tenantCols.includes('express_free_threshold')) db.exec('ALTER TABLE tenants ADD COLUMN express_free_threshold REAL DEFAULT 99');

// 兼容已有库：患者档案字段自动补列（不删数据）
const patientCols = db
  .prepare('PRAGMA table_info(patients)')
  .all()
  .map(c => c.name);
['patient_name', 'bed_no', 'department_id', 'bound_doctor_id', 'bound_doctor_code', 'bound_doctor_at'].forEach(col => {
  if (!patientCols.includes(col)) db.exec(`ALTER TABLE patients ADD COLUMN ${col} TEXT DEFAULT ''`);
});

// 兼容已有库：评审落地新增字段自动补列（幂等，不删历史数据）
function ensureColumns(table, cols) {
  const exists = new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map(c => c.name)
  );
  cols.forEach(([name, def]) => {
    if (!exists.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  });
}
ensureColumns('tenants', [
  ['points_rate', 'REAL DEFAULT 1'],
  ['rebate_unit_price', 'REAL DEFAULT 0.01'],
  ['audience_enabled', 'INTEGER DEFAULT 0'],
  // PRD FR-DLV-004：配送说明按「时段 / 交接 / 费用 / 退换」四条结构化配置
  ['delivery_notice_title', "TEXT DEFAULT ''"],
  ['delivery_notice_items', "TEXT DEFAULT '[]'"],
  ['delivery_notice_version', 'INTEGER DEFAULT 1']
]);
ensureColumns('campuses', [['min_order_amount', 'REAL DEFAULT 0']]);
ensureColumns('orders', [['doctor_id', "TEXT DEFAULT ''"], ['commission_rate_snapshot', 'REAL DEFAULT NULL']]);
ensureColumns('doctor_profiles', [['commission_rate', 'REAL DEFAULT 0']]);
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_orders_doctor_pay ON orders(doctor_id, tenant_id, pay_status);
  CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS idx_patients_bound_doctor ON patients(bound_doctor_id);
  CREATE INDEX IF NOT EXISTS idx_patients_tenant_phone ON patients(tenant_id, phone);
  CREATE INDEX IF NOT EXISTS idx_doc_ref_logs_scanned ON doctor_referral_logs(scanned_doctor_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_doc_ref_logs_effective ON doctor_referral_logs(effective_doctor_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_returns_order_status ON returns(order_id, status);
  CREATE INDEX IF NOT EXISTS idx_staff_tenant_role_status ON staff(tenant_id, role, status);
  CREATE INDEX IF NOT EXISTS idx_departments_tenant_campus ON departments(tenant_id, campus_id);
  CREATE INDEX IF NOT EXISTS idx_coupons_tenant_status ON coupons(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_user_coupons_tenant_openid_status ON user_coupons(tenant_id, openid, status);
  CREATE INDEX IF NOT EXISTS idx_order_reviews_tenant_order ON order_reviews(tenant_id, order_id);
  CREATE INDEX IF NOT EXISTS idx_login_logs_tenant_created ON login_logs(tenant_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_stock_logs_tenant_product_time ON stock_logs(tenant_id, product_id, time DESC);
`);
ensureColumns('departments', [
  ['code', "TEXT DEFAULT ''"],
  ['building', "TEXT DEFAULT ''"],
  ['floor', "TEXT DEFAULT ''"],
  ['aliases', "TEXT DEFAULT '[]'"],
  ['is_icu', 'INTEGER DEFAULT 0'],
  ['is_isolation', 'INTEGER DEFAULT 0'],
  ['need_nurse_collect', 'INTEGER DEFAULT 0'],
  ['delivery_window', "TEXT DEFAULT ''"],
  ['nurse_phone', "TEXT DEFAULT ''"],
  ['bed_count', 'INTEGER DEFAULT 0'],
  ['delivery_notice', "TEXT DEFAULT ''"],
  ['delivery_group', "TEXT DEFAULT ''"],
  ['status', "TEXT DEFAULT 'active'"],
  ['effective_from', "TEXT DEFAULT ''"],
  ['version', 'INTEGER DEFAULT 1']
]);
ensureColumns('products', [
  ['category_id', "TEXT DEFAULT ''"],
  ['goods_type', "TEXT DEFAULT 'goods'"],
  ['qualification_no', "TEXT DEFAULT ''"],
  ['audience_scope', "TEXT DEFAULT '[]'"],
  ['merchant_id', "TEXT DEFAULT ''"],
  ['locked_stock', 'INTEGER DEFAULT 0'],
  ['transit_stock', 'INTEGER DEFAULT 0'],
  ['safety_stock', 'INTEGER DEFAULT 0'],
  ['image_url', "TEXT DEFAULT ''"],
  ['delivery_modes', 'TEXT DEFAULT \'["bed","pickup"]\'']
]);
ensureColumns('orders', [
  ['dept_snapshot', "TEXT DEFAULT ''"],
  ['bed_no_std', "TEXT DEFAULT ''"],
  ['audience_type', "TEXT DEFAULT 'patient'"],
  ['merchant_id', "TEXT DEFAULT ''"],
  ['coupon_id', "TEXT DEFAULT ''"],
  ['coupon_discount', 'REAL DEFAULT 0'],
  ['order_type', "TEXT DEFAULT 'goods'"],
  ['service_status', "TEXT DEFAULT ''"],
  ['accepted_at', "TEXT DEFAULT ''"],
  ['delivered_at', "TEXT DEFAULT ''"],
  // 外部配送：来源与第三方任务回执
  ['rider_source', "TEXT DEFAULT 'self_operated'"],
  ['delivery_provider_id', "TEXT DEFAULT ''"],
  ['external_order_id', "TEXT DEFAULT ''"],
  ['external_rider_id', "TEXT DEFAULT ''"],
  ['external_rider_name', "TEXT DEFAULT ''"],
  ['dispatch_status', "TEXT DEFAULT ''"],
  ['dispatch_attempts', 'INTEGER DEFAULT 0'],
  ['dispatch_error', "TEXT DEFAULT ''"]
]);
ensureColumns('purchase_order_items', [
  ['sku', "TEXT DEFAULT ''"],
  ['spec', "TEXT DEFAULT ''"]
]);
ensureColumns('delivery_tracks', [
  ['source', "TEXT DEFAULT 'self_operated'"],
  ['provider_id', "TEXT DEFAULT ''"],
  ['external_track_id', "TEXT DEFAULT ''"]
]);
ensureColumns('returns', [
  ['approve_reason', "TEXT DEFAULT ''"],
  ['approve_by', "TEXT DEFAULT ''"],
  ['approved_at', "TEXT DEFAULT ''"]
]);
// 权限下发矩阵拆分为读 / 写两个开关，默认全关
ensureColumns('permission_grants', [['read_enabled', 'INTEGER DEFAULT 0']]);
// PRD v1.0 补齐字段：均为幂等补列，不影响历史数据
ensureColumns('patients', [
  ['identity_type', "TEXT DEFAULT 'patient'"],
  ['staff_no', "TEXT DEFAULT ''"],
  ['staff_dept_id', "TEXT DEFAULT ''"],
  ['verified_at', "TEXT DEFAULT ''"]
]);
ensureColumns('departments', [['disabled_at', "TEXT DEFAULT ''"]]);
ensureColumns('orders', [
  ['idempotency_key', "TEXT DEFAULT ''"],
  ['remark', "TEXT DEFAULT ''"],
  ['locked_at', "TEXT DEFAULT ''"],
  ['auto_closed_at', "TEXT DEFAULT ''"]
]);
ensureColumns('stock_logs', [
  ['ref_type', "TEXT DEFAULT ''"],
  ['ref_id', "TEXT DEFAULT ''"]
]);
ensureColumns('audit_logs', [
  ['before_value', "TEXT DEFAULT ''"],
  ['after_value', "TEXT DEFAULT ''"],
  ['actor_id', "TEXT DEFAULT ''"],
  ['actor_tenant_id', "TEXT DEFAULT ''"]
]);
ensureColumns('order_reviews', [
  ['patient_name', "TEXT DEFAULT ''"],
  ['department_id', "TEXT DEFAULT ''"],
  ['reply', "TEXT DEFAULT ''"],
  ['replied_by', "TEXT DEFAULT ''"],
  ['replied_at', "TEXT DEFAULT ''"]
]);
try {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idem ON orders(tenant_id,idempotency_key) WHERE idempotency_key<>''");
} catch (e) {
  console.error('idempotency index:', e.message);
}

// ---------- 时间口径统一为北京时间（UTC+8） ----------
// 历史数据：仅迁移明确由 DEFAULT CURRENT_TIMESTAMP（UTC）写入的字段
// 兼容旧库：补齐消息模板自定义标题与文案字段
for (const sql of [
  "ALTER TABLE message_templates ADD COLUMN title TEXT DEFAULT ''",
  "ALTER TABLE message_templates ADD COLUMN content_template TEXT DEFAULT ''",
  "ALTER TABLE tenants ADD COLUMN ui_custom_json TEXT DEFAULT ''"
]) {
  try { db.exec(sql); } catch {}
}

// PRD v1.3 兼容旧库：补齐商品成本/条码/资质效期/审核状态与订单发票预留字段
for (const sql of [
  "ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0",
  "ALTER TABLE products ADD COLUMN barcode TEXT DEFAULT ''",
  "ALTER TABLE products ADD COLUMN cert_expire_at TEXT DEFAULT ''",
  "ALTER TABLE products ADD COLUMN review_status TEXT DEFAULT 'approved'",
  "ALTER TABLE products ADD COLUMN submitted_by TEXT DEFAULT ''",
  "ALTER TABLE products ADD COLUMN reviewed_by TEXT DEFAULT ''",
  "ALTER TABLE products ADD COLUMN off_shelf_reason TEXT DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN invoice_json TEXT DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN home_address TEXT DEFAULT ''",
  "ALTER TABLE message_logs ADD COLUMN retry_count INTEGER DEFAULT 0",
  "ALTER TABLE message_logs ADD COLUMN error_reason TEXT DEFAULT ''"
]) {
  try { db.exec(sql); } catch {}
}

const BJ_TIME_COLUMNS = [
  'tenants.created_at',
  'staff.created_at',
  'products.created_at',
  'merchants.created_at',
  'patients.created_at',
  'suppliers.created_at',
  'message_templates.created_at',
  'message_logs.created_at',
  'coupons.created_at',
  'user_coupons.claimed_at',
  'page_schemas.created_at',
  'shop_pages.created_at',
  'plans.created_at',
  'tenant_subscriptions.created_at',
  'billing_records.created_at',
  'settlement_bills.created_at',
  'purchase_orders.created_at',
  'stock_checks.created_at',
  'service_bookings.created_at',
  'service_visits.created_at',
  'delivery_tracks.created_at',
  'delivery_dispatch_logs.created_at',
  'delivery_callback_events.created_at',
  'inventory.created_at',
  'inventory.updated_at',
  'recommendation_rules.created_at',
  'rebate_bills.created_at',
  'splash_screens.created_at'
];
// 业务日期字段不做时区换算
const BJ_SKIP_COLUMNS = new Set(['start_at', 'expire_at', 'valid_from', 'valid_to', 'signed_at', 'visit_date', 'service_date']);
function unifyBeijingTime() {
  const VERSION = 2;
  if (db.pragma('user_version', { simple: true }) < VERSION) {
    try {
      const utcNow = new Date().toISOString().slice(0, 16).replace('T', ' ');
      let migrated = 0;
      for (const pair of BJ_TIME_COLUMNS) {
        const [t, c] = pair.split('.');
        const exists = db
          .prepare(`PRAGMA table_info("${t}")`)
          .all()
          .some(x => x.name === c);
        if (!exists) continue;
        const max = db.prepare(`SELECT MAX("${c}") m FROM "${t}"`).get()?.m;
        if (!max || String(max) > utcNow) continue;
        migrated += db
          .prepare(`UPDATE "${t}" SET "${c}"=datetime("${c}",'+8 hours') WHERE "${c}" IS NOT NULL AND "${c}"<>''`)
          .run().changes;
      }
      db.pragma('user_version = ' + VERSION);
      if (migrated) console.log(`[time] 已将 ${migrated} 个历史时间字段统一为北京时间`);
    } catch (e) {
      console.error('[time] 历史时间迁移失败：', e.message);
    }
  }
  // 新写入兜底：存量表默认值仍是 UTC，凡落在此前 10 分钟 UTC 窗口内的时间自动 +8；
  // fmt() 写入的北京时间恒大于 UTC 当前时间，不会被误改
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map(r => r.name);
    for (const t of tables) {
      for (const col of db.prepare(`PRAGMA table_info("${t}")`).all()) {
        if (!/TEXT/i.test(col.type)) continue;
        if (!(/_at$/.test(col.name) || col.name === 'time')) continue;
        if (BJ_SKIP_COLUMNS.has(col.name)) continue;
        const trg = `trg_bj_${t}_${col.name}`;
        db.exec(`DROP TRIGGER IF EXISTS "${trg}"`);
        db.exec(`CREATE TRIGGER "${trg}" AFTER INSERT ON "${t}"
          WHEN NEW."${col.name}" IS NOT NULL AND NEW."${col.name}" <> ''
            AND NEW."${col.name}" >= datetime('now','-10 minutes')
            AND NEW."${col.name}" <= datetime('now')
          BEGIN
            UPDATE "${t}" SET "${col.name}"=datetime(NEW."${col.name}",'+8 hours') WHERE rowid=NEW.rowid;
          END`);
      }
    }
  } catch (e) {
    console.error('[time] 北京时间触发器安装失败：', e.message);
  }
}
unifyBeijingTime();

function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM tenants').get().c > 0) return;

  const PWD = hashPassword('123456');

  const tx = db.transaction(() => {
    // ---------- 平台账号 ----------
    db.prepare('INSERT INTO platform_accounts (id,name,phone,password,role) VALUES (?,?,?,?,?)').run(
      'pa_01',
      '张建国（信息中心总管）',
      '13800000001',
      PWD,
      'platform_admin'
    );

    // ---------- 租户 ----------
    const insTenant = db.prepare(`INSERT INTO tenants
      (id,name,code,appid,sub_mchid,contact_phone,service_hours,base_fee,free_threshold,ui_preset,banner_title,banner_sub,
       notice_enabled,notice_title,notice_items,delivery_notice_title,delivery_notice_items,delivery_notice_version)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    insTenant.run(
      't_01',
      '协和中心医院（综合三甲）',
      'XH-CENTER',
      'wx_yixian_demo',
      '1600008899',
      '010-69156114',
      '07:30 - 21:30',
      3.0,
      38.0,
      'medical_blue',
      '住院生活物资与临床护理用品院内直供',
      '下单后由院内专职配送员按病区床号配送至护士站或床旁',
      1,
      '病区物资配送服务说明',
      JSON.stringify([
        '配送时段：每日 07:30 - 21:30，下单后预计 30-45 分钟内送达对应病区。',
        '交接规范：隔离病房及重症监护病区统一交由病区护士站代收转交。',
        '配送费说明：单笔订单满免门槛即可免除院内配送费，未满按单笔标准收取。',
        '退换保障：未拆封且不影响二次使用的日常护理用品支持病区现场申请退货。'
      ]),
      '病区物资配送服务说明',
      JSON.stringify(
        [
          { key: 'time', label: '配送时段', content: '每日 07:30 - 21:30，下单后预计 30-45 分钟内送达对应病区。' },
          { key: 'handover', label: '交接规范', content: '隔离病房及重症监护病区统一交由病区护士站代收转交。' },
          { key: 'fee', label: '配送费用', content: '单笔订单满免邮门槛免配送费，未满按院区标准收取；到店自取不计配送费。' },
          { key: 'refund', label: '退换政策', content: '未拆封且不影响二次使用的日常护理用品支持病区现场申请退货。' }
        ],
        null,
        0
      ),
      1
    );
    insTenant.run(
      't_02',
      '省立肿瘤与康复医院',
      'SL-ONCOLOGY',
      'wx_zhujiang_demo',
      '1600009912',
      '021-64175590',
      '08:00 - 20:30',
      2.0,
      29.0,
      'chaoyuan_cloud',
      '静养康复护理耗材与营养膳食院内专送',
      '覆盖内科楼与康复中心各病区 · 规范核验床号送达',
      1,
      '康复院区配送须知',
      JSON.stringify([
        '每日 08:00 - 20:30 提供院内病区配送服务，夜间急需请联络病区值班台。',
        '收货时请核对订单小票与商品数量，如有破损可当场拒收或发起退货。'
      ]),
      '康复院区配送须知',
      JSON.stringify(
        [
          { key: 'time', label: '配送时段', content: '每日 08:00 - 20:30 提供院内病区配送服务，夜间急需请联络病区值班台。' },
          { key: 'handover', label: '交接规范', content: '隔离与免疫低下病区由护士站统一交接，禁止鲜花入院。' },
          { key: 'fee', label: '配送费用', content: '满免邮门槛免配送费；到店自取不计配送费。' },
          { key: 'refund', label: '退换政策', content: '收货时核对小票与数量，如有破损可当场拒收或发起退货。' }
        ],
        null,
        0
      ),
      1
    );

    // ---------- 院区与病区（带经纬度，用于定位匹配最近院区） ----------
    // 院区起送金额：按院区配置，未达不可下单（P1-3）
    const insCampus = db.prepare(
      'INSERT INTO campuses (id,tenant_id,name,sort,latitude,longitude,address,min_order_amount) VALUES (?,?,?,?,?,?,?,?)'
    );
    insCampus.run('c_01', 't_01', '东院区（主院区）', 1, 39.9128, 116.4107, '北京市东城区帅府园一号', 20.0);
    insCampus.run('c_02', 't_01', '西院区（妇儿与特需中心）', 2, 39.9087, 116.3854, '北京市西城区大木仓胡同', 20.0);
    insCampus.run('c_03', 't_02', '南院康复部', 1, 31.1956, 121.4398, '上海市徐汇区医学院路', 15.0);
    // 病区四级树：院区 → 楼栋 → 楼层 → 病区，独立字段 + 唯一编码 + 别名 + 有效期/版本 + 业务属性
    const insDept = db.prepare(`INSERT INTO departments
      (id,tenant_id,campus_id,name,code,building,floor,aliases,is_icu,is_isolation,need_nurse_collect,
       delivery_window,nurse_phone,bed_count,delivery_notice,delivery_group,status,effective_from,version,sort)
      VALUES (@id,@tenant_id,@campus_id,@name,@code,@building,@floor,@aliases,@is_icu,@is_isolation,
       @need_nurse_collect,@delivery_window,@nurse_phone,@bed_count,@delivery_notice,@delivery_group,
       @status,@effective_from,@version,@sort)`);
    const seedDept = (id, tid, cid, name, code, building, floor, extra = {}) =>
      insDept.run({
        id,
        tenant_id: tid,
        campus_id: cid,
        name,
        code,
        building,
        floor,
        aliases: JSON.stringify(extra.aliases || []),
        is_icu: extra.isIcu ? 1 : 0,
        is_isolation: extra.isolation ? 1 : 0,
        need_nurse_collect: extra.nurseCollect ? 1 : 0,
        delivery_window: extra.deliveryWindow || '07:30-21:30',
        nurse_phone: extra.nursePhone || '',
        bed_count: extra.bedCount || 0,
        delivery_notice: extra.notice || '',
        delivery_group: extra.group || '',
        status: 'active',
        effective_from: '2026-01-01',
        version: 1,
        sort: extra.sort || 1
      });
    seedDept('d_01', 't_01', 'c_01', '心血管内科一病区（3号楼5F）', 'XH-C01-03-05-01', '3号楼', '5F', {
      aliases: ['心内一病区', '心内科一区'],
      bedCount: 40,
      nursePhone: '010-69156114',
      group: 'G1',
      sort: 1
    });
    seedDept('d_02', 't_01', 'c_01', '骨科中心病区（3号楼8F）', 'XH-C01-03-08-01', '3号楼', '8F', {
      aliases: ['骨科病区', '骨科中心'],
      bedCount: 36,
      nursePhone: '010-69156115',
      group: 'G1',
      sort: 2
    });
    seedDept('d_03', 't_01', 'c_01', '普外科二病区（2号楼4F）', 'XH-C01-02-04-02', '2号楼', '4F', {
      aliases: ['普外二区'],
      bedCount: 30,
      nursePhone: '010-69156116',
      group: 'G1',
      sort: 3
    });
    seedDept('d_04', 't_01', 'c_02', '产科一体化病区（A栋3F）', 'XH-C02-0A-03-01', 'A栋', '3F', {
      aliases: ['产科病区', '产房病区'],
      bedCount: 28,
      nurseCollect: true,
      nursePhone: '010-69156117',
      notice: '产科病区物资统一由护士站代收，鲜花类商品禁止入院。',
      group: 'G2',
      sort: 1
    });
    seedDept('d_05', 't_01', 'c_02', '儿科综合病区（A栋5F）', 'XH-C02-0A-05-01', 'A栋', '5F', {
      aliases: ['儿科病区'],
      bedCount: 32,
      nurseCollect: true,
      nursePhone: '010-69156118',
      notice: '儿科病区禁止鲜花与带刺植物入院。',
      group: 'G2',
      sort: 2
    });
    seedDept('d_06', 't_02', 'c_03', '肿瘤内科二区（住院部6F）', 'SL-C03-IN-06-02', '住院部', '6F', {
      aliases: ['肿瘤内科二病区'],
      bedCount: 30,
      isolation: true,
      nurseCollect: true,
      nursePhone: '021-64175591',
      notice: '隔离与免疫低下病区，物资由护士站交接，禁止鲜花入院。',
      group: 'G1',
      sort: 1
    });
    seedDept('d_07', 't_02', 'c_03', '中西医结合康复病区（住院部2F）', 'SL-C03-IN-02-01', '住院部', '2F', {
      aliases: ['康复病区'],
      bedCount: 24,
      nursePhone: '021-64175592',
      group: 'G1',
      sort: 2
    });

    // ---------- 白名单员工 ----------
    const insStaff = db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)');
    const insScope = db.prepare('INSERT OR IGNORE INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)');
    const addStaff = (id, tid, name, phone, role, scopes) => {
      insStaff.run(id, tid, name, phone, PWD, role, 'active');
      scopes.forEach(([c, d]) => insScope.run(id, c, d));
    };
    addStaff('sw_01', 't_01', '陈明远（院方后勤主任）', '13910001001', 'hospital_admin', [
      ['c_01', 'd_01'],
      ['c_01', 'd_02'],
      ['c_01', 'd_03'],
      ['c_02', 'd_04'],
      ['c_02', 'd_05']
    ]);
    addStaff('sw_02', 't_01', '林晓敏（东院运营主管）', '13910001002', 'ops_admin', [
      ['c_01', 'd_01'],
      ['c_01', 'd_02']
    ]);
    addStaff('sw_03', 't_01', '周凯（东院配送员）', '13910002001', 'rider', [
      ['c_01', 'd_01'],
      ['c_01', 'd_02'],
      ['c_01', 'd_03']
    ]);
    addStaff('sw_04', 't_01', '赵文博（西院配送员）', '13910002002', 'rider', [
      ['c_02', 'd_04'],
      ['c_02', 'd_05']
    ]);
    addStaff('sw_05', 't_02', '王海峰（省立院管）', '13920001001', 'hospital_admin', [
      ['c_03', 'd_06'],
      ['c_03', 'd_07']
    ]);
    addStaff('sw_06', 't_02', '孙思雨（省立运营）', '13920001002', 'ops_admin', [
      ['c_03', 'd_06'],
      ['c_03', 'd_07']
    ]);
    addStaff('sw_07', 't_02', '刘强（省立配送员）', '13920002001', 'rider', [
      ['c_03', 'd_06'],
      ['c_03', 'd_07']
    ]);

    // ---------- 多商户 / 供应链 / 套餐 / 消息 / 优惠券 / 装修 ----------
    const insMerchant = db.prepare(`INSERT INTO merchants
      (id,tenant_id,name,type,level,contact_name,contact_phone,commission_rate,settlement_cycle,status)
      VALUES (?,?,?,?,?,?,?,?,?,'active')`);
    const insSupplier = db.prepare(`INSERT INTO suppliers
      (id,tenant_id,name,contact_name,contact_phone,qualification_no,status) VALUES (?,?,?,?,?,?,'active')`);
    const insTpl = db.prepare(`INSERT INTO message_templates (id,tenant_id,scene,template_id,enabled) VALUES (?,?,?,?,0)`);
    const insSchema = db.prepare(`INSERT INTO page_schemas (id,tenant_id,page_key,name,schema_json,status) VALUES (?,?,?,?,?,'draft')`);
    ['t_01', 't_02'].forEach(tid => {
      const s = tid.slice(-2);
      const name = tid === 't_01' ? '协和中心医院自营店' : '省立康复医院自营店';
      insMerchant.run('m_self_' + s, tid, name, 'self', 'gold', '后勤服务中心', '010-69156114', 0, 'monthly');
      insSupplier.run('sup_' + s, tid, '康泰医疗用品供应商', '刘经理', '13800138000', 'SUP-2026-001');
      [
        ['order_created', '下单成功通知'],
        ['order_accepted', '接单通知'],
        ['order_delivered', '送达通知'],
        ['refund_success', '退款到账通知']
      ].forEach(([scene, title]) => insTpl.run('mt_' + s + '_' + scene, tid, scene, title));
      insSchema.run(
        'ps_' + s + '_home',
        tid,
        'home',
        '首页默认布局',
        JSON.stringify([
          { type: 'wardbar', title: '病区栏', enabled: true },
          { type: 'search', title: '搜索', enabled: true },
          { type: 'scenes', title: '场景入口', enabled: true },
          { type: 'recommend', title: '病区推荐', enabled: true },
          { type: 'goods', title: '商品流', enabled: true }
        ])
      );
    });
    const insPlan = db.prepare(`INSERT INTO plans
      (id,name,price_monthly,max_departments,max_products,features,status) VALUES (?,?,?,?,?,?,'active')`);
    insPlan.run('plan_basic', '基础版', 299, 10, 200, JSON.stringify(['商品与库存', '订单履约', '退货售后']));
    insPlan.run('plan_pro', '专业版', 799, 50, 1000, JSON.stringify(['基础版全部', '多商户', '供应链', '优惠券', '科室业绩报表']));
    insPlan.run('plan_flagship', '旗舰版', 1999, 200, 5000, JSON.stringify(['专业版全部', '可视化装修', '服务包履约', '租户自助开通']));
    const insSub = db.prepare(`INSERT INTO tenant_subscriptions
      (id,tenant_id,plan_id,start_at,expire_at,status,auto_renew) VALUES (?,?,?,?,?,'active',1)`);
    insSub.run('sub_t01', 't_01', 'plan_pro', '2026-01-01', '2027-01-01');
    insSub.run('sub_t02', 't_02', 'plan_basic', '2026-03-01', '2027-03-01');
    const insCoupon = db.prepare(`INSERT INTO coupons
      (id,tenant_id,name,type,threshold,amount,total,claimed,used,valid_from,valid_to,scope,status)
      VALUES (?,?,?,?,?,?,?,0,0,?,?,'all','active')`);
    insCoupon.run('cp_t01_1', 't_01', '满 50 减 5', 'full_reduce', 50, 5, 100, '2026-01-01', '2027-12-31');
    insCoupon.run('cp_t02_1', 't_02', '满 30 减 3', 'full_reduce', 30, 3, 100, '2026-01-01', '2027-12-31');

    // ---------- 商品类目树：一级场景 + 二级品类，属性挂类目（评审文档 10.2 / 10.4） ----------
    const insCat = db.prepare(`INSERT INTO categories
      (id,tenant_id,parent_id,level,name,code,type,qualification_type,required_certs,delivery_attrs,
       refund_policy,infection_control,points_rate,sort,status)
      VALUES (@id,@tenant_id,@parent_id,@level,@name,@code,@type,@qualification_type,@required_certs,
       @delivery_attrs,@refund_policy,@infection_control,@points_rate,@sort,'active')`);
    const seedCat = (tid, id, name, code, type, extra = {}) =>
      insCat.run({
        id,
        tenant_id: tid,
        parent_id: extra.parentId || '',
        level: extra.level || 1,
        name,
        code,
        type,
        qualification_type: extra.qualificationType || '',
        required_certs: JSON.stringify(extra.certs || []),
        delivery_attrs: JSON.stringify(extra.deliveryAttrs || []),
        refund_policy: extra.refundPolicy || '未拆封可退',
        infection_control: JSON.stringify(extra.infectionControl || []),
        points_rate: extra.pointsRate === undefined ? 1 : extra.pointsRate,
        sort: extra.sort || 1
      });
    ['t_01', 't_02'].forEach(tid => {
      const p = tid === 't_01' ? 't01' : 't02';
      seedCat(tid, `cat_${p}_1`, '入院必备', `${p}-ADMIT`, 'goods', {
        qualificationType: '二类医疗器械备案',
        certs: ['营业执照', '医疗器械经营备案凭证'],
        deliveryAttrs: ['需当面交接'],
        refundPolicy: '未拆封可退',
        sort: 1
      });
      seedCat(tid, `cat_${p}_2`, '住院期间', `${p}-STAY`, 'goods', {
        qualificationType: '食品经营许可',
        certs: ['营业执照', '食品经营许可证'],
        sort: 2
      });
      seedCat(tid, `cat_${p}_3`, '术后康复', `${p}-REHAB`, 'goods', {
        qualificationType: '二类医疗器械注册证',
        certs: ['营业执照', '医疗器械注册证'],
        deliveryAttrs: ['需当面交接'],
        sort: 3
      });
      seedCat(tid, `cat_${p}_4`, '居家管理', `${p}-HOME`, 'service', {
        qualificationType: '服务资质备案',
        certs: ['服务资质证明', '知情同意书模板'],
        refundPolicy: '按服务进度比例退',
        sort: 4
      });
      seedCat(tid, `cat_${p}_5`, '科室导航', `${p}-DEPT`, 'navigation', {
        refundPolicy: '不适用',
        sort: 5
      });
      // 二级类目：院感限制必须按类目配置，ICU / 隔离 / 新生儿禁止鲜花
      seedCat(tid, `cat_${p}_21`, '水果鲜花', `${p}-STAY-FLOWER`, 'goods', {
        parentId: `cat_${p}_2`,
        level: 2,
        qualificationType: '食品经营许可',
        certs: ['营业执照', '食品经营许可证'],
        infectionControl: ['icu', 'isolation', 'neonatal'],
        refundPolicy: '不支持退换',
        sort: 1
      });
      seedCat(tid, `cat_${p}_11`, '护理耗材', `${p}-ADMIT-CARE`, 'goods', {
        parentId: `cat_${p}_1`,
        level: 2,
        qualificationType: '二类医疗器械备案',
        certs: ['营业执照', '医疗器械经营备案凭证'],
        deliveryAttrs: ['需当面交接'],
        sort: 2
      });
    });

    // ---------- 商品与上架 ----------
    const insProd = db.prepare(`INSERT INTO products
      (id,tenant_id,sku,name,category,spec,price,initial_stock,stock,sold_count,status,category_id,goods_type,qualification_no,merchant_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,'on_sale',?,?,?,?)`);
    const insList = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    const addProd = (id, tid, sku, name, cat, spec, price, init, stock, sold, listings) => {
      const prefix = tid === 't_01' ? 't01' : 't02';
      const catRow = db.prepare('SELECT id,type FROM categories WHERE tenant_id=? AND name=?').get(tid, cat);
      const categoryId = catRow ? catRow.id : `cat_${prefix}_1`;
      const goodsType = catRow && catRow.type === 'service' ? 'service' : 'goods';
      insProd.run(id, tid, sku, name, cat, spec, price, init, stock, sold, categoryId, goodsType, '', 'm_self_' + tid.slice(-2));
      listings.forEach(([c, d]) => insList.run(tid, id, c, d));
    };
    addProd('p_01', 't_01', 'SKU-XH-101', '成人加厚护理垫（60×90cm·10片装）', '临床护理', '10片/包 · 医用级无纺布', 24.0, 120, 46, 74, [
      ['c_01', 'd_01'],
      ['c_01', 'd_02'],
      ['c_02', 'd_04']
    ]);
    addProd('p_02', 't_01', 'SKU-XH-102', '住院洗漱入院生活套装（7件套）', '住院日用', '牙具/毛巾/防滑拖鞋/脸盆', 39.0, 80, 18, 62, [
      ['c_01', 'd_01'],
      ['c_01', 'd_02'],
      ['c_01', 'd_03']
    ]);
    addProd('p_03', 't_01', 'SKU-XH-103', '医用一次性防滑袜（2双装）', '术后康复', '均码 · 底部硅胶防滑点', 15.0, 150, 9, 141, [
      ['c_01', 'd_01'],
      ['c_01', 'd_02']
    ]);
    addProd('p_04', 't_01', 'SKU-XH-104', '产妇专用计量卫生巾（产褥期组合装）', '妇幼专护', 'L码 12片/袋', 32.0, 60, 34, 26, [
      ['c_02', 'd_04'],
      ['c_02', 'd_05']
    ]);
    addProd('p_05', 't_02', 'SKU-SL-201', '全营养均衡流质营养粉（400g罐装）', '临床营养', '400g/罐 · 易消化配方', 68.0, 90, 52, 38, [
      ['c_03', 'd_06'],
      ['c_03', 'd_07']
    ]);
    addProd('p_06', 't_02', 'SKU-SL-202', 'PICC置管防水保护套（成人上臂款）', '专科护理', '医用硅胶密封圈 · 可重复使用', 45.0, 50, 11, 39, [
      ['c_03', 'd_06']
    ]);
    // 服务包：无库存，走开通→预约→随访履约链路
    addProd(
      'p_07',
      't_01',
      'SKU-XH-301',
      '居家健康管理包（3个月·6次随访）',
      '居家管理',
      '含康复指导与护士随访 · 服务周期90天',
      299.0,
      0,
      0,
      0,
      [
        ['c_01', 'd_01'],
        ['c_01', 'd_02']
      ]
    );

    // ---------- 库存日志 ----------
    const insLog = db.prepare(
      'INSERT INTO stock_logs (id,tenant_id,product_id,sku,product_name,delta,after_stock,operator,note,time) VALUES (?,?,?,?,?,?,?,?,?,?)'
    );
    insLog.run(
      'sl_01',
      't_01',
      'p_01',
      'SKU-XH-101',
      '成人加厚护理垫（60×90cm·10片装）',
      30,
      46,
      '林晓敏（东院运营主管）',
      '周末病区常规备货入库',
      ago(0, 5)
    );
    insLog.run(
      'sl_02',
      't_01',
      'p_02',
      'SKU-XH-102',
      '住院洗漱入院生活套装（7件套）',
      20,
      18,
      '陈明远（院方后勤主任）',
      '新入院高峰补充库存',
      ago(1, 2)
    );
    insLog.run(
      'sl_03',
      't_02',
      'p_05',
      'SKU-SL-201',
      '全营养均衡流质营养粉（400g罐装）',
      25,
      52,
      '孙思雨（省立运营）',
      '营养科调拨入库',
      ago(0, 4)
    );

    // ---------- 订单（openid 归属演示微信登录用户） ----------
    const DEMO_OPENID = 'wx_demo_patient';
    const insOrder = db.prepare(`INSERT INTO orders
      (id,tenant_id,campus_id,department_id,bed_no,patient_name,contact_phone,delivery_mode,status,rider_id,pay_channel,transaction_id,received_account_hint,openid,pay_status,pay_time,goods_amount,delivery_fee,total_amount,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insItem = db.prepare('INSERT INTO order_items (order_id,product_id,name,qty,price) VALUES (?,?,?,?,?)');
    const addOrder = (id, tid, cid, did, bed, name, phone, mode, status, rider, channel, txn, hint, goods, fee, total, created, items) => {
      insOrder.run(
        id,
        tid,
        cid,
        did,
        bed,
        name,
        phone,
        mode,
        status,
        rider,
        channel,
        txn,
        hint,
        DEMO_OPENID,
        'paid',
        created,
        goods,
        fee,
        total,
        created
      );
      items.forEach(it => insItem.run(id, it[0], it[1], it[2], it[3]));
    };
    addOrder(
      'ORD20261205001',
      't_01',
      'c_01',
      'd_01',
      '12床',
      '李建军',
      '13811223344',
      'delivery',
      'pending_print',
      '',
      '微信支付（特约商户）',
      '42000021982026120538192041',
      '微信零钱',
      48.0,
      0.0,
      48.0,
      ago(0, 2),
      [['p_01', '成人加厚护理垫（60×90cm·10片装）', 2, 24.0]]
    );
    addOrder(
      'ORD20261205002',
      't_01',
      'c_01',
      'd_02',
      '08床',
      '王秀兰',
      '13699887766',
      'delivery',
      'prepared',
      '',
      '微信支付（特约商户）',
      '42000021982026120538192089',
      '招商银行储蓄卡(尾号8821)',
      15.0,
      3.0,
      18.0,
      ago(0, 3),
      [['p_03', '医用一次性防滑袜（2双装）', 1, 15.0]]
    );
    addOrder(
      'ORD20261205003',
      't_01',
      'c_01',
      'd_01',
      '03床',
      '张志明',
      '13755664433',
      'delivery',
      'assigned',
      'sw_03',
      '微信支付（特约商户）',
      '42000021982026120538192115',
      '微信零钱',
      63.0,
      0.0,
      63.0,
      ago(0, 4),
      [
        ['p_01', '成人加厚护理垫（60×90cm·10片装）', 1, 24.0],
        ['p_02', '住院洗漱入院生活套装（7件套）', 1, 39.0]
      ]
    );
    addOrder(
      'ORD20261204008',
      't_01',
      'c_01',
      'd_02',
      '21床',
      '刘淑芬',
      '13522334455',
      'delivery',
      'completed',
      'sw_03',
      '微信支付（特约商户）',
      '42000021982026120438190442',
      '微信零钱',
      39.0,
      0.0,
      39.0,
      ago(1, 1),
      [['p_02', '住院洗漱入院生活套装（7件套）', 1, 39.0]]
    );
    addOrder(
      'ORD20261125014',
      't_01',
      'c_01',
      'd_01',
      '15床',
      '周国强',
      '13988776655',
      'delivery',
      'completed',
      'sw_03',
      '微信支付（特约商户）',
      '42000021982026112538180119',
      '工商银行储蓄卡(尾号6218)',
      48.0,
      0.0,
      48.0,
      ago(10, 3),
      [['p_01', '成人加厚护理垫（60×90cm·10片装）', 2, 24.0]]
    );
    addOrder(
      'ORD20261205009',
      't_02',
      'c_03',
      'd_06',
      '05床',
      '吴桂英',
      '13844332211',
      'delivery',
      'delivering',
      'sw_07',
      '医院统一支付网关',
      'HIS202612050918273645',
      '住院预交金/原微信账户',
      68.0,
      0.0,
      68.0,
      ago(0, 1),
      [['p_05', '全营养均衡流质营养粉（400g罐装）', 1, 68.0]]
    );

    // ---------- 退货 ----------
    const insRet = db.prepare(`INSERT INTO returns
      (id,tenant_id,order_id,campus_id,department_id,bed_no,patient_name,contact_phone,product_id,product_name,qty,refund_amount,include_delivery_fee,reason,status,pay_channel,transaction_id,openid,out_refund_no,channel_refund_id,received_account,fail_reason,refunded_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    insRet.run(
      'RET2026120501',
      't_01',
      'ORD20261204008',
      'c_01',
      'd_02',
      '21床',
      '刘淑芬',
      '13522334455',
      'p_02',
      '住院洗漱入院生活套装（7件套）',
      1,
      39.0,
      0,
      '家属已自行携带全套洗漱用品，商品外包装完好未拆封',
      'pending',
      '微信支付（特约商户）',
      '42000021982026120438190442',
      DEMO_OPENID,
      '',
      '',
      '微信零钱',
      '',
      '',
      ago(0, 6)
    );
    insRet.run(
      'RET2026112602',
      't_01',
      'ORD20261125014',
      'c_01',
      'd_01',
      '15床',
      '周国强',
      '13988776655',
      'p_01',
      '成人加厚护理垫（60×90cm·10片装）',
      1,
      24.0,
      0,
      '提前办理出院手续，退回剩余未拆封 1 包护理垫',
      'refund_succeeded',
      '微信支付（特约商户）',
      '42000021982026112538180119',
      DEMO_OPENID,
      'RF202611260008',
      '50300908112026112699182736',
      '工商银行储蓄卡(尾号6218)',
      '',
      ago(9, 2),
      ago(9, 3)
    );
  });

  tx();
  // 历史订单归到对应租户的自营店铺，使结算账单有真实数据
  db.prepare("UPDATE orders SET merchant_id='m_self_' || substr(tenant_id,-2) WHERE merchant_id=''").run();
  backfillLedgers();
}

// PRD 补齐：三维库存 / 支付流水 / 推荐映射的初始账。
// 新库由种子数据生成；老库在 inventory 为空时按现有商品与订单回填，不改动历史数据。
function backfillLedgers() {
  if (db.prepare('SELECT COUNT(*) c FROM inventory').get().c === 0) {
    const invIns = db.prepare(`INSERT OR IGNORE INTO inventory
      (tenant_id,campus_id,merchant_id,warehouse_code,product_id,total_qty,locked_qty,sold_qty,safety_qty)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const p of db.prepare('SELECT * FROM products').all()) {
      let camps = db
        .prepare('SELECT DISTINCT campus_id FROM product_listings WHERE product_id=?')
        .all(p.id)
        .map(r => r.campus_id);
      if (!camps.length) {
        const c = db.prepare('SELECT id FROM campuses WHERE tenant_id=? ORDER BY sort LIMIT 1').get(p.tenant_id);
        if (c) camps = [c.id];
      }
      camps.forEach((cid, idx) => {
        // 同一 SKU 在不同院区各自独立建账；total 为累计入库量，可用 = total - locked - sold。
        // initial_stock 已是累计量；老库若为 0，则用当前可用 + 已售反推。
        const sold = idx === 0 ? Number(p.sold_count || 0) : 0;
        const total = Number(p.initial_stock || 0) || Number(p.stock || 0) + Number(p.sold_count || 0);
        invIns.run(p.tenant_id, cid, p.merchant_id || '', 'MAIN', p.id, total, 0, sold, Number(p.safety_stock || 0));
      });
    }
  }
  if (db.prepare('SELECT COUNT(*) c FROM payment_transactions').get().c === 0) {
    const payIns = db.prepare(`INSERT OR IGNORE INTO payment_transactions
      (id,tenant_id,order_id,channel,out_trade_no,transaction_id,amount,status,paid_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    for (const o of db.prepare("SELECT * FROM orders WHERE pay_status='paid'").all()) {
      const channel = String(o.pay_channel || '').includes('支付宝') ? 'alipay' : 'wechat';
      payIns.run(
        'PTX_' + o.id,
        o.tenant_id,
        o.id,
        channel,
        o.transaction_id || o.id,
        o.transaction_id || '',
        Number(o.total_amount || 0),
        'success',
        o.pay_time || o.created_at,
        o.created_at
      );
    }
  }
  if (db.prepare('SELECT COUNT(*) c FROM recommendation_rules').get().c === 0) {
    const insRule = db.prepare(`INSERT INTO recommendation_rules
      (id,tenant_id,department_id,rule_type,ref_id,ref_value,weight,sort,status)
      VALUES (?,?,?,?,?,?,?,?,'active')`);
    [
      ['rr_01', 't_01', 'd_04', 'specific_product', 'p_04', '', 100, 1],
      ['rr_02', 't_01', 'd_02', 'scene_pack', '', '术后康复', 90, 1],
      ['rr_03', 't_01', 'd_05', 'dept_tag', '', '住院日用', 80, 1],
      ['rr_04', 't_02', 'd_06', 'dept_tag', '', '临床营养', 90, 1]
    ].forEach(r => insRule.run(...r));
  }
}

seed();
backfillLedgers();


// 默认医疗合规禁用词库初始化（FR-GDS-008）
if (db.prepare('SELECT COUNT(*) c FROM forbidden_words').get().c === 0) {
  const insFw = db.prepare('INSERT OR IGNORE INTO forbidden_words (id,tenant_id,word,category,created_by) VALUES (?,?,?,?,?)');
  const words = ['治疗', '治愈', '疗效', '根治', '包治', '替代药物', '保证康复', '药到病除'];
  for (const tid of ['t_01', 't_02']) {
    words.forEach((w, i) => insFw.run(`fw_${tid}_${i + 1}`, tid, w, 'medical_claim', 'system'));
  }
}

module.exports = { db, hashPassword, verifyPassword, fmt, ago };
