export type Role = 'platform_admin' | 'hospital_admin' | 'ops_admin' | 'rider' | 'user';

export interface Scope { campusId: string; departmentId: string; }

export interface User {
  id: string;
  name: string;
  phone: string;
  role: Role;
  tenantId: string;
  scopes: Scope[];
}

export interface Perms {
  dashboard: boolean;
  products: boolean;
  orders: boolean;
  returns: boolean;
  whitelist: boolean;
  config: boolean;
  tenants: boolean;
  deliveries: boolean;
}

export interface Department { id: string; name: string; }
export interface Campus { id: string; name: string; departments: Department[]; }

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
  uiPreset: string;
  bannerTitle: string;
  bannerSub: string;
  notice: { enabled: boolean; title: string; items: string[] };
  autoPrint: boolean;
  printCopies: number;
  campuses: Campus[];
}

export interface TenantSummary {
  id: string; name: string; code: string; appid: string; subMchid: string;
  contactPhone: string; serviceHours: string;
  baseFee: number; freeThreshold: number;
  staffCount: number; productCount: number; orderCount: number;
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
  listings: Scope[];
  createdAt: string;
}

export interface OrderItem { productId: string; name: string; qty: number; price: number; }

export interface Order {
  id: string;
  tenantId: string;
  campusId: string;
  departmentId: string;
  bedNo: string;
  patientName: string;
  contactPhone: string;
  deliveryMode: 'delivery' | 'pickup';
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
}

export interface Rider { id: string; name: string; phone: string; departmentIds: string[]; }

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

export interface OrderDist { location: string; total: number; completed: number; active: number; amount: number; }

export interface LedgerProduct {
  id: string; sku: string; name: string; category: string;
  initialStock: number; soldCount: number; stock: number; price: number; addedTotal: number;
}

export interface StockLog {
  id: string; tenantId: string; productId: string; sku: string; productName: string;
  delta: number; afterStock: number; operator: string; note: string; time: string;
}

export interface PrintData {
  brand: string; orderNo: string; bedNo: string; patientName: string; contactPhone: string;
  location: string; deliveryMode: string; goodsAmount: number; deliveryFee: number;
  totalAmount: number; createdAt: string; printTime: string;
  items: { name: string; qty: number; price: number }[];
}
