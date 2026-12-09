const app = getApp();

// 配送标签：bed 配送到病床 / express 快递到家 / pickup 到店自取；delivery 为历史别名
const MODE_TEXT = { bed: '配送到病床', delivery: '配送到病床', express: '快递到家', pickup: '到店自取' };
const DELIVERY_OPTIONS = [
  { value: 'bed', label: '配送到病床' },
  { value: 'express', label: '快递到家' },
  { value: 'pickup', label: '到店自取' }
];

const ROLE_NAME = {
  platform_admin: '系统总管理员',
  hospital_admin: '医院管理员',
  ops_admin: '运营管理员',
  rider: '配送员',
  user: '患者/家属'
};

const ORDER_STEPS = [
  { key: 'pending_payment', label: '待支付', cls: 'amber' },
  { key: 'pending_print', label: '1. 待打印配货单', cls: 'amber' },
  { key: 'printed', label: '2. 已打印·待配货', cls: 'sky' },
  { key: 'prepared', label: '3. 配货完成·待指派', cls: 'indigo' },
  { key: 'assigned', label: '4. 已指派·待取货', cls: 'purple' },
  { key: 'delivering', label: '5. 配送员取货配送中', cls: 'blue' },
  { key: 'delivered', label: '6. 已送达·待确认完成', cls: 'teal' },
  { key: 'completed', label: '已完成', cls: 'emerald' },
  { key: 'cancelled', label: '已取消', cls: 'slate' }
];

const RETURN_STEPS = {
  pending: { label: '待审核', cls: 'amber' },
  refund_processing: { label: '原路退款中', cls: 'sky' },
  refund_succeeded: { label: '已原路到账', cls: 'emerald' },
  refund_failed: { label: '失败待重试', cls: 'rose' },
  rejected: { label: '已驳回', cls: 'slate' }
};

const TABS = {
  user: [
    { k: 'mall', n: '首页' },
    { k: 'category', n: '分类' },
    { k: 'cart', n: '购物车' },
    { k: 'me', n: '我的' }
  ],
  rider: [
    { k: 'grab', n: '接单大厅' },
    { k: 'tasks', n: '配送任务' },
    { k: 'summary', n: '工作汇总' },
    { k: 'me', n: '我的' }
  ],
  admin: [
    { k: 'dash', n: '看板' },
    { k: 'products', n: '产品' },
    { k: 'orders', n: '订单' },
    { k: 'returns', n: '退货' },
    { k: 'config', n: '配置' },
    { k: 'me', n: '我的' }
  ]
};

function decorateOrder(o) {
  const meta = ORDER_STEPS.find(s => s.key === o.status) || ORDER_STEPS[0];
  return Object.assign({}, o, {
    stepLabel: meta.label,
    stepCls: meta.cls,
    totalText: Number(o.totalAmount || 0).toFixed(2),
    goodsText: Number(o.goodsAmount || 0).toFixed(2),
    feeText: Number(o.deliveryFee || 0).toFixed(2),
    modeText: MODE_TEXT[o.deliveryMode] || '配送到病床',
    itemsText: (o.items || []).map(i => i.name + ' × ' + i.qty).join('；')
  });
}

function decorateReturn(r) {
  const meta = RETURN_STEPS[r.status] || RETURN_STEPS.pending;
  return Object.assign({}, r, {
    statusLabel: meta.label,
    statusCls: meta.cls,
    amountText: Number(r.refundAmount || 0).toFixed(2)
  });
}

