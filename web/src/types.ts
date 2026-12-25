export type Role = 'platform_admin' | 'hospital_admin' | 'ops_admin' | 'rider' | 'doctor' | 'user';

export interface Scope {
  campusId: string;
  departmentId: string;
  campusName?: string;
  departmentName?: string;
}

export interface User {
  id: string;
  name: string;
  phone: string;
  role: Role;
  tenantId: string;
  scopes: Scope[];
  referralCode?: string;
  doctorTitle?: string;
  doctorDepartment?: string;
  commissionRate?: number;
}

export interface Perms {
  dashboard: boolean;
  deptPerf: boolean;
  products: boolean;
  categories: boolean;
  orders: boolean;
  returns: boolean;
  audit: boolean;
  whitelist: boolean;
  merchants: boolean;
  supply: boolean;
  messages: boolean;
  coupons: boolean;
  serviceOrders: boolean;
  audience: boolean;
  campusManage: boolean;
  grantManage: boolean;
  config: boolean;
  tenants: boolean;
  deliveries: boolean;
  compliance: boolean;
  importExport: boolean;
  pricing: boolean;
  media: boolean;
  announcements: boolean;
  riderManage: boolean;
  doctorService: boolean;
}

// 病区四级树：院区 → 楼栋 → 楼层 → 病区；独立字段 + 业务属性 + 版本
export interface Department {
  id: string;
  name: string;
  code: string;
  building: string;
  floor: string;
  aliases: string[];
  isIcu: boolean;
  isIsolation: boolean;
  needNurseCollect: boolean;
  deliveryWindow: string;
  nursePhone: string;
  bedCount: number;
  deliveryNotice: string;
  deliveryGroup: string;
  version: number;
  effectiveFrom: string;
}
export interface Campus {
  id: string;
  name: string;
  minOrderAmount: number;
  departments: Department[];
}
export interface GrantTarget {
  id: string;
  name: string;
  phone: string;
  role: string;
  tenantId: string;
  tenantName: string | null;
  status: string;
}
export interface GrantMatrix {
  view: 'platform' | 'hospital' | 'ops';
  scope: string;
  target: string;
  targets: GrantTarget[];
  targetId: string;
  targetName: string;
  modules: {
    key: string;
    label: string;
    readEnabled: boolean;
    writeEnabled: boolean;
    inherited: boolean;
    grantableRead?: boolean;
    grantableWrite?: boolean;
  }[];
  canManage: boolean;
}
export interface CampusManageItem {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  minOrderAmount: number;
  departmentCount: number;
  orderCount: number;
  deletable: boolean;
}

export interface CustomUiTemplate {
  name: string;
  primary: string;
  secondary: string;
  matchedPreset: string;
  previewUrl?: string;
  updatedAt?: string;
}

export interface TenantConfig {
  id: string;
  name: string;
  code: string;
  appid: string;
  subMchid: string;
  contactPhone: string;
  serviceHours: string;
  baseFee: number;
  freeThreshold: number;
  expressFee?: number;
  expressFreeThreshold?: number;
  pointsRate: number;
  rebateUnitPrice: number;
  audienceEnabled: boolean;
  paymentAdapters: Record<string, { label: string; enabled: boolean; gateway: string }>;
  uiPreset: string;
  customUi?: CustomUiTemplate | null;
  bannerTitle: string;
  bannerSub: string;
  notice: { enabled: boolean; title: string; items: string[] };
  deliveryNotice?: { title: string; items: { key: string; label: string; content: string }[]; version: number };
  autoPrint: boolean;
  printCopies: number;
  campuses: Campus[];
}

export interface TenantSummary {
  id: string;
  name: string;
  code: string;
  appid: string;
  subMchid: string;
  contactPhone: string;
  serviceHours: string;
  baseFee: number;
  freeThreshold: number;
  expressFee?: number;
  expressFreeThreshold?: number;
  staffCount: number;
  productCount: number;
  orderCount: number;
}

export interface CampusSummary {
  id: string;
  name: string;
  address: string;
  minOrderAmount: number;
  departmentCount: number;
  productCount: number;
  orderCount: number;
  pendingOrders: number;
  todayOrders: number;
  todayRevenue: number;
  grossRevenue: number;
  refundedTotal: number;
  netRevenue: number;
}

export interface Product {
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  category: string;
  spec: string;
  price: number;
  initialStock: number;
  stock: number;
  soldCount: number;
  status: 'on_sale' | 'off_shelf';
  categoryId: string;
  goodsType: 'goods' | 'service' | 'virtual';
  qualificationNo: string;
  imageUrl: string;
  deliveryModes: string[];
  listings: Scope[];
  createdAt: string;
}

