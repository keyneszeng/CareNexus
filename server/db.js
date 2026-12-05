const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');

const db = new Database(path.join(__dirname, 'saas-mall.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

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

// ---------- 时间工具 ----------
function fmt(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function ago(days, hours = 0, minutes = 0) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(d.getHours() - hours);
  d.setMinutes(d.getMinutes() - minutes);
  return fmt(d);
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
  ui_preset TEXT DEFAULT 'medical_blue',
  banner_title TEXT DEFAULT '',
  banner_sub TEXT DEFAULT '',
  notice_enabled INTEGER DEFAULT 1,
  notice_title TEXT DEFAULT '',
  notice_items TEXT DEFAULT '[]',
  auto_print INTEGER DEFAULT 0,
  print_copies INTEGER DEFAULT 1,
  status INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS campuses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort INTEGER DEFAULT 0,
  latitude REAL DEFAULT 0,
  longitude REAL DEFAULT 0,
  address TEXT DEFAULT ''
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  campus_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS platform_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'platform_admin'
);
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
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
  time TEXT DEFAULT CURRENT_TIMESTAMP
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
  refunded_at TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sms_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(tenant_id,status);
CREATE INDEX IF NOT EXISTS idx_returns_tenant ON returns(tenant_id);
CREATE INDEX IF NOT EXISTS idx_listings_product ON product_listings(product_id);
CREATE INDEX IF NOT EXISTS idx_scopes_staff ON staff_scopes(staff_id);
`);

// 兼容已有库：租户自动打印字段自动补列
const tenantCols = db.prepare('PRAGMA table_info(tenants)').all().map(c => c.name);
if (!tenantCols.includes('auto_print')) db.exec('ALTER TABLE tenants ADD COLUMN auto_print INTEGER DEFAULT 0');
if (!tenantCols.includes('print_copies')) db.exec('ALTER TABLE tenants ADD COLUMN print_copies INTEGER DEFAULT 1');

// 兼容已有库：患者档案字段自动补列（不删数据）
const patientCols = db.prepare('PRAGMA table_info(patients)').all().map(c => c.name);
['patient_name', 'bed_no', 'department_id'].forEach(col => {
  if (!patientCols.includes(col)) db.exec(`ALTER TABLE patients ADD COLUMN ${col} TEXT DEFAULT ''`);
});

function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM tenants').get().c > 0) return;

  const PWD = hashPassword('123456');

  const tx = db.transaction(() => {
    // ---------- 平台账号 ----------
    db.prepare('INSERT INTO platform_accounts (id,name,phone,password,role) VALUES (?,?,?,?,?)')
      .run('pa_01', '张建国（信息中心总管）', '13800000001', PWD, 'platform_admin');

    // ---------- 租户 ----------
    const insTenant = db.prepare(`INSERT INTO tenants
      (id,name,code,appid,sub_mchid,contact_phone,service_hours,base_fee,free_threshold,ui_preset,banner_title,banner_sub,notice_enabled,notice_title,notice_items)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    insTenant.run('t_01', '协和中心医院（综合三甲）', 'XH-CENTER', 'wx_yixian_demo', '1600008899',
      '010-69156114', '07:30 - 21:30', 3.00, 38.00, 'medical_blue',
      '住院生活物资与临床护理用品院内直供',
      '下单后由院内专职配送员按病区床号配送至护士站或床旁', 1, '病区物资配送服务说明',
      JSON.stringify([
        '配送时段：每日 07:30 - 21:30，下单后预计 30-45 分钟内送达对应病区。',
        '交接规范：隔离病房及重症监护病区统一交由病区护士站代收转交。',
        '配送费说明：单笔订单满免门槛即可免除院内配送费，未满按单笔标准收取。',
        '退换保障：未拆封且不影响二次使用的日常护理用品支持病区现场申请退货。'
      ]));
    insTenant.run('t_02', '省立肿瘤与康复医院', 'SL-ONCOLOGY', 'wx_zhujiang_demo', '1600009912',
      '021-64175590', '08:00 - 20:30', 2.00, 29.00, 'chaoyuan_cloud',
      '静养康复护理耗材与营养膳食院内专送',
      '覆盖内科楼与康复中心各病区 · 规范核验床号送达', 1, '康复院区配送须知',
      JSON.stringify([
        '每日 08:00 - 20:30 提供院内病区配送服务，夜间急需请联络病区值班台。',
        '收货时请核对订单小票与商品数量，如有破损可当场拒收或发起退货。'
      ]));

    // ---------- 院区与病区（带经纬度，用于定位匹配最近院区） ----------
    const insCampus = db.prepare('INSERT INTO campuses (id,tenant_id,name,sort,latitude,longitude,address) VALUES (?,?,?,?,?,?,?)');
    const insDept = db.prepare('INSERT INTO departments (id,tenant_id,campus_id,name,sort) VALUES (?,?,?,?,?)');
    insCampus.run('c_01', 't_01', '东院区（主院区）', 1, 39.9128, 116.4107, '北京市东城区帅府园一号');
    insCampus.run('c_02', 't_01', '西院区（妇儿与特需中心）', 2, 39.9087, 116.3854, '北京市西城区大木仓胡同');
    insCampus.run('c_03', 't_02', '南院康复部', 1, 31.1956, 121.4398, '上海市徐汇区医学院路');
    insDept.run('d_01', 't_01', 'c_01', '心血管内科一病区（3号楼5F）', 1);
    insDept.run('d_02', 't_01', 'c_01', '骨科中心病区（3号楼8F）', 2);
    insDept.run('d_03', 't_01', 'c_01', '普外科二病区（2号楼4F）', 3);
    insDept.run('d_04', 't_01', 'c_02', '产科一体化病区（A栋3F）', 1);
    insDept.run('d_05', 't_01', 'c_02', '儿科综合病区（A栋5F）', 2);
    insDept.run('d_06', 't_02', 'c_03', '肿瘤内科二区（住院部6F）', 1);
    insDept.run('d_07', 't_02', 'c_03', '中西医结合康复病区（住院部2F）', 2);

    // ---------- 白名单员工 ----------
    const insStaff = db.prepare('INSERT INTO staff (id,tenant_id,name,phone,password,role,status) VALUES (?,?,?,?,?,?,?)');
    const insScope = db.prepare('INSERT OR IGNORE INTO staff_scopes (staff_id,campus_id,department_id) VALUES (?,?,?)');
    const addStaff = (id, tid, name, phone, role, scopes) => {
      insStaff.run(id, tid, name, phone, PWD, role, 'active');
      scopes.forEach(([c, d]) => insScope.run(id, c, d));
    };
    addStaff('sw_01', 't_01', '陈明远（院方后勤主任）', '13910001001', 'hospital_admin',
      [['c_01', 'd_01'], ['c_01', 'd_02'], ['c_01', 'd_03'], ['c_02', 'd_04'], ['c_02', 'd_05']]);
    addStaff('sw_02', 't_01', '林晓敏（东院运营主管）', '13910001002', 'ops_admin',
      [['c_01', 'd_01'], ['c_01', 'd_02']]);
    addStaff('sw_03', 't_01', '周凯（东院配送员）', '13910002001', 'rider',
      [['c_01', 'd_01'], ['c_01', 'd_02'], ['c_01', 'd_03']]);
    addStaff('sw_04', 't_01', '赵文博（西院配送员）', '13910002002', 'rider',
      [['c_02', 'd_04'], ['c_02', 'd_05']]);
    addStaff('sw_05', 't_02', '王海峰（省立院管）', '13920001001', 'hospital_admin',
      [['c_03', 'd_06'], ['c_03', 'd_07']]);
    addStaff('sw_06', 't_02', '孙思雨（省立运营）', '13920001002', 'ops_admin',
      [['c_03', 'd_06'], ['c_03', 'd_07']]);
    addStaff('sw_07', 't_02', '刘强（省立配送员）', '13920002001', 'rider',
      [['c_03', 'd_06'], ['c_03', 'd_07']]);

    // ---------- 商品与上架 ----------
    const insProd = db.prepare(`INSERT INTO products
      (id,tenant_id,sku,name,category,spec,price,initial_stock,stock,sold_count,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    const insList = db.prepare('INSERT OR IGNORE INTO product_listings (tenant_id,product_id,campus_id,department_id) VALUES (?,?,?,?)');
    const addProd = (id, tid, sku, name, cat, spec, price, init, stock, sold, listings) => {
      insProd.run(id, tid, sku, name, cat, spec, price, init, stock, sold, 'on_sale');
      listings.forEach(([c, d]) => insList.run(tid, id, c, d));
    };
    addProd('p_01', 't_01', 'SKU-XH-101', '成人加厚护理垫（60×90cm·10片装）', '临床护理', '10片/包 · 医用级无纺布', 24.00, 120, 46, 74,
      [['c_01', 'd_01'], ['c_01', 'd_02'], ['c_02', 'd_04']]);
    addProd('p_02', 't_01', 'SKU-XH-102', '住院洗漱入院生活套装（7件套）', '住院日用', '牙具/毛巾/防滑拖鞋/脸盆', 39.00, 80, 18, 62,
      [['c_01', 'd_01'], ['c_01', 'd_02'], ['c_01', 'd_03']]);
    addProd('p_03', 't_01', 'SKU-XH-103', '医用一次性防滑袜（2双装）', '术后康复', '均码 · 底部硅胶防滑点', 15.00, 150, 9, 141,
      [['c_01', 'd_01'], ['c_01', 'd_02']]);
    addProd('p_04', 't_01', 'SKU-XH-104', '产妇专用计量卫生巾（产褥期组合装）', '妇幼专护', 'L码 12片/袋', 32.00, 60, 34, 26,
      [['c_02', 'd_04'], ['c_02', 'd_05']]);
    addProd('p_05', 't_02', 'SKU-SL-201', '全营养均衡流质营养粉（400g罐装）', '临床营养', '400g/罐 · 易消化配方', 68.00, 90, 52, 38,
      [['c_03', 'd_06'], ['c_03', 'd_07']]);
    addProd('p_06', 't_02', 'SKU-SL-202', 'PICC置管防水保护套（成人上臂款）', '专科护理', '医用硅胶密封圈 · 可重复使用', 45.00, 50, 11, 39,
      [['c_03', 'd_06']]);

    // ---------- 库存日志 ----------
    const insLog = db.prepare('INSERT INTO stock_logs (id,tenant_id,product_id,sku,product_name,delta,after_stock,operator,note,time) VALUES (?,?,?,?,?,?,?,?,?,?)');
    insLog.run('sl_01', 't_01', 'p_01', 'SKU-XH-101', '成人加厚护理垫（60×90cm·10片装）', 30, 46, '林晓敏（东院运营主管）', '周末病区常规备货入库', ago(0, 5));
    insLog.run('sl_02', 't_01', 'p_02', 'SKU-XH-102', '住院洗漱入院生活套装（7件套）', 20, 18, '陈明远（院方后勤主任）', '新入院高峰补充库存', ago(1, 2));
    insLog.run('sl_03', 't_02', 'p_05', 'SKU-SL-201', '全营养均衡流质营养粉（400g罐装）', 25, 52, '孙思雨（省立运营）', '营养科调拨入库', ago(0, 4));

    // ---------- 订单（openid 归属演示微信登录用户） ----------
    const DEMO_OPENID = 'wx_demo_patient';
    const insOrder = db.prepare(`INSERT INTO orders
      (id,tenant_id,campus_id,department_id,bed_no,patient_name,contact_phone,delivery_mode,status,rider_id,pay_channel,transaction_id,received_account_hint,openid,pay_status,pay_time,goods_amount,delivery_fee,total_amount,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insItem = db.prepare('INSERT INTO order_items (order_id,product_id,name,qty,price) VALUES (?,?,?,?,?)');
    const addOrder = (id, tid, cid, did, bed, name, phone, mode, status, rider, channel, txn, hint, goods, fee, total, created, items) => {
      insOrder.run(id, tid, cid, did, bed, name, phone, mode, status, rider, channel, txn, hint, DEMO_OPENID, 'paid', created, goods, fee, total, created);
      items.forEach(it => insItem.run(id, it[0], it[1], it[2], it[3]));
    };
    addOrder('ORD20261205001', 't_01', 'c_01', 'd_01', '12床', '李建军', '13811223344', 'delivery', 'pending_print', '',
      '微信支付（特约商户）', '42000021982026120538192041', '微信零钱', 48.00, 0.00, 48.00, ago(0, 2),
      [['p_01', '成人加厚护理垫（60×90cm·10片装）', 2, 24.00]]);
    addOrder('ORD20261205002', 't_01', 'c_01', 'd_02', '08床', '王秀兰', '13699887766', 'delivery', 'prepared', '',
      '微信支付（特约商户）', '42000021982026120538192089', '招商银行储蓄卡(尾号8821)', 15.00, 3.00, 18.00, ago(0, 3),
      [['p_03', '医用一次性防滑袜（2双装）', 1, 15.00]]);
    addOrder('ORD20261205003', 't_01', 'c_01', 'd_01', '03床', '张志明', '13755664433', 'delivery', 'assigned', 'sw_03',
      '微信支付（特约商户）', '42000021982026120538192115', '微信零钱', 63.00, 0.00, 63.00, ago(0, 4),
      [['p_01', '成人加厚护理垫（60×90cm·10片装）', 1, 24.00], ['p_02', '住院洗漱入院生活套装（7件套）', 1, 39.00]]);
    addOrder('ORD20261204008', 't_01', 'c_01', 'd_02', '21床', '刘淑芬', '13522334455', 'delivery', 'completed', 'sw_03',
      '微信支付（特约商户）', '42000021982026120438190442', '微信零钱', 39.00, 0.00, 39.00, ago(1, 1),
      [['p_02', '住院洗漱入院生活套装（7件套）', 1, 39.00]]);
    addOrder('ORD20261125014', 't_01', 'c_01', 'd_01', '15床', '周国强', '13988776655', 'delivery', 'completed', 'sw_03',
      '微信支付（特约商户）', '42000021982026112538180119', '工商银行储蓄卡(尾号6218)', 48.00, 0.00, 48.00, ago(10, 3),
      [['p_01', '成人加厚护理垫（60×90cm·10片装）', 2, 24.00]]);
    addOrder('ORD20261205009', 't_02', 'c_03', 'd_06', '05床', '吴桂英', '13844332211', 'delivery', 'delivering', 'sw_07',
      '医院统一支付网关', 'HIS202612050918273645', '住院预交金/原微信账户', 68.00, 0.00, 68.00, ago(0, 1),
      [['p_05', '全营养均衡流质营养粉（400g罐装）', 1, 68.00]]);

    // ---------- 退货 ----------
    const insRet = db.prepare(`INSERT INTO returns
      (id,tenant_id,order_id,campus_id,department_id,bed_no,patient_name,contact_phone,product_id,product_name,qty,refund_amount,include_delivery_fee,reason,status,pay_channel,transaction_id,openid,out_refund_no,channel_refund_id,received_account,fail_reason,refunded_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    insRet.run('RET2026120501', 't_01', 'ORD20261204008', 'c_01', 'd_02', '21床', '刘淑芬', '13522334455',
      'p_02', '住院洗漱入院生活套装（7件套）', 1, 39.00, 0,
      '家属已自行携带全套洗漱用品，商品外包装完好未拆封', 'pending',
      '微信支付（特约商户）', '42000021982026120438190442', DEMO_OPENID, '', '', '微信零钱', '', '', ago(0, 6));
    insRet.run('RET2026112602', 't_01', 'ORD20261125014', 'c_01', 'd_01', '15床', '周国强', '13988776655',
      'p_01', '成人加厚护理垫（60×90cm·10片装）', 1, 24.00, 0,
      '提前办理出院手续，退回剩余未拆封 1 包护理垫', 'refund_succeeded',
      '微信支付（特约商户）', '42000021982026112538180119', DEMO_OPENID, 'RF202611260008', '50300908112026112699182736',
      '工商银行储蓄卡(尾号6218)', '', ago(9, 2), ago(9, 3));
  });

  tx();
}

seed();

module.exports = { db, hashPassword, verifyPassword, fmt, ago };