Page({
  data: {
    user: null,
    role: '',
    roleName: '',
    isGuest: false,
    isStaff: false,
    viewMode: 'mall',
    phoneMask: '',
    orderFilter: 'all',
    filteredMyOrders: [],
    orderCounts: { pendingPay: 0, pendingShip: 0, delivering: 0, pendingReview: 0, afterSales: 0 },
    meStats: { fav: 0, bought: 0, footprint: 0 },
    showAddrModal: false,
    addrBed: '',
    addrHome: '',
    config: null,
    tabs: [],
    tab: '',
    loading: true,
    fontScale: 1,
    fontScalePct: 100,
    matchedCampus: null,
    patientProfile: null,
    campuses: [],
    campusIdx: 0,
    departments: [],
    deptIdx: 0,
    products: [],
    allProducts: [],
    cart: [],
    cartCount: 0,
    cartSubtotal: '0.00',
    myOrders: [],
    myReturns: [],
    showNotice: false,
    showCheckout: false,
    ckPatient: '',
    ckPhone: '',
    ckBed: '',
    ckFloor: '',
    ckRoom: '',
    ckBedNo: '',
    ckMode: 'bed',
    deliveryOptions: DELIVERY_OPTIONS.map(o => Object.assign({}, o, { disabled: false })),
    ckPayChannel: 'wechat',
    ckFee: '0.00',
    ckTotal: '0.00',
    minOrderAmount: 0,
    scene: '全部',
    mpSearchQuery: '',
    recommend: null,
    freeGap: '0.00',
    progressPct: 0,
    scenes: ['全部', '入院必备', '住院期间', '术后康复', '居家管理', '科室导航'],
    // 参照院内商城版式：双排分类宫格，scene 仍复用原有筛选逻辑，不改变业务口径
    categoryEntries: [
      { label: '职工专区', badgeText: '职工\n专区', icon: '👔', scene: '全部', hl: true },
      { label: '住院必需', icon: '🛏', scene: '入院必备' },
      { label: '特殊食品', icon: '🥛', scene: '住院期间' },
      { label: '药食同源', icon: '🌿', scene: '住院期间' },
      { label: '康复保健', icon: '🩺', scene: '术后康复' },
      { label: '科室导航', icon: '🏥', scene: '科室导航' },
      { label: '食品饮料', icon: '🥤', scene: '住院期间' },
      { label: '日用百货', icon: '🧻', scene: '入院必备' },
      { label: '水果鲜花', icon: '🍎', scene: '住院期间' },
      { label: '快递到家', badgeText: '院外\n专区', icon: '📦', scene: '居家管理', hl: true }
    ],
    hotTabs: ['全部', '科室护理包', '科室护理用品'],
    hotTab: '全部',
    tabIcons: {
      mall: '⌂',
      category: '▦',
      cart: '🛒',
      orders: '📋',
      service: '🩺',
      me: '👤',
      grab: '📥',
      tasks: '🚚',
      summary: '📊',
      dash: '📈',
      products: '📦',
      returns: '↩',
      config: '⚙'
    },
    categoryTabs: ['住院必需', '药食同源', '康复保健', '日用百货', '食品饮料', '水果鲜花', '快递到家'],
    categoryTab: '住院必需',
    showReturn: false,
    showInvoice: false,
    invOrder: null,
    invType: 'personal',
    invTitle: '',
    invTaxNo: '',
    invEmail: '',
    invRemark: '',
    showReview: false,
    revOrder: null,
    revRating: 5,
    revContent: '',
    retOrder: null,
    retIdx: 0,
    retQty: 1,
    retReason: '',
    retFee: false,
    tasks: [],
    summaryPeriod: 'today',
    sumTotal: 0,
    sumDone: 0,
    sumPending: 0,
    sumItems: 0,
    sumOrders: [],
    dash: null,
    adminProducts: [],
    adminOrders: [],
    adminReturns: [],
    statusFilter: 'all',
    riders: [],
    restockTarget: null,
    restockQty: '20',
    restockNote: '',
    grabOrders: [],
    serviceOrders: [],
    serviceBookings: [],
    serviceVisits: [],
    coupons: [],
    myCoupons: [],
    selectedCoupon: '',
    couponDiscount: '0.00',
    bookingOrderId: '',
    bookingDate: '',
    bookingTime: '',
    subscribed: false,
    deliveryNotice: null,
    noticeVersionKey: '',
    announcements: [],
    barAnnouncement: null,
    popupAnnouncement: null,
    showAnnouncementPopup: false,
    ckHomeAddress: '',
    submitting: false,
    themeClass: '',
    // 小程序店面管理：后端下发店名/Logo/Banner/公告/主题色/分类宫格/组件编排
    storefront: null,
    activeComponents: {
      hero: true,
      search: true,
      banner: true,
      categories: true,
      recommend: true,
      departments: true,
      coupons: true,
      goods: true,
      notice: true
    },
    themeVars: { primary: '#1e5b96', secondary: '#2e7ac4' },
    feeBase: '',
    feeFree: '',
    oldPwd: '',
    newPwd: '',
    confirmPwd: '',
    sms: '',
    demoCode: '',
    countdown: 0
  },

  onShow() {
    const scale = app.globalData.fontScale || 1;
    this.setData({ fontScale: scale, fontScalePct: Math.round(scale * 100) });
    this.init();
  },

  onFontScaleChange(e) {
    const next = app.setFontScale(Number(e.detail.value) / 100);
    this.setData({ fontScale: next, fontScalePct: Math.round(next * 100) });
  },

  onFontScalePreset(e) {
    const next = app.setFontScale(Number(e.currentTarget.dataset.scale) / 100);
    this.setData({ fontScale: next, fontScalePct: Math.round(next * 100) });
  },

  // 第 7 章埋点：只记录业务参数，不做个人画像与付费排序
  track(event, params) {
    if (!app.globalData.appid) return;
    app.api(
      '/mp/analytics',
      'POST',
      {
        appid: app.globalData.appid,
        event,
        openid: (app.globalData.user && app.globalData.user.openid) || '',
        params: params || {}
      },
      () => {}
    );
  },

  maskPhone(phone) {
    const p = String(phone || '').trim();
    return /^1\d{10}$/.test(p) ? p.slice(0, 3) + '****' + p.slice(7) : p;
  },

  applyOrderFilter(orders, filterKey) {
    const list = orders || this.data.myOrders || [];
    const fk = filterKey || this.data.orderFilter || 'all';
    if (fk === 'pending_payment') return list.filter(o => o.status === 'pending_payment');
    if (fk === 'pending_ship') return list.filter(o => ['pending_print', 'printed', 'prepared', 'assigned'].includes(o.status));
    if (fk === 'delivering') return list.filter(o => ['delivering', 'delivered'].includes(o.status));
    if (fk === 'review') return list.filter(o => o.canReview);
    if (fk === 'after_sales') return list.filter(o => !!(o.returnInfo || o.invoice || o.canReturn || o.canInvoice));
    return list;
  },

  init() {
    const g = app.globalData;
    const isGuest = !g.token || !g.user;
    const role = isGuest ? 'user' : g.user.role;
    const isStaff = !isGuest && (g.user.isStaff || ['platform_admin', 'hospital_admin', 'ops_admin', 'rider'].includes(role));
    const viewMode = isStaff ? (g.viewMode === 'staff' ? 'staff' : 'mall') : 'mall';
    const group = viewMode === 'mall' ? 'user' : role === 'rider' ? 'rider' : 'admin';
    const tabs = TABS[group];
    const footprints = wx.getStorageSync('mall_footprints') || [];
    const favs = wx.getStorageSync('mall_favs') || [];

    this.setData({
      user: isGuest ? { name: '游客', phone: '', role: 'user' } : g.user,
      isGuest,
      isStaff,
      viewMode,
      role,
      roleName: isGuest ? '游客' : (ROLE_NAME[role] || role),
      phoneMask: isGuest ? '' : this.maskPhone(g.user.phone),
      tabs,
      tab: this.data.tab && (tabs.some(t => t.k === this.data.tab) || (viewMode === 'mall' && ['orders', 'service'].includes(this.data.tab)))
        ? this.data.tab
        : tabs[0].k,
      ckPatient: !isGuest ? (g.user.name || '') : '',
      ckPhone: !isGuest ? (g.user.phone || '') : '',
      'meStats.fav': favs.length,
      'meStats.footprint': footprints.length
    });

    if (!isGuest && viewMode === 'mall') {
      app.api('/mp/profile', 'GET', {}, res => {
        if (res.code !== 0) return;
        const p = res.data;
        this.setData({
          patientProfile: p,
          ckPatient: p.name || this.data.user.name || '',
          ckPhone: p.phone || this.data.user.phone || '',
          ckBed: p.bedNo || '',
          ckFloor: (p.bedNo || '').split('-')[0] || '',
          ckRoom: (p.bedNo || '').split('-')[1] || '',
          ckBedNo: (p.bedNo || '').split('-')[2] || '',
          ckHomeAddress: wx.getStorageSync('ck_home_address') || ''
        });
      });
    }

    const cfgPath = isGuest || (isStaff && role === 'platform_admin' && viewMode === 'mall')
      ? '/mp/config?appid=' + encodeURIComponent(g.appid || 'wx_yixian_demo')
      : '/tenant/config';

    app.api(cfgPath, 'GET', {}, res => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      const cfg = res.data;
      if (cfg && cfg.id && !g.tenantId) g.tenantId = cfg.id;
      const campuses = cfg.campuses || [];
      const matched = app.globalData.matchedCampus || wx.getStorageSync('mall_matched') || null;
      let campusIdx = 0;
      if (matched && matched.id) {
        const i = campuses.findIndex(c => c.id === matched.id);
        if (i >= 0) campusIdx = i;
      }
      const departments = campuses[campusIdx] ? campuses[campusIdx].departments : [];
      this.setData({
        config: cfg,
        campuses,
        campusIdx,
        departments,
        deptIdx: 0,
        matchedCampus: matched && matched.id ? matched : null,
        feeBase: String(cfg.baseFee),
        feeFree: String(cfg.freeThreshold),
        minOrderAmount: Number((campuses[campusIdx] || {}).minOrderAmount) || 0,
        themeClass:
          cfg.uiPreset === 'custom' && cfg.customUi && cfg.customUi.matchedPreset && cfg.customUi.matchedPreset !== 'medical_blue'
            ? 'theme_' + cfg.customUi.matchedPreset
            : cfg.uiPreset && cfg.uiPreset !== 'medical_blue' && cfg.uiPreset !== 'custom'
              ? 'theme_' + cfg.uiPreset
              : '',
        themeVars:
          cfg.uiPreset === 'custom' && cfg.customUi && cfg.customUi.primary
            ? { primary: cfg.customUi.primary, secondary: cfg.customUi.secondary || cfg.customUi.primary }
            : this.data.themeVars,
        loading: false
      });
      this.loadStorefront((campuses[campusIdx] || {}).id || '');
      const dn = cfg.deliveryNotice || null;
      const versionKey = 'notice_' + cfg.id + '_v' + (dn && dn.version ? dn.version : 1);
      const seen = wx.getStorageSync(versionKey) || wx.getStorageSync('notice_' + cfg.id);
      if (viewMode === 'mall' && !seen) {
        this.setData({ showNotice: true, deliveryNotice: dn, noticeVersionKey: versionKey });
      }
      this.track('home_view', {
        departmentId: (departments[0] || {}).id || '',
        bedSelected: !!(this.data.ckFloor && this.data.ckRoom && this.data.ckBedNo)
      });
      this.loadTab(this.data.tab);
    });
  },

  loadTab(tab) {
    const viewMode = this.data.viewMode;
    const role = this.data.role;
    if (viewMode === 'mall') {
      if (tab === 'mall' || tab === 'category') this.loadProducts();
      if (!this.data.isGuest) {
        if (tab === 'orders' || tab === 'me') this.loadMyOrders();
        if (tab === 'service') this.loadServiceOrders();
        if (tab === 'mall' || tab === 'cart' || tab === 'me') this.loadCoupons();
      }
    } else if (role === 'rider') {
      if (tab === 'grab') this.loadGrabOrders();
      if (tab === 'tasks' || tab === 'summary') this.loadTasks();
    } else {
      if (tab === 'dash') this.loadDash();
      if (tab === 'products') this.loadAdminProducts();
      if (tab === 'orders') this.loadAdminOrders();
      if (tab === 'returns') this.loadAdminReturns();
    }
  },

  switchViewMode(e) {
    if (!this.data.isStaff) return;
    const target = e.currentTarget.dataset.mode === 'staff' ? 'staff' : 'mall';
    app.setViewMode(target);
    this.setData({ tab: '' });
    this.init();
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  requirePhoneAuth(tip) {
    if (!this.data.isGuest) return true;
    wx.showModal({
      title: '手机号认证登录',
      content: tip || '请先通过手机号认证登录，订单、发票与工作台权限将自动关联您的手机号',
      confirmText: '去登录',
      success: r => {
        if (r.confirm) wx.navigateTo({ url: '/pages/login/login' });
      }
    });
    return false;
  },

  openOrdersByFilter(e) {
    if (!this.requirePhoneAuth('查看个人订单需先进行手机号认证登录')) return;
    const filter = e.currentTarget.dataset.filter || 'all';
    this.setData({ tab: 'orders', orderFilter: filter, filteredMyOrders: this.applyOrderFilter(this.data.myOrders, filter) });
    this.loadMyOrders();
  },

  setOrderFilter(e) {
    const filter = e.currentTarget.dataset.filter || 'all';
    this.setData({ orderFilter: filter, filteredMyOrders: this.applyOrderFilter(this.data.myOrders, filter) });
  },

  openMeTool(e) {
    const tool = e.currentTarget.dataset.tool;
    if (tool === 'address') {
      if (!this.requirePhoneAuth('管理收货地址需先进行手机号认证登录')) return;
      this.setData({
        showAddrModal: true,
        addrBed: this.data.ckBed || (this.data.ckFloor ? this.data.ckFloor + '-' + this.data.ckRoom + '-' + this.data.ckBedNo : ''),
        addrHome: this.data.ckHomeAddress || wx.getStorageSync('ck_home_address') || ''
      });
    } else if (tool === 'invoice') {
      if (!this.requirePhoneAuth('申请开具电子发票需先进行手机号认证登录')) return;
      this.setData({ tab: 'orders', orderFilter: 'after_sales' });
      this.loadMyOrders();
    } else if (tool === 'balance') {
      if (!this.requirePhoneAuth('查看红包卡券与余额需先进行手机号认证登录')) return;
      wx.showModal({
        title: '我的余额与卡券',
        content: '可用优惠券：' + (this.data.myCoupons || []).length + ' 张；院内暂不支持储值余额消费，下单可直接抵扣优惠券。',
        showCancel: false
      });
    } else if (tool === 'group') {
      if (!this.requirePhoneAuth('查看服务包与团购需先进行手机号认证登录')) return;
      this.setData({ tab: 'service' });
      this.loadServiceOrders();
    }
  },

  closeAddrModal() {
    this.setData({ showAddrModal: false });
  },
  onAddrBed(e) {
    this.setData({ addrBed: e.detail.value });
  },
  onAddrHome(e) {
    this.setData({ addrHome: e.detail.value });
  },
  saveAddrModal() {
    const bed = String(this.data.addrBed || '').trim();
    const home = String(this.data.addrHome || '').trim();
    const parts = bed.split('-');
    wx.setStorageSync('ck_home_address', home);
    this.setData({
      ckBed: bed,
      ckFloor: parts[0] || '',
      ckRoom: parts[1] || '',
      ckBedNo: parts[2] || '',
      ckHomeAddress: home,
      showAddrModal: false
    });
    wx.showToast({ title: '地址已保存', icon: 'success' });
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.k;
    this.setData({ tab });
    this.loadTab(tab);
  },

  // ================= 患者端 =================
  // 优惠券：领券中心 + 我的券 + 结算选择（简版满减，不做拼团秒杀抽奖）
  loadCoupons() {
    app.api('/mp/coupons', 'GET', {}, res => {
      if (res.code === 0) this.setData({ coupons: (res.data || []).filter(c => !c.claimedByMe).slice(0, 3) });
    });
    app.api('/mp/my-coupons', 'GET', {}, res => {
      if (res.code === 0) this.setData({ myCoupons: (res.data || []).filter(c => c.status === 'unused') });
    });
  },
  claimCoupon(e) {
    if (!this.requirePhoneAuth('领取优惠券需先完成手机号认证')) return;
    const id = e.currentTarget.dataset.id;
    app.api('/mp/coupons/' + id + '/claim', 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '领取成功', icon: 'success' });
      this.loadCoupons();
    });
  },
  // 与后端 couponDiscount 同口径：满减券 amount=金额，折扣券 amount=折扣率
  calcCouponDiscount(subtotal, couponId) {
    const id = couponId === undefined ? this.data.selectedCoupon : couponId;
    const c = this.data.myCoupons.find(x => x.id === id);
    if (!c || subtotal < Number(c.threshold || 0)) return 0;
    return c.type === 'discount' ? Math.round(subtotal * (1 - Number(c.amount)) * 100) / 100 : Number(c.amount || 0);
  },
  selectCoupon(e) {
    const id = e.currentTarget.dataset.id || '';
    const discount = this.calcCouponDiscount(Number(this.data.cartSubtotal) || 0, id);
    this.setData({ selectedCoupon: id, couponDiscount: discount.toFixed(2) });
  },
  // 订阅消息授权：真实微信订阅消息由 wx.requestSubscribeMessage 拉起
  subscribeMessage() {
    if (typeof wx.requestSubscribeMessage !== 'function') {
      wx.showToast({ title: '当前环境不支持订阅消息授权', icon: 'none' });
      return;
    }
    const tplIds = (this.data.config?.messageTemplates || [])
      .filter(t => t.enabled && t.templateId)
      .map(t => t.templateId)
      .slice(0, 3);
    if (!tplIds.length) {
      wx.showToast({ title: '商户尚未配置消息模板，已使用演练模式', icon: 'none' });
      this.setData({ subscribed: true });
      return;
    }
    wx.requestSubscribeMessage({ tmplIds: tplIds, success: () => this.setData({ subscribed: true }) });
  },

  // 服务包履约：开通 → 预约 → 随访
  loadServiceOrders() {
    app.api('/mp/service/orders', 'GET', {}, res => {
      if (res.code !== 0) return;
      this.setData({
        serviceOrders: (res.data || []).map(o =>
          Object.assign({}, o, {
            serviceLabel:
              { pending_activate: '待开通', pending_booking: '待预约', in_service: '服务中', completed: '已完成' }[o.serviceStatus] ||
              '待支付'
          })
        )
      });
      const allBookings = [],
        allVisits = [];
      (res.data || []).forEach(o => {
        allBookings.push(...(o.bookings || []));
        allVisits.push(...(o.visits || []));
      });
      this.setData({ serviceBookings: allBookings, serviceVisits: allVisits });
    });
  },
  openBooking(e) {
    this.setData({ bookingOrderId: e.currentTarget.dataset.id, bookingDate: '', bookingTime: '10:00' });
  },
  closeBooking() {
    this.setData({ bookingOrderId: '' });
  },
  onBookingDate(e) {
    this.setData({ bookingDate: e.detail.value });
  },
  onBookingTime(e) {
    this.setData({ bookingTime: e.detail.value });
  },
  submitBooking() {
    const d = this.data;
    if (!d.bookingDate || !d.bookingTime) {
      wx.showToast({ title: '请选择服务日期与时间', icon: 'none' });
      return;
    }
    app.api(
      '/service/bookings',
      'POST',
      {
        orderId: d.bookingOrderId,
        serviceDate: d.bookingDate,
        serviceTime: d.bookingTime,
        address: d.ckBed || d.patientProfile?.bedNo || ''
      },
      res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '预约成功', icon: 'success' });
        this.setData({ bookingOrderId: '' });
        this.loadServiceOrders();
      }
    );
  },

  // 骑手接单大厅与轨迹上报
  loadGrabOrders() {
    app.api('/rider/available-orders', 'GET', {}, res => {
      if (res.code === 0) this.setData({ grabOrders: (res.data || []).map(decorateOrder) });
    });
  },
  grabOrder(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/orders/' + id + '/accept', 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '抢单成功', icon: 'success' });
      this.loadGrabOrders();
      this.loadTasks();
    });
  },
  reportTrack(e) {
    const id = e.currentTarget.dataset.id;
    const note = e.currentTarget.dataset.note || '位置更新';
    app.api('/orders/' + id + '/track', 'POST', { note, locationName: note }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '轨迹已上报', icon: 'success' });
    });
  },

  onCampus(e) {
    const idx = Number(e.detail.value);
    const campus = this.data.campuses[idx];
    this.setData({
      campusIdx: idx,
      departments: campus ? campus.departments : [],
      deptIdx: 0,
      cart: [],
      cartCount: 0,
      cartSubtotal: '0.00'
    });
    this.loadStorefront((campus || {}).id || '');
    this.loadProducts();
  },

  // 店面配置：院区级优先、全院默认兜底；组件编排开启即按配置渲染
  // FR-NTC-001/002：拉取院区生效事务性公告（顶部通知条 + 未读强弹窗）
  loadAnnouncements(campusId) {
    if (!app.globalData.appid) return;
    app.api(
      '/mp/announcements?appid=' + app.globalData.appid + '&campusId=' + encodeURIComponent(campusId || ''),
      'GET',
      {},
      res => {
        if (res.code !== 0 || !Array.isArray(res.data)) return;
        const list = res.data;
        const bar = list.find(a => a.displayMode === 'bar') || list[0] || null;
        const popup = list.find(a => a.displayMode === 'popup' && !wx.getStorageSync('ann_seen_' + a.id)) || null;
        this.setData({
          announcements: list,
          barAnnouncement: bar,
          popupAnnouncement: popup,
          showAnnouncementPopup: !!popup
        });
      }
    );
  },

  callServicePhone() {
    const phone = (this.data.config && this.data.config.contactPhone) || '';
    if (!phone) {
      wx.showToast({ title: '暂未配置客服电话', icon: 'none' });
      return;
    }
    wx.makePhoneCall({ phoneNumber: phone, fail: () => {} });
  },

  openAnnouncementDetail() {
    const a = this.data.barAnnouncement;
    if (!a) return;
    this.setData({ popupAnnouncement: a, showAnnouncementPopup: true });
  },

  closeAnnouncementPopup() {
    const a = this.data.popupAnnouncement;
    if (a && a.id) wx.setStorageSync('ann_seen_' + a.id, 1);
    this.setData({ showAnnouncementPopup: false });
  },

  onCkHomeAddress(e) {
    this.setData({ ckHomeAddress: e.detail.value });
  },

  chooseWechatAddress() {
    if (!wx.chooseAddress) {
      wx.showToast({ title: '当前环境不支持微信地址簿，请手动输入', icon: 'none' });
      return;
    }
    wx.chooseAddress({
      success: res => {
        const addr = [res.provinceName, res.cityName, res.countyName, res.detailInfo].filter(Boolean).join('');
        this.setData({
          ckHomeAddress: addr,
          ckPatient: this.data.ckPatient || res.userName || '',
          ckPhone: this.data.ckPhone || res.telNumber || ''
        });
      },
      fail: () => {}
    });
  },

  loadStorefront(campusId) {
    this.loadAnnouncements(campusId);
    if (!app.globalData.appid) return;
    app.api('/mp/storefront?appid=' + app.globalData.appid + '&campusId=' + encodeURIComponent(campusId || ''), 'GET', {}, res => {
      if (res.code !== 0 || !res.data) return;
      const sf = res.data;
      const flags = {};
      (sf.components || []).forEach(c => {
        flags[c.type] = !!c.enabled;
      });
      const enabled = {};
      ['hero', 'search', 'banner', 'categories', 'recommend', 'departments', 'coupons', 'goods'].forEach(k => {
        enabled[k] = (sf.components || []).length ? !!flags[k] : true;
      });
      // 配送说明入口默认保留，除非明确关闭
      enabled.notice = flags.notice !== false;
      const cats = (sf.categories || []).filter(c => c && c.label);
      this.setData({
        storefront: sf,
        activeComponents: enabled,
        categoryEntries: cats.length ? cats : this.data.categoryEntries,
        themeVars: {
          primary: /^#[0-9a-fA-F]{6}$/.test(sf.themePrimary) ? sf.themePrimary : '#1e5b96',
          secondary: /^#[0-9a-fA-F]{6}$/.test(sf.themeSecondary) ? sf.themeSecondary : '#2e7ac4'
        }
      });
    });
  },

  onDept(e) {
    this.setData({ deptIdx: Number(e.detail.value), cart: [], cartCount: 0, cartSubtotal: '0.00' });
    this.loadProducts();
  },

  loadProducts() {
    const dept = this.data.departments[this.data.deptIdx];
    if (!dept) {
      this.setData({ products: [] });
      return;
    }
    app.api('/mp/products?appid=' + app.globalData.appid + '&departmentId=' + dept.id, 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const cart = this.data.cart;
      const scene = this.data.scene;
      const q = (this.data.mpSearchQuery || '').trim().toLowerCase();
      const matchScene = p => {
        if (q && !(p.name || '').toLowerCase().includes(q) && !(p.spec || '').toLowerCase().includes(q)) return false;
        if (scene === '全部' || scene === '科室导航') return true;
        if (scene === '居家管理') return p.categoryType === 'service';
        if (scene === '入院必备') return /入院|护理|日用/.test(p.category || '');
        if (scene === '住院期间') return /住院|食品|饮料|水果|日用|营养/.test(p.category || '');
        if (scene === '术后康复') return /康复|术后|专科/.test(p.category || '');
        return true;
      };
      const list = (res.data.products || []).filter(matchScene).map(p => {
        const inCart = cart.find(c => c.productId === p.id);
        return Object.assign({}, p, {
          imageUrl: p.imageUrl || '',
          deliveryTagText: (p.deliveryModes || []).map(m => MODE_TEXT[m] || m).join(' / '),
          priceText: Number(p.price).toFixed(2),
          qty: inCart ? inCart.qty : 0,
          // FR-GDS-005：不可售商品不隐藏，明确文案且禁止加购
          soldOut: !p.saleable,
          unavailableReason: p.unavailableReason || '',
          serviceTag: p.categoryType === 'service'
        });
      });
      // FR-RCD-003：切换病区后购物车内不可售商品自动标记并移除
      const freshCart = this.data.cart.filter(c => {
        const p = list.find(x => x.id === c.productId);
        return p && p.saleable;
      });
      const isCategoryPage = this.data.tab === 'category';
      const activeTab = isCategoryPage ? this.data.categoryTab : this.data.hotTab;
      this.setData({
        allProducts: list,
        products: this.filterProductTab(list, activeTab, isCategoryPage),
        minOrderAmount: Number(res.data.minOrderAmount) || 0
      });
      this.recalc(list, freshCart);
      list.slice(0, 3).forEach((p, i) =>
        this.track('product_view', {
          productId: p.id,
          position: i + 1,
          source: this.data.scene === '全部' ? 'list' : 'category'
        })
      );
      this.loadRecommend();
    });
  },

  // 病区自动推荐：优先级由后端判定，命中即返回（评审文档 11.1）
  loadRecommend() {
    const dept = this.data.departments[this.data.deptIdx];
    if (!dept || !app.globalData.appid) return;
    app.api('/mp/recommendations?appid=' + app.globalData.appid + '&departmentId=' + dept.id, 'GET', {}, res => {
      if (res.code === 0) this.setData({ recommend: res.data });
    });
  },

  onSearchInput(e) {
    this.setData({ mpSearchQuery: e.detail.value });
    this.loadProducts();
  },

  // 参照版式：首页「精选热卖」与分类页左侧栏只做前端展示筛选，不改后端可售口径
  filterProductTab(list, tab, isCategory) {
    if (!tab || tab === '全部') return list;
    const map = {
      住院必需: /住院|护理|必需|入院/,
      药食同源: /药食|食品|营养|保健/,
      康复保健: /康复|保健|术后/,
      日用百货: /日用|百货|生活/,
      食品饮料: /食品|饮料|饮品/,
      水果鲜花: /水果|鲜花/,
      快递到家: /快递|配送|到家/,
      科室护理包: /护理包/,
      科室护理用品: /护理用品|护理/
    };
    const re = map[tab] || new RegExp(tab.replace('科室', ''));
    const hit = list.filter(p => re.test((p.category || '') + ' ' + (p.name || '') + ' ' + (p.spec || '')));
    return hit.length ? hit : list;
  },
  setHotTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ hotTab: tab, products: this.filterProductTab(this.data.allProducts, tab, false) });
  },
  setCategoryTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ categoryTab: tab, products: this.filterProductTab(this.data.allProducts, tab, true) });
  },
  onSearchTap() {
    this.loadProducts();
  },
  goPromo() {
    this.setData({ scene: '全部' });
    this.loadProducts();
    wx.showToast({ title: '已展示新品推荐', icon: 'none' });
  },
  pickDeptCard(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    if (isNaN(idx) || !this.data.departments[idx]) return;
    this.setData({ deptIdx: idx, cart: [], cartCount: 0, cartSubtotal: '0.00' });
    this.loadProducts();
    wx.showToast({ title: '已切换科室', icon: 'none' });
  },

  // 场景入口：单一维度 = 患者旅程阶段，宫格入口复用原有 scene 筛选逻辑
  switchScene(e) {
    const scene = e.currentTarget.dataset.scene;
    this.setData({ scene });
    this.track('scene_click', { entryType: scene, departmentId: (this.data.departments[this.data.deptIdx] || {}).id || '' });
    this.loadProducts();
  },

  onProductTap(e) {
    const pid = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (pid) {
      const fps = (wx.getStorageSync('mall_footprints') || []).filter(x => x !== pid);
      fps.unshift(pid);
      wx.setStorageSync('mall_footprints', fps.slice(0, 50));
      this.setData({ 'meStats.footprint': Math.min(fps.length, 50) });
    }
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    this.track('product_click', { productId: id, source: this.data.scene === '全部' ? 'list' : 'category' });
  },

  changeQty(e) {
    const { id, delta } = e.currentTarget.dataset;
    const p = this.data.products.find(x => x.id === id);
    if (!p) return;
    if (!p.saleable) {
      wx.showToast({ title: p.unavailableReason || '本病区暂不可配送', icon: 'none' });
      return;
    }
    const next = p.qty + Number(delta);
    if (next > p.stock) {
      wx.showToast({ title: '库存仅剩 ' + p.stock + ' 件', icon: 'none' });
      return;
    }
    const products = this.data.products.map(x => (x.id === id ? Object.assign({}, x, { qty: Math.max(0, next) }) : x));
    const cart = products.filter(x => x.qty > 0).map(x => ({ productId: x.id, name: x.name, price: x.price, qty: x.qty }));
    this.recalc(products, cart);
    if (Number(delta) > 0)
      this.track('add_to_cart', {
        productId: id,
        qty: Number(delta),
        departmentId: (this.data.departments[this.data.deptIdx] || {}).id || ''
      });
  },

  // 购物车中全部商品都支持的配送方式才可选，避免用户选了被后端拒绝
  computeDeliveryOptions(cart, products) {
    if (!cart || !cart.length) return DELIVERY_OPTIONS.map(o => Object.assign({}, o, { disabled: false }));
    let allowed = null;
    cart.forEach(c => {
      const p = (products || []).find(x => x.id === c.productId);
      const modes = p && p.deliveryModes && p.deliveryModes.length ? p.deliveryModes : ['bed', 'pickup'];
      allowed = allowed === null ? modes.slice() : allowed.filter(m => modes.indexOf(m) >= 0);
    });
    if (!allowed || !allowed.length) allowed = ['bed'];
    return DELIVERY_OPTIONS.map(o => Object.assign({}, o, { disabled: allowed.indexOf(o.value) < 0 }));
  },

  recalc(products, cart) {
    let count = 0,
      sub = 0;
    cart.forEach(c => {
      count += c.qty;
      sub += c.price * c.qty;
    });
    const threshold = Number(this.data.config?.freeThreshold) || 0;
    const deliveryOptions = this.computeDeliveryOptions(cart, products);
    const active = deliveryOptions.find(o => o.value === this.data.ckMode && !o.disabled);
    const ckMode = active ? this.data.ckMode : (deliveryOptions.find(o => !o.disabled) || DELIVERY_OPTIONS[0]).value;
    this.setData({
      products,
      cart,
      cartCount: count,
      cartSubtotal: sub.toFixed(2),
      deliveryOptions,
      ckMode,
      freeGap: Math.max(0, threshold - sub).toFixed(2),
      progressPct: threshold > 0 ? Math.min(100, Math.round((sub / threshold) * 100)) : 100,
      couponDiscount: this.calcCouponDiscount(sub).toFixed(2)
    });
  },

  openCheckout() {
    if (!this.requirePhoneAuth('提交订单需先完成手机号认证，用于关联您的订单与配送联系')) return;
    const cfg = this.data.config;
    const sub = Number(this.data.cartSubtotal);
    const min = Number(this.data.minOrderAmount) || 0;
    if (this.data.ckMode !== 'pickup' && sub < min) {
      wx.showToast({ title: '未达起送金额 ' + min.toFixed(2) + ' 元，还差 ' + (min - sub).toFixed(2) + ' 元', icon: 'none' });
      return;
    }
    const fee = this.data.ckMode === 'pickup' ? 0 : sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee);
    const disc = this.calcCouponDiscount(sub);
    this.setData({ showCheckout: true, ckFee: fee.toFixed(2), ckTotal: (sub + fee - disc).toFixed(2), couponDiscount: disc.toFixed(2) });
  },

  closeCheckout() {
    this.setData({ showCheckout: false });
  },

  setMode(e) {
    const mode = e.currentTarget.dataset.mode;
    const disabled = e.currentTarget.dataset.disabled;
    if (disabled === true || disabled === 'true') {
      wx.showToast({ title: '购物车内有商品不支持该配送方式', icon: 'none' });
      return;
    }
    const cfg = this.data.config;
    const sub = Number(this.data.cartSubtotal);
    const min = Number(this.data.minOrderAmount) || 0;
    if (mode !== 'pickup' && sub < min) {
      wx.showToast({ title: '未达本病区起送金额 ' + min.toFixed(2) + ' 元', icon: 'none' });
      return;
    }
    const fee = mode === 'pickup' ? 0 : sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee);
    const disc = this.calcCouponDiscount(sub);
    this.setData({ ckMode: mode, ckFee: fee.toFixed(2), ckTotal: (sub + fee - disc).toFixed(2), couponDiscount: disc.toFixed(2) });
  },

  // 支付渠道：本期只开放微信与支付宝，其余仅预留适配器接口
  setPayChannel(e) {
    const channel = e.currentTarget.dataset.channel;
    const adapter = this.data.config?.paymentAdapters?.[channel];
    if (!adapter || !adapter.enabled) {
      wx.showToast({ title: '该支付渠道本期未开放', icon: 'none' });
      return;
    }
    this.setData({ ckPayChannel: channel });
  },

  onCkPatient(e) {
    this.setData({ ckPatient: e.detail.value });
  },
  onCkPhone(e) {
    this.setData({ ckPhone: e.detail.value });
  },
  onCkFloor(e) {
    this.setData({ ckFloor: e.detail.value });
  },
  onCkRoom(e) {
    this.setData({ ckRoom: e.detail.value });
  },
  onCkBedNo(e) {
    this.setData({ ckBedNo: e.detail.value });
  },

  submitOrder() {
    const d = this.data;
    const dept = d.departments[d.deptIdx];
    if (!dept) {
      wx.showToast({ title: '请选择配送病区', icon: 'none' });
      return;
    }
    if (!d.ckPatient.trim()) {
      wx.showToast({ title: '请填写患者/家属姓名', icon: 'none' });
      return;
    }
    if (!d.ckPhone.trim()) {
      wx.showToast({ title: '请填写联系电话（配送需要）', icon: 'none' });
      return;
    }
    if (!/^1\d{10}$/.test(d.ckPhone.trim())) {
      wx.showToast({ title: '联系电话格式不正确', icon: 'none' });
      return;
    }
    const isExpress = d.ckMode === 'express';
    const homeAddress = (d.ckHomeAddress || '').trim();
    let bedNo = '';
    if (isExpress) {
      if (homeAddress.length < 5) {
        wx.showToast({ title: '请填写完整的出院居家收货地址（至少 5 字）', icon: 'none' });
        return;
      }
      wx.setStorageSync('ck_home_address', homeAddress);
    } else {
      if (!d.ckFloor.trim() || !d.ckRoom.trim() || !d.ckBedNo.trim()) {
        wx.showToast({ title: '请按 楼层-房号-床号 三段填写床号', icon: 'none' });
        return;
      }
      bedNo = [d.ckFloor.trim(), d.ckRoom.trim(), d.ckBedNo.trim()].join('-');
    }
    const items = d.cart.map(c => ({ productId: c.productId, qty: c.qty }));
    if (!items.length) {
      wx.showToast({ title: '购物车为空', icon: 'none' });
      return;
    }
    if (d.submitting) return;
    // FR-TRD-002：幂等键落本地，网络重试 / 重复点击不会生成重复订单
    const idemKey = wx.getStorageSync('order_idem_key') || Date.now() + '_' + Math.random().toString(36).slice(2);
    wx.setStorageSync('order_idem_key', idemKey);
    this.setData({ submitting: true });
    app.api(
      '/orders',
      'POST',
      {
        items,
        patientName: d.ckPatient.trim(),
        contactPhone: d.ckPhone.trim(),
        bedNo,
        homeAddress,
        departmentId: dept.id,
        deliveryMode: d.ckMode,
        payChannel: d.ckPayChannel,
        couponId: d.selectedCoupon,
        idempotencyKey: idemKey
      },
      res => {
        this.setData({ submitting: false });
        if (res.code !== 0) {
          const msg = res.message || '';
          const reason = /起送/.test(msg)
            ? 'min_order'
            : /院感|不可配送/.test(msg)
              ? 'infection'
              : /库存|无货/.test(msg)
                ? 'stock'
                : /可售|上架/.test(msg)
                  ? 'not_listed'
                  : 'other';
          this.track('checkout_fail', { failureReason: reason, departmentId: dept.id });
          wx.showToast({ title: msg, icon: 'none' });
          return;
        }
        wx.removeStorageSync('order_idem_key');
        // 订单已创建（待支付），立即拉起微信支付
        this.setData({
          showCheckout: false,
          cart: [],
          cartCount: 0,
          cartSubtotal: '0.00',
          patientProfile: Object.assign({}, this.data.patientProfile, {
            name: d.ckPatient.trim(),
            phone: d.ckPhone.trim(),
            bedNo: bedNo,
            departmentId: dept.id,
            hasProfile: true
          })
        });
        this.loadProducts();
        this.startPay(res.data.id);
      }
    );
  },

  // 拉起微信支付：真实模式 wx.requestPayment；未配置商户凭据时走演示支付
  startPay(orderId) {
    app.api('/orders/' + orderId + '/pay', 'POST', { payChannel: this.data.ckPayChannel }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        this.goOrders();
        return;
      }
      if (res.data.mode === 'demo') {
        wx.showModal({
          title: '演示支付',
          content: '当前未配置微信支付商户凭据。\n订单金额 ¥' + (res.data.amountFen / 100).toFixed(2) + '\n是否模拟支付成功？',
          confirmText: '模拟支付',
          cancelText: '稍后支付',
          success: r => {
            if (!r.confirm) {
              wx.showToast({ title: '订单已创建，可在订单页继续支付', icon: 'none' });
              this.goOrders();
              return;
            }
            app.api('/orders/' + orderId + '/pay-confirm', 'POST', {}, r2 => {
              if (r2.code !== 0) {
                wx.showToast({ title: r2.message, icon: 'none' });
                this.goOrders();
                return;
              }
              wx.showToast({ title: '支付成功', icon: 'success' });
              this.goOrders();
            });
          }
        });
        return;
      }
      const p = res.data.payParams;
      wx.requestPayment({
        timeStamp: p.timeStamp,
        nonceStr: p.nonceStr,
        package: p.package,
        signType: p.signType,
        paySign: p.paySign,
        success: () => {
          wx.showToast({ title: '支付成功', icon: 'success' });
          this.goOrders();
        },
        fail: err => {
          const cancelled = err && err.errMsg && err.errMsg.indexOf('cancel') >= 0;
          wx.showToast({ title: cancelled ? '已取消支付' : '支付未完成', icon: 'none' });
          this.goOrders();
        }
      });
    });
  },

  goOrders() {
    this.setData({ tab: 'orders' });
    this.loadMyOrders();
  },

  payOrder(e) {
    this.startPay(e.currentTarget.dataset.id);
  },

  cancelOrder(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '取消订单',
      content: '取消后库存将回补，确定取消该订单？',
      success: r => {
        if (!r.confirm) return;
        app.api('/orders/' + id + '/cancel', 'POST', {}, res => {
          wx.showToast({ title: res.code === 0 ? '订单已取消' : res.message, icon: 'none' });
          this.loadMyOrders();
        });
      }
    });
  },

  loadMyOrders() {
    app.api('/mp/orders', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const orders = (res.data || []).map(decorateOrder);
      app.api('/returns', 'GET', {}, r2 => {
        const rets = r2.code === 0 ? (r2.data || []).map(decorateReturn) : [];
        const decorated = orders.map(o => {
          const mine = rets.find(r => r.orderId === o.id) || null;
          const invStatusMap = { pending: '待开具', issued: '已开具', rejected: '已驳回' };
          return Object.assign({}, o, {
            returnInfo: mine,
            canReturn: ['delivered', 'completed'].includes(o.status) && !mine,
            canInvoice: o.status !== 'pending_payment' && o.status !== 'cancelled' && (!o.invoice || o.invoice.status === 'rejected'),
            canReview: o.status !== 'pending_payment' && o.status !== 'cancelled' && !o.review,
            invoiceStatusLabel: o.invoice ? invStatusMap[o.invoice.status] || o.invoice.status : ''
          });
        });
        const orderCounts = {
          pendingPay: decorated.filter(o => o.status === 'pending_payment').length,
          pendingShip: decorated.filter(o => ['pending_print', 'printed', 'prepared', 'assigned'].includes(o.status)).length,
          delivering: decorated.filter(o => ['delivering', 'delivered'].includes(o.status)).length,
          pendingReview: decorated.filter(o => o.canReview).length,
          afterSales: decorated.filter(o => !!(o.returnInfo || (o.invoice && o.invoice.status === 'pending'))).length
        };
        this.setData({
          myReturns: rets,
          myOrders: decorated,
          filteredMyOrders: this.applyOrderFilter(decorated, this.data.orderFilter),
          orderCounts,
          'meStats.bought': decorated.filter(o => o.status !== 'pending_payment' && o.status !== 'cancelled').length
        });
      });
    });
  },

  showNoticeTip() {
    this.setData({ showNotice: true });
  },

  openReturn(e) {
    const id = e.currentTarget.dataset.id;
    const o = this.data.myOrders.find(x => x.id === id);
    if (!o) return;
    const first = o.items && o.items[0];
    this.setData({
      showReturn: true,
      retOrder: o,
      retIdx: 0,
      retQty: first ? first.qty : 1,
      retReason: '',
      retFee: false
    });
  },

  closeReturn() {
    this.setData({ showReturn: false });
  },
  onRetIdx(e) {
    this.setData({ retIdx: Number(e.detail.value) });
  },
  onRetQty(e) {
    this.setData({ retQty: Number(e.detail.value) });
  },
  onRetReason(e) {
    this.setData({ retReason: e.detail.value });
  },
  onRetFee(e) {
    this.setData({ retFee: e.detail.value.length > 0 });
  },

  submitReturn() {
    const d = this.data;
    const o = d.retOrder;
    const item = o.items[d.retIdx];
    if (!item) return;
    if (!d.retReason.trim()) {
      wx.showToast({ title: '请填写退货原因', icon: 'none' });
      return;
    }
    if (!Number.isInteger(d.retQty) || d.retQty <= 0 || d.retQty > item.qty) {
      wx.showToast({ title: '退货数量不正确', icon: 'none' });
      return;
    }
    app.api(
      '/returns',
      'POST',
      {
        orderId: o.id,
        productId: item.productId,
        qty: d.retQty,
        reason: d.retReason.trim(),
        includeDeliveryFee: d.retFee
      },
      res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '退货申请已提交', icon: 'success' });
        this.setData({ showReturn: false });
        this.loadMyOrders();
      }
    );
  },

  openInvoice(e) {
    const id = e.currentTarget.dataset.id;
    const o = this.data.myOrders.find(x => x.id === id);
    if (!o) return;
    this.setData({
      showInvoice: true,
      invOrder: o,
      invType: (o.invoice && o.invoice.invoiceType) || 'personal',
      invTitle: (o.invoice && o.invoice.title) || o.patientName || '',
      invTaxNo: (o.invoice && o.invoice.taxNo) || '',
      invEmail: (o.invoice && o.invoice.email) || '',
      invRemark: (o.invoice && o.invoice.remark) || ''
    });
  },
  closeInvoice() { this.setData({ showInvoice: false }); },
  onInvType(e) { this.setData({ invType: e.currentTarget.dataset.type }); },
  onInvTitle(e) { this.setData({ invTitle: e.detail.value }); },
  onInvTaxNo(e) { this.setData({ invTaxNo: e.detail.value }); },
  onInvEmail(e) { this.setData({ invEmail: e.detail.value }); },
  onInvRemark(e) { this.setData({ invRemark: e.detail.value }); },
  submitInvoice() {
    const d = this.data;
    if (!d.invOrder) return;
    app.api(
      '/orders/' + d.invOrder.id + '/invoice',
      'POST',
      {
        invoiceType: d.invType,
        title: d.invTitle,
        taxNo: d.invTaxNo,
        email: d.invEmail,
        remark: d.invRemark
      },
      res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '开票申请已提交', icon: 'success' });
        this.setData({ showInvoice: false });
        this.loadMyOrders();
      }
    );
  },

  openReview(e) {
    const id = e.currentTarget.dataset.id;
    const o = this.data.myOrders.find(x => x.id === id);
    if (!o) return;
    this.setData({ showReview: true, revOrder: o, revRating: 5, revContent: '' });
  },
  closeReview() { this.setData({ showReview: false }); },
  onRevRating(e) { this.setData({ revRating: Number(e.currentTarget.dataset.rating) || 5 }); },
  onRevContent(e) { this.setData({ revContent: e.detail.value }); },
  submitReview() {
    const d = this.data;
    if (!d.revOrder) return;
    app.api(
      '/orders/' + d.revOrder.id + '/review',
      'POST',
      { rating: d.revRating, content: d.revContent },
      res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '评价已提交', icon: 'success' });
        this.setData({ showReview: false });
        this.loadMyOrders();
      }
    );
  },

  dismissNotice() {
    const key = this.data.noticeVersionKey || (this.data.config ? 'notice_' + this.data.config.id : '');
    if (key) wx.setStorageSync(key, true);
    this.setData({ showNotice: false });
  },

  // ================= 配送员 =================
  loadTasks() {
    app.api('/orders', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const list = (res.data || []).map(decorateOrder);
      this.setData({ tasks: list });
      this.calcSummary(list);
    });
  },

  calcSummary(list) {
    const period = this.data.summaryPeriod;
    const filtered = list.filter(o => {
      if (period === 'today') return o.periodTag === 'today' || (o.createdAt || '').slice(0, 10) === this.today();
      if (period === 'week') return this.daysAgo(o.createdAt) <= 7;
      return this.daysAgo(o.createdAt) <= 30;
    });
    const done = filtered.filter(o => ['delivered', 'completed'].includes(o.status)).length;
    let items = 0;
    filtered.forEach(o =>
      (o.items || []).forEach(i => {
        items += i.qty;
      })
    );
    this.setData({
      sumOrders: filtered,
      sumTotal: filtered.length,
      sumDone: done,
      sumPending: filtered.length - done,
      sumItems: items
    });
  },

  // 全系统统一北京时间（UTC+8），不依赖设备时区
  today() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const p = n => String(n).padStart(2, '0');
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  },

  daysAgo(str) {
    if (!str) return 999;
    // 后端返回的是北京时间字符串，显式带 +08:00 解析，避免设备时区影响
    const t = new Date(String(str).replace(' ', 'T') + '+08:00').getTime();
    if (isNaN(t)) return 999;
    return Math.floor((Date.now() - t) / 86400000);
  },

  setPeriod(e) {
    this.setData({ summaryPeriod: e.currentTarget.dataset.p });
    this.calcSummary(this.data.tasks);
  },

  advance(e) {
    const { id, next } = e.currentTarget.dataset;
    app.api('/orders/' + id + '/advance', 'POST', { nextStatus: next }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '已更新状态', icon: 'success' });
      this.loadTasks();
    });
  },

  // ================= 管理端 =================
  loadDash() {
    app.api('/dashboard', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const d = res.data;
      this.setData({
        dash: Object.assign({}, d, {
          netText: Number(d.netRevenue).toFixed(2),
          todayText: Number(d.todayRevenue).toFixed(2),
          refundText: Number(d.refundedTotal).toFixed(2)
        })
      });
    });
  },

  loadAdminProducts() {
    app.api('/products', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        adminProducts: (res.data || []).map(p =>
          Object.assign({}, p, {
            priceText: Number(p.price).toFixed(2),
            listingCount: (p.listings || []).length
          })
        )
      });
    });
  },

  loadAdminOrders() {
    app.api('/orders', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({ adminOrders: (res.data || []).map(decorateOrder) });
    });
    app.api('/riders', 'GET', {}, res => {
      if (res.code === 0) this.setData({ riders: res.data || [] });
    });
  },

  loadAdminReturns() {
    app.api('/returns', 'GET', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({ adminReturns: (res.data || []).map(decorateReturn) });
    });
  },

  setStatusFilter(e) {
    this.setData({ statusFilter: e.currentTarget.dataset.s });
  },

  assignRider(e) {
    const id = e.currentTarget.dataset.id;
    const riders = this.data.riders;
    if (!riders.length) {
      wx.showToast({ title: '本院暂无可用配送员', icon: 'none' });
      return;
    }
    wx.showActionSheet({
      itemList: riders.map(r => r.name + '（' + r.phone + '）'),
      success: r => {
        app.api('/orders/' + id + '/assign', 'POST', { riderId: riders[r.tapIndex].id }, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message, icon: 'none' });
            return;
          }
          wx.showToast({ title: '已指派', icon: 'success' });
          this.loadAdminOrders();
        });
      }
    });
  },

  printOrder(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/orders/' + id + '/print-and-advance', 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '已打印并进入配货', icon: 'success' });
      this.loadAdminOrders();
    });
  },

  returnAction(e) {
    const { id, act } = e.currentTarget.dataset;
    app.api('/returns/' + id + '/' + act, 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '操作成功', icon: 'success' });
      this.loadAdminReturns();
    });
  },

  openRestock(e) {
    const id = e.currentTarget.dataset.id;
    const p = this.data.adminProducts.find(x => x.id === id);
    if (!p) return;
    this.setData({ restockTarget: p, restockQty: '20', restockNote: '' });
  },

  closeRestock() {
    this.setData({ restockTarget: null });
  },
  onRestockQty(e) {
    this.setData({ restockQty: e.detail.value });
  },
  onRestockNote(e) {
    this.setData({ restockNote: e.detail.value });
  },

  submitRestock() {
    const d = this.data;
    const qty = parseInt(d.restockQty, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      wx.showToast({ title: '补货数量必须为正整数', icon: 'none' });
      return;
    }
    app.api('/products/' + d.restockTarget.id + '/restock', 'POST', { qty, note: d.restockNote }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '补货成功', icon: 'success' });
      this.setData({ restockTarget: null });
      this.loadAdminProducts();
    });
  },

  onFeeBase(e) {
    this.setData({ feeBase: e.detail.value });
  },
  onFeeFree(e) {
    this.setData({ feeFree: e.detail.value });
  },

  saveFee() {
    const b = Number(this.data.feeBase),
      f = Number(this.data.feeFree);
    if (!Number.isFinite(b) || b < 0 || !Number.isFinite(f) || f < 0) {
      wx.showToast({ title: '配送费配置必须是非负数字', icon: 'none' });
      return;
    }
    app.api('/tenant/delivery-fee', 'PATCH', { baseFee: b, freeThreshold: f }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '配送费规则已保存', icon: 'success' });
      this.init();
    });
  },

  // ================= 我的 / 改密 =================
  onOldPwd(e) {
    this.setData({ oldPwd: e.detail.value });
  },
  onNewPwd(e) {
    this.setData({ newPwd: e.detail.value });
  },
  onConfirmPwd(e) {
    this.setData({ confirmPwd: e.detail.value });
  },
  onSms(e) {
    this.setData({ sms: e.detail.value });
  },

  sendSms() {
    if (this.data.countdown > 0) return;
    app.api('/auth/sms/send', 'POST', { phone: this.data.user.phone }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({ demoCode: res.data.demoCode, countdown: 60 });
      wx.showToast({ title: '验证码已发送', icon: 'success' });
      const timer = setInterval(() => {
        const c = this.data.countdown - 1;
        if (c <= 0) {
          clearInterval(timer);
          this.setData({ countdown: 0 });
          return;
        }
        this.setData({ countdown: c });
      }, 1000);
    });
  },

  submitPwd() {
    const d = this.data;
    if (!d.oldPwd || !d.newPwd || !d.confirmPwd || !d.sms) {
      wx.showToast({ title: '请完整填写各项', icon: 'none' });
      return;
    }
    if (d.newPwd.length < 6) {
      wx.showToast({ title: '新密码至少 6 位', icon: 'none' });
      return;
    }
    if (d.newPwd !== d.confirmPwd) {
      wx.showToast({ title: '两次输入不一致', icon: 'none' });
      return;
    }
    app.api(
      '/auth/password',
      'POST',
      {
        oldPassword: d.oldPwd,
        newPassword: d.newPwd,
        smsCode: d.sms
      },
      res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '密码修改成功', icon: 'success' });
        this.setData({ oldPwd: '', newPwd: '', confirmPwd: '', sms: '', demoCode: '' });
      }
    );
  },

  logout() {
    app.logout();
    wx.reLaunch({ url: '/pages/login/login' });
  }
});