// 配送标签：bed 配送到病床 / express 快递到家 / pickup 到店自取；delivery 为历史别名
export const DELIVERY_MODE_OPTIONS = [
  { value: 'bed', label: '配送到病床', hint: '由院内配送员送至病区床号' },
  { value: 'express', label: '快递到家', hint: '交由外部快递寄送到家' },
  { value: 'pickup', label: '到店自取', hint: '患者或家属到院自提' }
];

export function deliveryModeText(v?: string): string {
  const map: Record<string, string> = {
    bed: '配送到病床',
    delivery: '配送到病床',
    express: '快递到家',
    pickup: '到店自取'
  };
  return map[v || ''] || '配送到病床';
}

export interface OrderItem {
  productId: string;
  name: string;
  qty: number;
  price: number;
}

export interface Order {
  id: string;
  tenantId: string;
  campusId: string;
  departmentId: string;
  bedNo: string;
  patientName: string;
  contactPhone: string;
  deliveryMode: 'bed' | 'express' | 'pickup' | 'delivery';
  status: string;
  riderId: string;
  riderName: string;
  payChannel: string;
  transactionId: string;
  receivedAccountHint: string;
  goodsAmount: number;
  deliveryFee: number;
  totalAmount: number;
  createdAt: string;
  items: OrderItem[];
  location: string;
  payStatus?: string;
  invoice?: OrderInvoice | null;
  review?: OrderReview | null;
}

export interface OrderInvoice {
  id: string;
  tenantId: string;
  campusId?: string;
  departmentId?: string;
  orderId: string;
  patientName: string;
  contactPhone: string;
  bedNo?: string;
  location?: string;
  orderStatus?: string;
  invoiceType: 'personal' | 'enterprise';
  title: string;
  taxNo: string;
  email: string;
  remark: string;
  amount: number;
  status: 'pending' | 'issued' | 'rejected';
  invoiceNo: string;
  invoiceUrl: string;
  handleNote: string;
  handledBy: string;
  handledAt: string;
  createdAt: string;
}

export interface OrderReview {
  id: string;
  tenantId: string;
  orderId: string;
  productId: string;
  patientName: string;
  contactPhone?: string;
  bedNo?: string;
  location?: string;
  totalAmount?: number;
  rating: number;
  content: string;
  status: 'published' | 'hidden';
  reply: string;
  repliedBy: string;
  repliedAt: string;
  createdAt: string;
}

export interface ReturnOrder {
  id: string;
  tenantId: string;
  orderId: string;
  campusId: string;
  departmentId: string;
  bedNo: string;
  patientName: string;
  contactPhone: string;
  productId: string;
  productName: string;
  qty: number;
  refundAmount: number;
  includeDeliveryFee: boolean;
  reason: string;
  status: string;
  payChannel: string;
  transactionId: string;
  outRefundNo: string;
  channelRefundId: string;
  receivedAccount: string;
  failReason: string;
  approveReason: string;
  approveBy: string;
  approvedAt: string;
  refundedAt: string;
  createdAt: string;
  location: string;
}

export interface Staff {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  role: Role;
  status: string;
  scopes: Scope[];
  referralCode?: string;
  doctorTitle?: string;
  doctorDepartment?: string;
  commissionRate?: number;
}

export interface Rider {
  id: string;
  name: string;
  phone: string;
  departmentIds: string[];
}

export interface Dashboard {
  netRevenue: number;
  grossRevenue: number;
  refundedTotal: number;
  orders: number;
  pendingOrders: number;
  products: number;
  lowStock: number;
  pendingReturns: number;
  todayRevenue: number;
  todayOrders: number;
  scope: string;
}

export interface RevenueDetail {
  today: number;
  month: number;
  year: number;
  list: Order[];
}

export interface OrderDist {
  location: string;
  total: number;
  completed: number;
  active: number;
  amount: number;
}

export interface LedgerProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  initialStock: number;
  soldCount: number;
  stock: number;
  price: number;
  addedTotal: number;
}

export interface StockLog {
  id: string;
  tenantId: string;
  productId: string;
  sku: string;
  productName: string;
  delta: number;
  afterStock: number;
  operator: string;
  note: string;
  time: string;
}

export interface PrintData {
  brand: string;
  orderNo: string;
  bedNo: string;
  patientName: string;
  contactPhone: string;
  location: string;
  deliveryMode: string;
  goodsAmount: number;
  deliveryFee: number;
  totalAmount: number;
  createdAt: string;
  printTime: string;
  items: { name: string; qty: number; price: number }[];
}

// ===== 评审新增类型 =====
export interface Category {
  id: string;
  tenantId: string;
  parentId: string;
  level: number;
  name: string;
  code: string;
  type: 'goods' | 'service' | 'virtual' | 'navigation';
  qualificationType: string;
  requiredCerts: string[];
  deliveryAttrs: string[];
  refundPolicy: string;
  infectionControl: string[];
  pointsRate: number;
  audienceScope: string[];
  sort: number;
  status: string;
}

export interface DeptPerf {
  deptId: string;
  deptName: string;
  campusId: string;
  campusName?: string;
  tenantName?: string;
  orderCnt: number;
  gmv: number;
  refundAmt: number;
  netGmv: number;
  points: number;
  mom: number | null;
  rebateAmount: number;
  sealed: boolean;
}

export interface AuditLog {
  id: number;
  tenantId: string;
  actorId?: string;
  actorTenantId?: string;
  tenantName?: string;
  actor: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  beforeValue: string;
  afterValue: string;
  createdAt: string;
}
// ===== PRD v1.0 补齐：库存台账 / 对账 / 推荐 / 返还 =====
export interface InventoryRow {
  id: number;
  tenantId: string;
  campusId: string;
  merchantId: string;
  warehouseCode: string;
  productId: string;
  productName: string;
  sku: string;
  campusName: string;
  merchantName: string;
  totalQty: number;
  lockedQty: number;
  soldQty: number;
  safetyQty: number;
  available: number;
  lowStock: boolean;
  updatedAt: string;
}
export interface InventoryAlert {
  productId: string;
  campusId: string;
  productName: string;
  sku: string;
  campusName: string;
  available: number;
  safety: number;
}
export interface PaymentTransaction {
  id: string;
  tenantId: string;
  orderId: string;
  channel: string;
  outTradeNo: string;
  transactionId: string;
  amount: number;
  status: string;
  paidAt: string;
  reconcileStatus: string;
  reconcileNote: string;
  createdAt: string;
}
export interface ReconcileResult {
  date: string;
  orderCount: number;
  txCount: number;
  matched: number;
  exceptionCount: number;
  exceptions: { type: string; orderId: string; txId?: string; amount?: number; orderAmount?: number; txAmount?: number }[];
}
export interface RecommendationRule {
  id: string;
  tenantId: string;
  departmentId: string;
  departmentName: string;
  ruleType: 'specific_product' | 'dept_tag' | 'scene_pack';
  refId: string;
  refValue: string;
  weight: number;
  sort: number;
  status: string;
  createdAt: string;
}
export interface RebateBill {
  id: string;
  tenantId: string;
  month: string;
  departmentId: string;
  departmentName: string;
  points: number;
  amount: number;
  status: string;
  financeReviewer: string;
  reviewedAt: string;
  paymentStatus: string;
  paidAt: string;
  usageNote: string;
  createdAt: string;
}

// ===== 多商户与结算 =====
export interface Merchant {
  id: string;
  tenantId: string;
  name: string;
  type: 'self' | 'partner';
  level: string;
  contactName: string;
  contactPhone: string;
  commissionRate: number;
  settlementCycle: string;
  status: string;
  productCount: number;
  orderCount: number;
}
export interface SettlementBill {
  id: string;
  tenantId: string;
  merchantId: string;
  period: string;
  orderCnt: number;
  gmv: number;
  refundAmt: number;
  commission: number;
  settlementAmount: number;
  status: string;
  confirmedAt: string;
  paidAt: string;
}
// ===== 供应链 =====
export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  contactName: string;
  contactPhone: string;
  qualificationNo: string;
  status: string;
}
export interface PurchaseOrder {
  id: string;
  tenantId: string;
  supplierId: string;
  supplierName: string;
  campusId: string;
  status: string;
  totalAmount: number;
  operator: string;
  note: string;
  createdAt: string;
  items: {
    id: number;
    productId: string;
    productName: string;
    sku?: string;
    spec?: string;
    qty: number;
    unitCost: number;
    amount: number;
  }[];
}
export interface StockCheck {
  id: string;
  tenantId: string;
  productId: string;
  productName: string;
  bookStock: number;
  actualStock: number;
  difference: number;
  note: string;
  operator: string;
  createdAt: string;
}
// ===== 订阅消息 / 装修 / 优惠券 =====
export interface MessageTemplate {
  id: string;
  scene: string;
  title?: string;
  templateId: string;
  contentTemplate?: string;
  enabled: boolean;
}
export interface MessageLog {
  id: number;
  scene: string;
  openid: string;
  orderId: string;
  title: string;
  content: string;
  status: string;
  createdAt: string;
}
export interface StorefrontCategory {
  label: string;
  icon: string;
  iconUrl?: string;
  scene: string;
  hl?: boolean;
}
export interface StorefrontComponent {
  type: string;
  title: string;
  enabled: boolean;
}
export interface StorefrontConfig {
  id?: number;
  tenantId?: string;
  campusId: string;
  storeName: string;
  logoUrl: string;
  bannerTitle: string;
  bannerSub: string;
  bannerImage: string;
  noticeTitle: string;
  noticeContent: string;
  themePrimary: string;
  themeSecondary: string;
  categories: StorefrontCategory[];
  components: StorefrontComponent[];
  componentSource?: string;
  updatedAt?: string;
  updatedBy?: string;
}
export interface Coupon {
  id: string;
  name: string;
  type: string;
  threshold: number;
  amount: number;
  total: number;
  claimed: number;
  used: number;
  validFrom: string;
  validTo: string;
  status: string;
}
// ===== 服务履约 =====
export interface ServiceOrder extends Order {
  serviceStatus: string;
  bookings: ServiceBooking[];
  visitCount: number;
  agreementSigned: boolean;
}
export interface ServiceBooking {
  id: string;
  orderId: string;
  serviceDate: string;
  serviceTime: string;
  staffName: string;
  address: string;
  status: string;
  note: string;
}
export interface ServiceVisit {
  id: number;
  orderId: string;
  visitDate: string;
  content: string;
  staffName: string;
  nextPlan: string;
}

// ===== PRD v1.3 补齐模块类型 =====
export interface ForbiddenWord {
  id: string;
  tenantId: string;
  word: string;
  category: string;
  createdBy: string;
  createdAt: string;
}
export interface ComplianceReviewItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  spec: string;
  price: number;
  costPrice: number;
  status: string;
  reviewStatus: string;
  submittedBy: string;
  reviewedBy: string;
  qualificationNo: string;
  certExpireAt: string;
  certDaysLeft: number | null;
  certAlert: boolean;
  offShelfReason: string;
}
export interface InventoryLot {
  id: string;
  campusId: string;
  campusName: string;
  productId: string;
  productName: string;
  sku: string;
  lotNo: string;
  productionDate: string;
  expireDate: string;
  qty: number;
  lockedQty: number;
  status: string;
  daysLeft: number;
  expired: boolean;
  nearExpiry: boolean;
}
export interface ImportExportLog {
  id: string;
  actionType: 'import' | 'export';
  target: string;
  filename: string;
  totalRows: number;
  successRows: number;
  failRows: number;
  watermark: string;
  operator: string;
  status: string;
  createdAt: string;
}
export interface PricePreviewItem {
  productId: string;
  sku: string;
  name: string;
  category: string;
  oldPrice: number;
  newPrice: number;
  delta: number;
  costPrice: number;
  marginPct: number | null;
  marginWarning: boolean;
}
export interface PriceAdjustment {
  id: string;
  targetType: string;
  targetId: string;
  adjustType: string;
  adjustValue: number;
  affectedCount: number;
  reason: string;
  status: string;
  operator: string;
  createdAt: string;
  rolledBackAt: string;
  snapshot: { productId: string; sku: string; name: string; oldPrice: number; newPrice: number }[];
}
export interface MediaAsset {
  id: string;
  name: string;
  category: string;
  url: string;
  sizeBytes: number;
  mimeType: string;
  uploadedBy: string;
  createdAt: string;
}
export interface AnnouncementItem {
  id: string;
  campusId: string;
  campusName: string;
  title: string;
  content: string;
  level: 'normal' | 'important' | 'urgent';
  displayMode: 'bar' | 'popup';
  startAt: string;
  endAt: string;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt: string;
}
export interface RiderManageItem {
  id: string;
  name: string;
  phone: string;
  status: string;
  scopes: { campusId: string; campusName: string; departmentId: string; deptName: string }[];
  shiftDate: string;
  shiftSlot: string;
  onlineStatus: 'online' | 'busy' | 'offline';
  maxLoad: number;
  activeLoad: number;
  deliveredCount: number;
  avgDeliveryMin: number;
  onTimeRate: number;
  exceptionCount: number;
}
export interface OrderExceptionItem {
  id: string;
  orderId: string;
  patientName: string;
  bedNo: string;
  exceptionType: string;
  responsibility: string;
  resolution: string;
  compensationAmount: number;
  note: string;
  status: string;
  operator: string;
  createdAt: string;
  resolvedAt: string;
}
export interface LoginLogItem {
  id: number;
  tenantId: string;
  accountId: string;
  phone: string;
  role: string;
  ip: string;
  userAgent: string;
  success: boolean;
  message: string;
  createdAt: string;
}

export interface OrderNotificationItem {
  id: number;
  tenantId: string;
  campusId: string;
  departmentId: string;
  riderId: string;
  orderId: string;
  eventType: string;
  fromStatus: string;
  toStatus: string;
  title: string;
  message: string;
  patientName: string;
  bedNo: string;
  totalAmount: number;
  actorName: string;
  createdAt: string;
}

export interface DoctorSummary {
  id: string;
  tenantId: string;
  tenantName: string;
  name: string;
  phone: string;
  role: string;
  status: string;
  referralCode: string;
  qrScene: string;
  miniProgramPath: string;
  title: string;
  departmentName: string;
  specialty: string;
  commissionRate: number;
  totalPatients: number;
  paidPatients: number;
  paidOrderCount: number;
  grossPaidGmv?: number;
  refundedAmount?: number;
  paidGmv: number;
  monthPaidOrderCount?: number;
  monthRefundedAmount?: number;
  monthPaidGmv?: number;
  todayPaidOrderCount?: number;
  todayRefundedAmount?: number;
  todayPaidGmv: number;
  pendingOrderCount: number;
  totalIncome?: number;
  monthIncome?: number;
  dayIncome?: number;
  createdAt?: string;
}

export interface DoctorPatient {
  openid: string;
  patientName: string;
  nickname: string;
  phone: string;
  campusName: string;
  departmentName: string;
  bedNo: string;
  boundDoctorCode: string;
  boundDoctorAt: string;
  lastLoginAt: string;
  totalOrderCount: number;
  paidOrderCount: number;
  paidTotal: number;
  refundedAmount?: number;
  lastOrderAt: string;
}

export interface DoctorOrder {
  id: string;
  openid: string;
  patientName: string;
  contactPhone: string;
  campusName: string;
  departmentName: string;
  bedNo: string;
  homeAddress: string;
  deliveryMode: string;
  status: string;
  payStatus: string;
  payChannel: string;
  payTime: string;
  goodsAmount: number;
  deliveryFee: number;
  couponDiscount: number;
  totalAmount: number;
  refundedAmount?: number;
  netAmount?: number;
  isFullRefund?: boolean;
  countedInPerf: boolean;
  incomeAmount?: number;
  createdAt: string;
  items: { productId: string; name: string; qty: number; price: number }[];
}

export interface DoctorIncomeOrder {
  orderId: string;
  patientName: string;
  contactPhone: string;
  payTime: string;
  createdAt: string;
  status: string;
  totalAmount: number;
  refundedAmount?: number;
  netAmount?: number;
  isFullRefund?: boolean;
  commissionRate: number;
  incomeAmount: number;
  itemsSummary: string;
}

export interface DoctorIncomeData {
  commissionRate: number;
  totalIncome: number;
  monthIncome: number;
  dayIncome: number;
  totalGrossPaidGmv?: number;
  totalRefundedAmount?: number;
  totalPaidGmv: number;
  totalPaidOrders: number;
  monthRefundedAmount?: number;
  monthPaidGmv: number;
  monthPaidOrders: number;
  dayRefundedAmount?: number;
  dayPaidGmv: number;
  dayPaidOrders: number;
  monthLabel: string;
  dayLabel: string;
  range: {
    startDate: string;
    endDate: string;
    isAll: boolean;
    orderCount: number;
    grossPaidGmv?: number;
    refundedAmount?: number;
    paidGmv: number;
    incomeAmount: number;
    orders: DoctorIncomeOrder[];
  };
}

export interface DoctorPortalData {
  doctor: DoctorSummary;
  summary: {
    commissionRate: number;
    totalPatients: number;
    paidPatients: number;
    paidOrderCount: number;
    grossPaidGmv?: number;
    refundedAmount?: number;
    paidGmv: number;
    monthPaidOrderCount: number;
    monthRefundedAmount?: number;
    monthPaidGmv: number;
    todayPaidOrderCount: number;
    todayPaidGmv: number;
    pendingOrderCount: number;
    totalIncome: number;
    monthIncome: number;
    dayIncome: number;
  };
  income: DoctorIncomeData;
  patients: DoctorPatient[];
  orders: DoctorOrder[];
  referralLogs: Array<{
    id: string;
    openid: string;
    patientPhone: string;
    scannedCode: string;
    effectiveDoctorId: string;
    outcome: string;
    createdAt: string;
  }>;
}
