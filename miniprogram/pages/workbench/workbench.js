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
    { k: 'returns', n: '售后' },
    { k: 'more', n: '管理' },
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
    showProductDetail: false,
    detailProduct: null,
    detailQty: 1,
    detailIsFav: false,
    floatX: 0,
    floatY: 0,
    floatReady: false,
    // 员工工作台（对齐 Web 端）
    staffNotifOn: true,
    staffNotifLatestId: 0,
    staffNotifBanner: null,
    adminTenants: [],
    adminTenantIdx: 0,
    dashCampusOptions: [{ id: '', name: '全部院区' }],
    dashCampusIdx: 0,
    dashKpi: null,
    dashCampusesSummary: [],
    dashTenantSummary: [],
    dashTrend7: [],
    dashCatShare: [],
    prodKeyword: '',
    prodStatusFilter: 'all',
    filteredAdminProducts: [],
    showCreateProd: false,
    cpName: '',
    cpSku: '',
    cpCategory: '日常护理',
    cpPrice: '',
    cpStock: '50',
    cpSpec: '',
    cpImageUrl: '',
    cpUploading: false,
    editProdId: '',
    cpListingGroups: [],
    cpListingCount: 0,
    showCreateCoupon: false,
    ccName: '',
    ccType: 'full_reduce',
    ccThreshold: '50',
    ccAmount: '8',
    ccTotal: '100',
    ccValidTo: '',
    showCreateStaff: false,
    csName: '',
    csPhone: '',
    csRole: 'rider',
    showAddCampus: false,
    acName: '',
    acAddress: '',
    acMinOrder: '0',
    editDeptTarget: null,
    edBuilding: '',
    edFloor: '',
    edNursePhone: '',
    edBedCount: '',
    edDeliveryWindow: '',
    edDeliveryNotice: '',
    edIsIcu: false,
    edIsIsolation: false,
    edNeedNurse: false,
    edStatus: 'active',
    orderKeyword: '',
    adminOrderFilter: 'all',
    filteredAdminOrders: [],
    afterSalesTab: 'returns',
    adminInvoices: [],
    adminReviews: [],
    handleInvTarget: null,
    handleInvNo: '',
    handleInvUrl: '',
    handleInvNote: '',
    replyRevTarget: null,
    replyRevText: '',
    morePanel: '',
    adminRidersManage: [],
    adminExceptions: [],
    adminAnnouncements: [],
    showCreateAnn: false,
    annTitle: '',
    annContent: '',
    annLevel: 'normal',
    adminCoupons: [],
    adminServiceOrders: [],
    adminStaffList: [],
    adminAuditLogs: [],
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
      config: '⚙',
      more: '⊞'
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
    feeExpress: '8',
    feeExpressFree: '99',
    oldPwd: '',
    newPwd: '',
    confirmPwd: '',
    sms: '',
    demoCode: '',
    countdown: 0
  },

  onHide() {
    this.stopStaffNotifPoll();
  },
  onUnload() {
    this.stopStaffNotifPoll();
  },

  onShow() {
    if (app.tryBindDoctorReferral) app.tryBindDoctorReferral();
    const scale = app.globalData.fontScale || 1;
    this.setData({ fontScale: scale, fontScalePct: Math.round(scale * 100) });
    this.initFloatNoticePos();
    this.init();
  },

  initFloatNoticePos() {
    if (this.data.floatReady) return;
    let winW = 375, winH = 667, safeTop = 24;
    try {
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      winW = info.windowWidth || 375;
      winH = info.windowHeight || 667;
      safeTop = (info.safeArea && info.safeArea.top) || info.statusBarHeight || 24;
    } catch (e) {}
    this._winInfo = { winW, winH, safeTop };
    const saved = wx.getStorageSync('float_notice_pos');
    const minX = 6, maxX = Math.max(minX, winW - 76);
    const minY = safeTop + 56, maxY = Math.max(minY, winH - 135);
    const x = saved && Number.isFinite(Number(saved.x)) ? Math.min(maxX, Math.max(minX, Number(saved.x))) : maxX;
    const y = saved && Number.isFinite(Number(saved.y)) ? Math.min(maxY, Math.max(minY, Number(saved.y))) : Math.max(minY, winH - 168);
    this.setData({ floatX: Math.round(x), floatY: Math.round(y), floatReady: true });
  },

  onNoticeTouchStart(e) {
    const t = e.touches && e.touches[0];
    if (!t) return;
    this._noticeDrag = {
      startX: t.clientX,
      startY: t.clientY,
      origX: this.data.floatX,
      origY: this.data.floatY,
      moved: false
    };
  },

  onNoticeTouchMove(e) {
    const t = e.touches && e.touches[0];
    const d = this._noticeDrag;
    if (!t || !d) return;
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) d.moved = true;
    const wi = this._winInfo || { winW: 375, winH: 667, safeTop: 24 };
    const minX = 6, maxX = Math.max(minX, wi.winW - 76);
    const minY = wi.safeTop + 56, maxY = Math.max(minY, wi.winH - 135);
    const nx = Math.round(Math.min(maxX, Math.max(minX, d.origX + dx)));
    const ny = Math.round(Math.min(maxY, Math.max(minY, d.origY + dy)));
    this.setData({ floatX: nx, floatY: ny });
  },

  onNoticeTouchEnd() {
    if (this._noticeDrag && this._noticeDrag.moved) {
      wx.setStorageSync('float_notice_pos', { x: this.data.floatX, y: this.data.floatY });
      this._suppressNoticeTap = true;
      setTimeout(() => { this._suppressNoticeTap = false; }, 120);
    }
    this._noticeDrag = null;
  },

  onNoticeFloatTap() {
    if (this._suppressNoticeTap) return;
    this.showNoticeTip();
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
        feeExpress: String(cfg.expressFee !== undefined ? cfg.expressFee : 8),
        feeExpressFree: String(cfg.expressFreeThreshold !== undefined ? cfg.expressFreeThreshold : 99),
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
      this.setData({ dashCampusOptions: [{ id: '', name: '全部院区' }].concat(campuses) });
      if (viewMode === 'staff') {
        const savedNotif = wx.getStorageSync('mp_order_notif_enabled');
        const notifOn = savedNotif === '' || savedNotif === undefined ? true : !!savedNotif;
        this.setData({ staffNotifOn: notifOn });
        if (role === 'platform_admin') this.loadAdminTenants();
        if (notifOn) this.startStaffNotifPoll();
        else this.stopStaffNotifPoll();
      } else {
        this.stopStaffNotifPoll();
      }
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
      if (tab === 'returns') this.loadAfterSalesTab();
      if (tab === 'more' && this.data.morePanel) this.loadMorePanelData(this.data.morePanel);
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

  findProductById(id) {
    if (!id) return null;
    const fromAll = (this.data.allProducts || []).find(x => x.id === id);
    if (fromAll) return fromAll;
    const fromList = (this.data.products || []).find(x => x.id === id);
    if (fromList) return fromList;
    const recoList = (this.data.recommend && this.data.recommend.products) || [];
    const rp = recoList.find(x => x.id === id);
    if (!rp) return null;
    return Object.assign({
      qty: 0,
      stock: Number(rp.stock) || 99,
      saleable: rp.saleable !== false,
      soldOut: rp.saleable === false,
      priceText: Number(rp.price || 0).toFixed(2),
      spec: rp.spec || '标准规格',
      category: rp.category || '院内优选',
      refundPolicy: rp.refundPolicy || '未拆封可退',
      deliveryTagText: rp.deliveryTagText || '支持院内配送'
    }, rp);
  },

  onProductTap(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    const fps = (wx.getStorageSync('mall_footprints') || []).filter(x => x !== id);
    fps.unshift(id);
    wx.setStorageSync('mall_footprints', fps.slice(0, 50));
    const favs = wx.getStorageSync('mall_favs') || [];
    const prod = this.findProductById(id);
    this.setData({ 'meStats.footprint': Math.min(fps.length, 50) });
    this.track('product_click', { productId: id, source: this.data.scene === '全部' ? 'list' : 'category' });
    if (!prod) return;
    const inCart = (this.data.cart || []).find(c => c.productId === id);
    this.setData({
      showProductDetail: true,
      detailProduct: Object.assign({}, prod, {
        priceText: prod.priceText || Number(prod.price || 0).toFixed(2),
        inCartQty: inCart ? inCart.qty : (prod.qty || 0)
      }),
      detailQty: 1,
      detailIsFav: favs.indexOf(id) >= 0
    });
  },

  noop() {},

  closeProductDetail() {
    this.setData({ showProductDetail: false, detailProduct: null });
  },

  toggleFavDetail() {
    const p = this.data.detailProduct;
    if (!p) return;
    let favs = wx.getStorageSync('mall_favs') || [];
    const exists = favs.indexOf(p.id) >= 0;
    if (exists) favs = favs.filter(x => x !== p.id);
    else favs.unshift(p.id);
    wx.setStorageSync('mall_favs', favs);
    this.setData({ detailIsFav: !exists, 'meStats.fav': favs.length });
    wx.showToast({ title: exists ? '已取消收藏' : '已加入收藏夹', icon: 'none' });
  },

  changeDetailQty(e) {
    const delta = Number(e.currentTarget.dataset.delta || 0);
    const p = this.data.detailProduct;
    if (!p) return;
    const maxStock = Math.max(1, Number(p.stock) || 99);
    const next = Math.min(maxStock, Math.max(1, (Number(this.data.detailQty) || 1) + delta));
    if (delta > 0 && next === this.data.detailQty && next >= maxStock) {
      wx.showToast({ title: '库存仅剩 ' + maxStock + ' 件', icon: 'none' });
    }
    this.setData({ detailQty: next });
  },

  addDetailToCart() {
    const p = this.data.detailProduct;
    if (!p) return;
    const ok = this.setProductQty(p.id, (p.inCartQty || 0) + (Number(this.data.detailQty) || 1), p);
    if (ok) {
      wx.showToast({ title: '已加入购物车', icon: 'success' });
      this.closeProductDetail();
    }
  },

  buyNowFromDetail() {
    const p = this.data.detailProduct;
    if (!p) return;
    const ok = this.setProductQty(p.id, Math.max(1, (p.inCartQty || 0) + (Number(this.data.detailQty) || 1)), p);
    if (ok) {
      this.closeProductDetail();
      this.openCheckout();
    }
  },

  setProductQty(id, targetQty, fallbackProd) {
    const p = this.findProductById(id) || fallbackProd;
    if (!p) return false;
    const next = Math.max(0, Number(targetQty) || 0);
    if (next > 0 && p.saleable === false) {
      wx.showToast({ title: p.unavailableReason || '本病区暂不可配送', icon: 'none' });
      return false;
    }
    if (next > Number(p.stock || 0)) {
      wx.showToast({ title: '库存仅剩 ' + p.stock + ' 件', icon: 'none' });
      return false;
    }
    const allProducts = (this.data.allProducts || []).map(x => (x.id === id ? Object.assign({}, x, { qty: next }) : x));
    const products = (this.data.products || []).map(x => (x.id === id ? Object.assign({}, x, { qty: next }) : x));
    const cartMap = {};
    (this.data.cart || []).forEach(c => { cartMap[c.productId] = Object.assign({}, c); });
    if (next > 0) {
      cartMap[id] = {
        productId: p.id,
        name: p.name,
        spec: p.spec || '',
        imageUrl: p.imageUrl || '',
        price: Number(p.price || 0),
        priceText: Number(p.price || 0).toFixed(2),
        qty: next,
        stock: Number(p.stock || 99),
        subtotalText: (Number(p.price || 0) * next).toFixed(2)
      };
    } else {
      delete cartMap[id];
    }
    const cart = Object.keys(cartMap).map(k => cartMap[k]);
    this.setData({ allProducts });
    this.recalc(products, cart);
    if (this.data.detailProduct && this.data.detailProduct.id === id) {
      this.setData({ 'detailProduct.inCartQty': next });
    }
    return true;
  },

  changeQty(e) {
    const { id, delta } = e.currentTarget.dataset;
    const cur = (this.data.cart || []).find(c => c.productId === id);
    const p = this.findProductById(id);
    const curQty = cur ? cur.qty : (p ? p.qty : 0);
    const next = curQty + Number(delta);
    const ok = this.setProductQty(id, next, p);
    if (ok && Number(delta) > 0) {
      this.track('add_to_cart', {
        productId: id,
        qty: Number(delta),
        departmentId: (this.data.departments[this.data.deptIdx] || {}).id || ''
      });
    }
  },

  changeCartQty(e) {
    const { id, delta } = e.currentTarget.dataset;
    const cur = (this.data.cart || []).find(c => c.productId === id);
    if (!cur) return;
    const next = cur.qty + Number(delta);
    if (next <= 0) {
      wx.showModal({
        title: '移除商品',
        content: '确定从购物车删除「' + cur.name + '」吗？',
        confirmColor: '#dc2626',
        success: r => {
          if (r.confirm) {
            this.setProductQty(id, 0);
            wx.showToast({ title: '已删除', icon: 'none' });
          }
        }
      });
      return;
    }
    this.setProductQty(id, next);
  },

  removeCartItem(e) {
    const id = e.currentTarget.dataset.id;
    const cur = (this.data.cart || []).find(c => c.productId === id);
    if (!cur) return;
    wx.showModal({
      title: '删除商品',
      content: '确定从购物车删除「' + cur.name + '」吗？',
      confirmColor: '#dc2626',
      success: r => {
        if (r.confirm) {
          this.setProductQty(id, 0);
          wx.showToast({ title: '已删除', icon: 'none' });
        }
      }
    });
  },

  clearCart() {
    if (!this.data.cart || !this.data.cart.length) return;
    wx.showModal({
      title: '清空购物车',
      content: '确定清空当前购物车内的全部商品吗？',
      confirmColor: '#dc2626',
      success: r => {
        if (!r.confirm) return;
        const allProducts = (this.data.allProducts || []).map(x => Object.assign({}, x, { qty: 0 }));
        const products = (this.data.products || []).map(x => Object.assign({}, x, { qty: 0 }));
        this.setData({ allProducts });
        this.recalc(products, []);
        wx.showToast({ title: '购物车已清空', icon: 'none' });
      }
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
    const fee = this.data.ckMode === 'pickup' ? 0 : this.data.ckMode === 'express' ? (Number(cfg.expressFreeThreshold) > 0 && sub >= Number(cfg.expressFreeThreshold) ? 0 : Number(cfg.expressFee !== undefined ? cfg.expressFee : 8)) : (Number(cfg.freeThreshold) > 0 && sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee));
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
    const fee = mode === 'pickup' ? 0 : mode === 'express' ? (Number(cfg.expressFreeThreshold) > 0 && sub >= Number(cfg.expressFreeThreshold) ? 0 : Number(cfg.expressFee !== undefined ? cfg.expressFee : 8)) : (Number(cfg.freeThreshold) > 0 && sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee));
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
        idempotencyKey: idemKey,
        referralCode: app.globalData.pendingDoctorCode || ''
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
      if (this.data.role === 'rider') this.loadTasks();
      else this.loadAdminOrders();
    });
  },

  // ================= 管理端（与 Web 管理端核心能力对齐） =================
  startStaffNotifPoll() {
    this.stopStaffNotifPoll();
    const poll = () => {
      if (this.data.viewMode !== 'staff' || !this.data.staffNotifOn) return;
      const afterId = this.data.staffNotifLatestId || 0;
      app.api('/orders/notifications?afterId=' + afterId + '&limit=10', 'GET', {}, res => {
        if (res.code !== 0 || !res.data) return;
        const items = res.data.items || [];
        const latestId = Number(res.data.latestId) || afterId;
        if (afterId === 0) {
          this.setData({ staffNotifLatestId: latestId });
        } else if (items.length > 0) {
          this.setData({ staffNotifLatestId: latestId, staffNotifBanner: items[0] });
          wx.vibrateShort && wx.vibrateShort({ type: 'medium' });
        }
      });
    };
    poll();
    this._staffNotifTimer = setInterval(poll, 8000);
  },

  stopStaffNotifPoll() {
    if (this._staffNotifTimer) {
      clearInterval(this._staffNotifTimer);
      this._staffNotifTimer = null;
    }
  },

  toggleStaffNotif() {
    const next = !this.data.staffNotifOn;
    wx.setStorageSync('mp_order_notif_enabled', next);
    this.setData({ staffNotifOn: next, staffNotifBanner: next ? this.data.staffNotifBanner : null });
    if (next) {
      this.startStaffNotifPoll();
      wx.showToast({ title: '已开启订单履约实时提醒', icon: 'none' });
    } else {
      this.stopStaffNotifPoll();
      wx.showToast({ title: '已关闭订单履约实时提醒', icon: 'none' });
    }
  },

  dismissStaffNotif() {
    this.setData({ staffNotifBanner: null });
  },

  goNotifOrder() {
    const nextTab = this.data.role === 'rider' ? 'tasks' : 'orders';
    this.setData({ staffNotifBanner: null, tab: nextTab });
    this.loadTab(nextTab);
  },

  loadAdminTenants() {
    app.api('/tenants', 'GET', {}, res => {
      if (res.code !== 0) return;
      const list = [{ id: 'ALL', name: '全部医院租户' }].concat(
        (res.data || []).map(t => ({ id: t.id, name: t.name }))
      );
      const curTid = app.globalData.tenantId || 'ALL';
      const idx = Math.max(0, list.findIndex(t => t.id === curTid));
      this.setData({ adminTenants: list, adminTenantIdx: idx });
    });
  },

  onAdminTenantChange(e) {
    const idx = Number(e.detail.value) || 0;
    const item = this.data.adminTenants[idx];
    if (!item) return;
    app.globalData.tenantId = item.id;
    this.setData({ adminTenantIdx: idx, dashCampusIdx: 0 });
    if (picked.id && picked.id !== 'ALL') {
      app.api('/tenant/config', 'GET', {}, res => {
        if (res.code === 0 && res.data) {
          const camps = res.data.campuses || [];
          const opts = [{ id: '', name: '全部院区' }].concat(camps.map(c => ({ id: c.id, name: c.name })));
          this.setData({ config: res.data, campuses: camps, dashCampusOptions: opts });
        }
        this.loadTab(this.data.tab);
      });
    } else {
      this.setData({ campuses: [], dashCampusOptions: [{ id: '', name: '全部院区' }] });
      this.loadTab(this.data.tab);
    }
  },

  pickTenantFromDash(e) {
    const tid = e.currentTarget.dataset.tid;
    if (!tid) return;
    const idx = (this.data.adminTenants || []).findIndex(t => t.id === tid);
    if (idx >= 0) {
      this.onAdminTenantChange({ detail: { value: idx } });
    }
  },

  onDashCampusChange(e) {
    const idx = Number(e.detail.value) || 0;
    this.setData({ dashCampusIdx: idx });
    this.loadDash();
  },

  loadDash() {
    const opts = this.data.dashCampusOptions || [{ id: '', name: '全部院区' }];
    const picked = opts[this.data.dashCampusIdx] || { id: '' };
    const cq = picked.id ? '?campusId=' + encodeURIComponent(picked.id) : '';
    app.api('/dashboard' + cq, 'GET', {}, res => {
      if (res.code !== 0) return;
      const d = res.data;
      this.setData({
        dash: Object.assign({}, d, {
          netText: Number(d.netRevenue || 0).toFixed(2),
          todayText: Number(d.todayRevenue || 0).toFixed(2),
          refundText: Number(d.refundedTotal || 0).toFixed(2)
        })
      });
    });
    app.api('/dashboard/kpi-metrics' + cq, 'GET', {}, res => {
      if (res.code !== 0 || !res.data) return;
      const k = res.data;
      const defs = k.definitions || [];
      const findDef = key => (defs.find(x => x.key === key) || {}).value || '-';
      const trend = (k.trend || k.trend7d || []).map(x => {
        const amt = Number(x.sales !== undefined ? x.sales : x.revenue || 0);
        return {
          date: String(x.date || '').slice(5),
          revenue: amt.toFixed(2),
          orders: Number(x.orders || 0),
          rawRev: amt
        };
      });
      const maxRev = Math.max(1, ...trend.map(x => x.rawRev));
      trend.forEach(x => { x.pct = Math.max(4, Math.round((x.rawRev / maxRev) * 100)); });
      const cats = (k.categories || k.categoryShare || []).slice(0, 6).map(c => ({
        category: c.name || c.category || '其他',
        revenue: Number(c.amount !== undefined ? c.amount : c.revenue || 0).toFixed(2),
        ratio: Number(c.pct !== undefined ? c.pct : c.ratio || 0).toFixed(1)
      }));
      this.setData({
        dashKpi: {
          aov: String(findDef('aov')).replace(/^¥/, ''),
          payRate: String(findDef('fulfillmentRate')).replace(/%$/, ''),
          returnRate: String(findDef('refundRate')).replace(/%$/, '')
        },
        dashTrend7: trend,
        dashCatShare: cats
      });
    });
    const isTenantLevel = this.data.role === 'platform_admin' && (!app.globalData.tenantId || app.globalData.tenantId === 'ALL');
    if (isTenantLevel) {
      app.api('/tenants', 'GET', {}, res => {
        if (res.code !== 0) return;
        const rows = (res.data || []).map(t => Object.assign({}, t, {
          netText: Number(t.netRevenue || t.revenue || 0).toFixed(2),
          todayText: Number(t.todayRevenue || 0).toFixed(2),
          orders: Number(t.orders || t.orderCount || 0)
        }));
        this.setData({ dashTenantSummary: rows, dashCampusesSummary: [] });
      });
    } else if (!picked.id) {
      app.api('/dashboard/campuses-summary', 'GET', {}, res => {
        if (res.code !== 0 || !res.data) return;
        const d = res.data;
        const rows = (Array.isArray(d) ? d : d.items || d.campuses || []).map(r => Object.assign({}, r, {
          netText: Number(r.netRevenue || r.revenue || 0).toFixed(2),
          todayText: Number(r.todayRevenue || 0).toFixed(2),
          orders: Number(r.orderCount || r.orders || 0)
        }));
        this.setData({ dashTenantSummary: [], dashCampusesSummary: rows });
      });
    } else {
      this.setData({ dashTenantSummary: [], dashCampusesSummary: [] });
    }
  },

  filterAdminProducts(list, kw, st) {
    const q = String(kw !== undefined ? kw : this.data.prodKeyword || '').trim().toLowerCase();
    const f = st !== undefined ? st : this.data.prodStatusFilter || 'all';
    return (list || this.data.adminProducts || []).filter(p => {
      if (f === 'on_sale' && p.status !== 'on_sale') return false;
      if (f === 'off_shelf' && p.status !== 'off_shelf') return false;
      if (f === 'low_stock' && Number(p.stock) > 15) return false;
      if (q && !(String(p.name || '').toLowerCase().includes(q) || String(p.sku || '').toLowerCase().includes(q) || String(p.category || '').toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  },

  onProdKeyword(e) {
    const kw = e.detail.value;
    this.setData({ prodKeyword: kw, filteredAdminProducts: this.filterAdminProducts(this.data.adminProducts, kw, this.data.prodStatusFilter) });
  },

  setProdStatusFilter(e) {
    const st = e.currentTarget.dataset.st || 'all';
    this.setData({ prodStatusFilter: st, filteredAdminProducts: this.filterAdminProducts(this.data.adminProducts, this.data.prodKeyword, st) });
  },

  loadAdminProducts() {
    app.api('/products', 'GET', {}, res => {
      if (res.code !== 0) return;
      const list = (res.data || []).map(p =>
        Object.assign({}, p, {
          priceText: Number(p.price || 0).toFixed(2),
          listingCount: (p.listings || []).length,
          statusLabel: p.status === 'off_shelf' ? '已下架' : '在售'
        })
      );
      this.setData({
        adminProducts: list,
        filteredAdminProducts: this.filterAdminProducts(list, this.data.prodKeyword, this.data.prodStatusFilter)
      });
    });
  },

  toggleProductStatus(e) {
    const id = e.currentTarget.dataset.id;
    const cur = this.data.adminProducts.find(x => x.id === id);
    if (!cur) return;
    const nextStatus = cur.status === 'off_shelf' ? 'on_sale' : 'off_shelf';
    app.api('/products/' + id, 'PATCH', { status: nextStatus }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '操作失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: nextStatus === 'on_sale' ? '已上架' : '已下架', icon: 'success' });
      this.loadAdminProducts();
    });
  },

  deleteAdminProduct(e) {
    const id = e.currentTarget.dataset.id;
    const cur = this.data.adminProducts.find(x => x.id === id);
    if (!cur) return;
    wx.showModal({
      title: '删除已下架商品',
      content: '确定永久删除「' + cur.name + '」吗？此操作不可撤销。',
      confirmColor: '#dc2626',
      success: r => {
        if (!r.confirm) return;
        app.api('/products/' + id, 'DELETE', {}, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '删除失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '已删除商品', icon: 'success' });
          this.loadAdminProducts();
        });
      }
    });
  },

  buildCpListingGroups(campuses, selectedPairs) {
    const selSet = new Set((selectedPairs || []).map(l => String(l.campusId) + '::' + String(l.departmentId)));
    const scopes = (this.data.role === 'ops_admin' && this.data.user && Array.isArray(this.data.user.scopes))
      ? this.data.user.scopes
      : null;
    const allowedDepts = scopes && scopes.length ? new Set(scopes.map(s => s.departmentId)) : null;
    let count = 0;
    const groups = (campuses || []).map(c => {
      const depts = (c.departments || [])
        .filter(d => !allowedDepts || allowedDepts.has(d.id))
        .map(d => {
          const checked = selSet.has(String(c.id) + '::' + String(d.id));
          if (checked) count++;
          return { id: d.id, name: d.name, campusId: c.id, checked };
        });
      return {
        campusId: c.id,
        campusName: c.name,
        allSelected: depts.length > 0 && depts.every(d => d.checked),
        departments: depts
      };
    }).filter(g => g.departments.length > 0);
    return { groups, count };
  },
  ensureCampusesForProdModal(cb) {
    if (Array.isArray(this.data.campuses) && this.data.campuses.length > 0) {
      cb(this.data.campuses);
      return;
    }
    if (this.data.role === 'platform_admin' && (!app.globalData.tenantId || app.globalData.tenantId === 'ALL')) {
      cb([]);
      return;
    }
    app.api('/tenant/config', 'GET', {}, res => {
      const camps = (res.code === 0 && res.data && res.data.campuses) ? res.data.campuses : [];
      if (camps.length) this.setData({ campuses: camps });
      cb(camps);
    });
  },
  toggleCpDept(e) {
    const { cid, did } = e.currentTarget.dataset;
    let count = 0;
    const groups = (this.data.cpListingGroups || []).map(g => {
      const departments = g.departments.map(d => {
        const checked = (g.campusId === cid && d.id === did) ? !d.checked : d.checked;
        if (checked) count++;
        return Object.assign({}, d, { checked });
      });
      return Object.assign({}, g, { departments, allSelected: departments.length > 0 && departments.every(d => d.checked) });
    });
    this.setData({ cpListingGroups: groups, cpListingCount: count });
  },
  toggleCpCampusGroup(e) {
    const cid = e.currentTarget.dataset.cid;
    let count = 0;
    const groups = (this.data.cpListingGroups || []).map(g => {
      const targetChecked = g.campusId === cid ? !g.allSelected : null;
      const departments = g.departments.map(d => {
        const checked = targetChecked !== null ? targetChecked : d.checked;
        if (checked) count++;
        return Object.assign({}, d, { checked });
      });
      return Object.assign({}, g, { departments, allSelected: departments.length > 0 && departments.every(d => d.checked) });
    });
    this.setData({ cpListingGroups: groups, cpListingCount: count });
  },
  selectAllCpDepts() {
    let count = 0;
    const groups = (this.data.cpListingGroups || []).map(g => {
      const departments = g.departments.map(d => {
        count++;
        return Object.assign({}, d, { checked: true });
      });
      return Object.assign({}, g, { departments, allSelected: departments.length > 0 });
    });
    this.setData({ cpListingGroups: groups, cpListingCount: count });
  },
  clearAllCpDepts() {
    const groups = (this.data.cpListingGroups || []).map(g => {
      const departments = g.departments.map(d => Object.assign({}, d, { checked: false }));
      return Object.assign({}, g, { departments, allSelected: false });
    });
    this.setData({ cpListingGroups: groups, cpListingCount: 0 });
  },
  getSelectedCpListings() {
    const pairs = [];
    (this.data.cpListingGroups || []).forEach(g => {
      g.departments.forEach(d => {
        if (d.checked) pairs.push({ campusId: g.campusId, departmentId: d.id });
      });
    });
    return pairs;
  },
  openCreateProd() {
    this.ensureCampusesForProdModal(camps => {
      const defaultPairs = [];
      camps.forEach(c => (c.departments || []).forEach(d => defaultPairs.push({ campusId: c.id, departmentId: d.id })));
      const built = this.buildCpListingGroups(camps, defaultPairs);
      this.setData({
        showCreateProd: true,
        editProdId: '',
        cpName: '',
        cpSku: '',
        cpCategory: '日常护理',
        cpPrice: '',
        cpStock: '50',
        cpSpec: '',
        cpImageUrl: '',
        cpUploading: false,
        cpListingGroups: built.groups,
        cpListingCount: built.count
      });
    });
  },
  openEditProd(e) {
    const id = e.currentTarget.dataset.id;
    const p = (this.data.adminProducts || []).find(x => x.id === id);
    if (!p) return;
    this.ensureCampusesForProdModal(camps => {
      const initialPairs = Array.isArray(p.listings) ? p.listings : [];
      const built = this.buildCpListingGroups(camps, initialPairs);
      this.setData({
        showCreateProd: true,
        editProdId: p.id,
        cpName: p.name || '',
        cpSku: p.sku || '',
        cpCategory: p.category || '日常护理',
        cpPrice: String(p.price !== undefined ? p.price : ''),
        cpStock: String(p.stock !== undefined ? p.stock : 0),
        cpSpec: p.spec || '',
        cpImageUrl: p.imageUrl || '',
        cpUploading: false,
        cpListingGroups: built.groups,
        cpListingCount: built.count
      });
      app.api('/products/' + p.id + '/listings', 'GET', {}, res => {
        if (res.code === 0 && Array.isArray(res.data)) {
          const fresh = this.buildCpListingGroups(camps, res.data);
          this.setData({ cpListingGroups: fresh.groups, cpListingCount: fresh.count });
        }
      });
    });
  },
  closeCreateProd() {
    this.setData({ showCreateProd: false, editProdId: '' });
  },
  chooseCpImage() {
    if (this.data.cpUploading) return;
    const handleFile = (filePath, size) => {
      if (size && size > 2 * 1024 * 1024) {
        wx.showToast({ title: '图片不能超过 2MB', icon: 'none' });
        return;
      }
      this.uploadCpImageFile(filePath);
    };
    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed'],
        success: res => {
          const f = res.tempFiles && res.tempFiles[0];
          if (f && f.tempFilePath) handleFile(f.tempFilePath, f.size);
        }
      });
    } else {
      wx.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: res => {
          const fp = (res.tempFilePaths && res.tempFilePaths[0]) || '';
          const sz = res.tempFiles && res.tempFiles[0] ? res.tempFiles[0].size : 0;
          if (fp) handleFile(fp, sz);
        }
      });
    }
  },
  uploadCpImageFile(filePath) {
    const extMatch = String(filePath || '').match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
    const rawExt = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const mime = rawExt === 'png' ? 'png' : rawExt === 'webp' ? 'webp' : rawExt === 'gif' ? 'gif' : 'jpeg';
    this.setData({ cpUploading: true });
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: r => {
        const dataUri = 'data:image/' + mime + ';base64,' + r.data;
        app.api('/upload/image', 'POST', { data: dataUri }, res => {
          this.setData({ cpUploading: false });
          if (res.code !== 0 || !res.data || !res.data.url) {
            wx.showToast({ title: (res && res.message) || '图片上传失败', icon: 'none' });
            return;
          }
          this.setData({ cpImageUrl: res.data.url });
          wx.showToast({ title: '图片上传成功', icon: 'success' });
        });
      },
      fail: () => {
        this.setData({ cpUploading: false });
        wx.showToast({ title: '读取图片失败，请重试', icon: 'none' });
      }
    });
  },
  previewCpImage() {
    if (!this.data.cpImageUrl) return;
    wx.previewImage({ urls: [this.data.cpImageUrl], current: this.data.cpImageUrl });
  },
  clearCpImage() {
    this.setData({ cpImageUrl: '' });
  },
  onCpName(e) { this.setData({ cpName: e.detail.value }); },
  onCpSku(e) { this.setData({ cpSku: e.detail.value }); },
  onCpCategory(e) { this.setData({ cpCategory: e.detail.value }); },
  onCpPrice(e) { this.setData({ cpPrice: e.detail.value }); },
  onCpStock(e) { this.setData({ cpStock: e.detail.value }); },
  onCpSpec(e) { this.setData({ cpSpec: e.detail.value }); },
  submitCreateProd() {
    if (this.data.cpUploading) {
      wx.showToast({ title: '请等待图片上传完成', icon: 'none' });
      return;
    }
    const { editProdId, cpName, cpSku, cpCategory, cpPrice, cpStock, cpSpec, cpImageUrl } = this.data;
    if (!cpName.trim() || (!editProdId && !cpSku.trim())) {
      wx.showToast({ title: '请填写商品名称与 SKU', icon: 'none' });
      return;
    }
    const selectedListings = this.getSelectedCpListings();
    if (editProdId) {
      app.api('/products/' + editProdId, 'PATCH', {
        name: cpName.trim(),
        category: cpCategory.trim() || '日常护理',
        spec: cpSpec.trim() || '标准规格',
        price: Number(cpPrice) || 0,
        stock: parseInt(cpStock, 10) || 0,
        imageUrl: cpImageUrl || ''
      }, res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message || '保存失败', icon: 'none' });
          return;
        }
        app.api('/products/' + editProdId + '/listings', 'PUT', { listings: selectedListings }, lres => {
          if (lres.code !== 0) {
            wx.showToast({ title: lres.message || '病区上架更新失败', icon: 'none' });
            this.loadAdminProducts();
            return;
          }
          wx.showToast({ title: '商品与病区已更新', icon: 'success' });
          this.setData({ showCreateProd: false, editProdId: '' });
          this.loadAdminProducts();
        });
      });
      return;
    }
    app.api('/products', 'POST', {
      name: cpName.trim(),
      sku: cpSku.trim(),
      category: cpCategory.trim() || '日常护理',
      spec: cpSpec.trim() || '标准规格',
      price: Number(cpPrice) || 0,
      stock: parseInt(cpStock, 10) || 0,
      imageUrl: cpImageUrl || '',
      deliveryModes: ['bed', 'pickup'],
      listings: selectedListings
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '新增失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '商品已新增', icon: 'success' });
      this.setData({ showCreateProd: false });
      this.loadAdminProducts();
    });
  },

  filterAdminOrders(list, kw, st) {
    const q = String(kw !== undefined ? kw : this.data.orderKeyword || '').trim().toLowerCase();
    const f = st !== undefined ? st : this.data.adminOrderFilter || 'all';
    return (list || this.data.adminOrders || []).filter(o => {
      if (f !== 'all' && o.status !== f) return false;
      if (q && !(String(o.id || '').toLowerCase().includes(q) || String(o.patientName || '').toLowerCase().includes(q) || String(o.bedNo || '').toLowerCase().includes(q) || String(o.contactPhone || '').includes(q))) {
        return false;
      }
      return true;
    });
  },

  onOrderKeyword(e) {
    const kw = e.detail.value;
    this.setData({ orderKeyword: kw, filteredAdminOrders: this.filterAdminOrders(this.data.adminOrders, kw, this.data.adminOrderFilter) });
  },

  setAdminOrderFilter(e) {
    const st = e.currentTarget.dataset.st || 'all';
    this.setData({ adminOrderFilter: st, filteredAdminOrders: this.filterAdminOrders(this.data.adminOrders, this.data.orderKeyword, st) });
  },

  loadAdminOrders() {
    app.api('/orders', 'GET', {}, res => {
      if (res.code === 0) {
        const list = (res.data || []).map(decorateOrder);
        this.setData({
          adminOrders: list,
          filteredAdminOrders: this.filterAdminOrders(list, this.data.orderKeyword, this.data.adminOrderFilter)
        });
      }
    });
    app.api('/riders', 'GET', {}, res => {
      if (res.code === 0) this.setData({ riders: res.data || [] });
    });
  },

  autoAssignRider(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/orders/' + id + '/auto-assign', 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '智能派单失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已智能派单：' + ((res.data && res.data.riderName) || '成功'), icon: 'success' });
      this.loadAdminOrders();
    });
  },

  reportOrderException(e) {
    const id = e.currentTarget.dataset.id;
    const opts = [
      { label: '配送超时 / 联系不上患者', type: 'overdue' },
      { label: '商品缺货需协调', type: 'out_of_stock' },
      { label: '商品错发需更换', type: 'wrong_item' },
      { label: '包装或商品破损', type: 'damaged' },
      { label: '商品丢件需核实', type: 'lost' }
    ];
    wx.showActionSheet({
      itemList: opts.map(o => o.label),
      success: r => {
        const chosen = opts[r.tapIndex];
        app.api('/order-exceptions', 'POST', { orderId: id, exceptionType: chosen.type, note: chosen.label }, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '上报失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '异常工单已上报', icon: 'success' });
        });
      }
    });
  },

  switchAfterSalesTab(e) {
    const sub = e.currentTarget.dataset.sub || 'returns';
    this.setData({ afterSalesTab: sub });
    this.loadAfterSalesTab(sub);
  },

  loadAfterSalesTab(sub) {
    const cur = sub || this.data.afterSalesTab || 'returns';
    if (cur === 'returns') this.loadAdminReturns();
    else if (cur === 'invoices') this.loadAdminInvoices();
    else if (cur === 'reviews') this.loadAdminReviews();
  },

  loadAdminReturns() {
    app.api('/returns', 'GET', {}, res => {
      if (res.code === 0) this.setData({ adminReturns: (res.data || []).map(decorateReturn) });
    });
  },

  loadAdminInvoices() {
    app.api('/after-sales/invoices', 'GET', {}, res => {
      if (res.code !== 0) return;
      const stMap = { pending: '待开具', issued: '已开具', rejected: '已驳回' };
      const clsMap = { pending: 'amber', issued: 'emerald', rejected: 'rose' };
      this.setData({
        adminInvoices: (res.data || []).map(inv => Object.assign({}, inv, {
          statusLabel: stMap[inv.status] || inv.status,
          statusCls: clsMap[inv.status] || 'slate',
          amountText: Number(inv.amount || 0).toFixed(2)
        }))
      });
    });
  },

  openHandleInvoice(e) {
    const id = e.currentTarget.dataset.id;
    const inv = this.data.adminInvoices.find(x => x.id === id);
    if (!inv) return;
    this.setData({
      handleInvTarget: inv,
      handleInvNo: inv.invoiceNo || '',
      handleInvUrl: inv.invoiceUrl || '',
      handleInvNote: inv.handleNote || ''
    });
  },
  closeHandleInvoice() { this.setData({ handleInvTarget: null }); },
  onHandleInvNo(e) { this.setData({ handleInvNo: e.detail.value }); },
  onHandleInvUrl(e) { this.setData({ handleInvUrl: e.detail.value }); },
  onHandleInvNote(e) { this.setData({ handleInvNote: e.detail.value }); },
  submitHandleInvoice(e) {
    const action = e.currentTarget.dataset.act;
    const inv = this.data.handleInvTarget;
    if (!inv) return;
    if (action === 'issue' && !this.data.handleInvNo.trim()) {
      wx.showToast({ title: '请填写电子发票号码', icon: 'none' });
      return;
    }
    if (action === 'reject' && !this.data.handleInvNote.trim()) {
      wx.showToast({ title: '请填写驳回原因', icon: 'none' });
      return;
    }
    app.api('/after-sales/invoices/' + inv.id + '/handle', 'POST', {
      action,
      invoiceNo: this.data.handleInvNo.trim(),
      invoiceUrl: this.data.handleInvUrl.trim(),
      handleNote: this.data.handleInvNote.trim()
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '处理失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: action === 'issue' ? '发票已开具' : '已驳回申请', icon: 'success' });
      this.setData({ handleInvTarget: null });
      this.loadAdminInvoices();
    });
  },

  loadAdminReviews() {
    app.api('/after-sales/reviews', 'GET', {}, res => {
      if (res.code === 0) this.setData({ adminReviews: res.data || [] });
    });
  },

  openReplyReview(e) {
    const id = e.currentTarget.dataset.id;
    const rev = this.data.adminReviews.find(x => x.id === id);
    if (!rev) return;
    this.setData({ replyRevTarget: rev, replyRevText: rev.reply || '' });
  },
  closeReplyReview() { this.setData({ replyRevTarget: null }); },
  onReplyRevText(e) { this.setData({ replyRevText: e.detail.value }); },
  submitReplyReview() {
    const rev = this.data.replyRevTarget;
    if (!rev || !this.data.replyRevText.trim()) {
      wx.showToast({ title: '请填写回复内容', icon: 'none' });
      return;
    }
    app.api('/after-sales/reviews/' + rev.id + '/reply', 'POST', { reply: this.data.replyRevText.trim() }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '回复失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已提交商家回复', icon: 'success' });
      this.setData({ replyRevTarget: null });
      this.loadAdminReviews();
    });
  },

  toggleReviewVisible(e) {
    const id = e.currentTarget.dataset.id;
    const rev = this.data.adminReviews.find(x => x.id === id);
    if (!rev) return;
    const nextStatus = rev.status === 'hidden' ? 'published' : 'hidden';
    app.api('/after-sales/reviews/' + id + '/reply', 'POST', { status: nextStatus }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '操作失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: nextStatus === 'hidden' ? '已隐藏评价' : '已恢复展示', icon: 'success' });
      this.loadAdminReviews();
    });
  },

  openMorePanel(e) {
    const panel = e.currentTarget.dataset.panel;
    this.setData({ morePanel: panel });
    this.loadMorePanelData(panel);
  },

  backMoreHub() {
    this.setData({ morePanel: '' });
  },

  loadMorePanelData(panel) {
    if (panel === 'riders') {
      app.api('/riders/manage', 'GET', {}, res => {
        if (res.code === 0) this.setData({ adminRidersManage: res.data || [] });
      });
      const excMap = { out_of_stock: '缺货', wrong_item: '错发', damaged: '破损', lost: '丢件', overdue: '超时' };
      app.api('/order-exceptions', 'GET', {}, res => {
        if (res.code === 0) {
          const rows = (res.data || []).map(x => Object.assign({}, x, { typeLabel: excMap[x.exceptionType] || x.exceptionType || '异常' }));
          this.setData({ adminExceptions: rows });
        }
      });
    } else if (panel === 'announcements') {
      app.api('/announcements', 'GET', {}, res => {
        if (res.code === 0) this.setData({ adminAnnouncements: res.data || [] });
      });
    } else if (panel === 'coupons') {
      app.api('/coupons', 'GET', {}, res => {
        if (res.code === 0) this.setData({ adminCoupons: res.data || [] });
      });
    } else if (panel === 'service') {
      app.api('/service/orders', 'GET', {}, res => {
        if (res.code === 0) this.setData({ adminServiceOrders: (res.data || []).map(decorateOrder) });
      });
    } else if (panel === 'staff') {
      const roleMap = { platform_admin: '系统总管理员', hospital_admin: '医院管理员', ops_admin: '运营管理员', rider: '配送员' };
      app.api('/staff', 'GET', {}, res => {
        if (res.code === 0) {
          const rows = (res.data || []).map(x => Object.assign({}, x, { roleLabel: roleMap[x.role] || x.role }));
          this.setData({ adminStaffList: rows });
        }
      });
    } else if (panel === 'audit') {
      app.api('/audit-logs', 'GET', {}, res => {
        if (res.code === 0) this.setData({ adminAuditLogs: (res.data || []).slice(0, 60) });
      });
    }
  },

  openCreateAnn() { this.setData({ showCreateAnn: true, annTitle: '', annContent: '', annLevel: 'normal' }); },
  closeCreateAnn() { this.setData({ showCreateAnn: false }); },
  onAnnTitle(e) { this.setData({ annTitle: e.detail.value }); },
  onAnnContent(e) { this.setData({ annContent: e.detail.value }); },
  onAnnLevel(e) { this.setData({ annLevel: e.currentTarget.dataset.lv }); },
  submitCreateAnn() {
    if (!this.data.annTitle.trim() || !this.data.annContent.trim()) {
      wx.showToast({ title: '请填写公告标题与内容', icon: 'none' });
      return;
    }
    app.api('/announcements', 'POST', {
      title: this.data.annTitle.trim(),
      content: this.data.annContent.trim(),
      level: this.data.annLevel,
      status: 'active'
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '发布失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '公告已发布', icon: 'success' });
      this.setData({ showCreateAnn: false });
      this.loadMorePanelData('announcements');
    });
  },

  deleteAnn(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/announcements/' + id, 'DELETE', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '删除失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已删除公告', icon: 'success' });
      this.loadMorePanelData('announcements');
    });
  },

  resolveException(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/order-exceptions/' + id, 'PATCH', { status: 'resolved' }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '结案失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '异常工单已结案', icon: 'success' });
      this.loadMorePanelData('riders');
    });
  },

  openCreateCoupon() {
    this.setData({ showCreateCoupon: true, ccName: '', ccType: 'full_reduce', ccThreshold: '50', ccAmount: '8', ccTotal: '100', ccValidTo: '' });
  },
  closeCreateCoupon() { this.setData({ showCreateCoupon: false }); },
  onCcName(e) { this.setData({ ccName: e.detail.value }); },
  onCcType(e) { this.setData({ ccType: e.currentTarget.dataset.t }); },
  onCcThreshold(e) { this.setData({ ccThreshold: e.detail.value }); },
  onCcAmount(e) { this.setData({ ccAmount: e.detail.value }); },
  onCcTotal(e) { this.setData({ ccTotal: e.detail.value }); },
  onCcValidTo(e) { this.setData({ ccValidTo: e.detail.value }); },
  submitCreateCoupon() {
    const { ccName, ccType, ccThreshold, ccAmount, ccTotal, ccValidTo } = this.data;
    if (!ccName.trim()) {
      wx.showToast({ title: '请填写优惠券名称', icon: 'none' });
      return;
    }
    app.api('/coupons', 'POST', {
      name: ccName.trim(),
      type: ccType,
      threshold: Number(ccThreshold) || 0,
      amount: Number(ccAmount) || 0,
      total: parseInt(ccTotal, 10) || 100,
      validTo: ccValidTo.trim()
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '创建失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '优惠券已创建', icon: 'success' });
      this.setData({ showCreateCoupon: false });
      this.loadMorePanelData('coupons');
    });
  },

  activateServiceOrder(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/service/orders/' + id + '/activate', 'POST', {}, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '开通失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '服务包已开通', icon: 'success' });
      this.loadMorePanelData('service');
    });
  },

  openCreateStaff() {
    this.setData({ showCreateStaff: true, csName: '', csPhone: '', csRole: 'rider' });
  },
  closeCreateStaff() { this.setData({ showCreateStaff: false }); },
  onCsName(e) { this.setData({ csName: e.detail.value }); },
  onCsPhone(e) { this.setData({ csPhone: e.detail.value }); },
  onCsRole(e) { this.setData({ csRole: e.currentTarget.dataset.r }); },
  submitCreateStaff() {
    const { csName, csPhone, csRole } = this.data;
    if (!csName.trim() || !/^1\d{10}$/.test(csPhone.trim())) {
      wx.showToast({ title: '请填写姓名与11位手机号', icon: 'none' });
      return;
    }
    app.api('/staff', 'POST', { name: csName.trim(), phone: csPhone.trim(), role: csRole }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '添加失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '工作人员已添加', icon: 'success' });
      this.setData({ showCreateStaff: false });
      this.loadMorePanelData('staff');
    });
  },

  toggleStaffStatus(e) {
    const id = e.currentTarget.dataset.id;
    const cur = (this.data.adminStaffList || []).find(s => s.id === id);
    if (!cur) return;
    const next = cur.status === 'active' ? 'disabled' : 'active';
    app.api('/staff/' + id + '/status', 'PATCH', { status: next }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '操作失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: next === 'active' ? '账号已启用' : '账号已停用', icon: 'success' });
      this.loadMorePanelData('staff');
    });
  },

  toggleCouponStatus(e) {
    const id = e.currentTarget.dataset.id;
    const cur = this.data.adminCoupons.find(c => c.id === id);
    if (!cur) return;
    const next = cur.status === 'active' ? 'inactive' : 'active';
    app.api('/coupons/' + id, 'PATCH', { status: next }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '操作失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: next === 'active' ? '优惠券已启用' : '优惠券已停用', icon: 'success' });
      this.loadMorePanelData('coupons');
    });
  },

  assignRider(e) {
    const id = e.currentTarget.dataset.id;
    const riders = this.data.riders;
    if (!riders.length) {
      wx.showToast({ title: '暂无可用配送员', icon: 'none' });
      return;
    }
    wx.showActionSheet({
      itemList: riders.map(r => r.name + '（' + r.phone + '）'),
      success: r => {
        const rider = riders[r.tapIndex];
        app.api('/orders/' + id + '/assign', 'POST', { riderId: rider.id }, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message, icon: 'none' });
            return;
          }
          wx.showToast({ title: '已指派给 ' + rider.name, icon: 'success' });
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
      wx.showToast({ title: '配货单已发送打印', icon: 'success' });
      this.loadAdminOrders();
    });
  },

  returnAction(e) {
    const { id, act } = e.currentTarget.dataset;
    const submit = payload => {
      app.api('/returns/' + id + '/' + act, 'POST', payload, res => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        wx.showToast({ title: '操作成功', icon: 'success' });
        this.loadAdminReturns();
      });
    };
    if (act === 'approve' || act === 'reject') {
      const isApprove = act === 'approve';
      wx.showModal({
        title: isApprove ? '审批同意退货退款' : '驳回退货申请',
        editable: true,
        placeholderText: isApprove ? '请输入退款审核原因（必填）' : '请输入驳回原因',
        success: r => {
          if (!r.confirm) return;
          const note = String(r.content || '').trim() || (isApprove ? '核实符合售后条件，同意退货退款' : '经核实不符合退货条件');
          submit(isApprove ? { approveReason: note } : { rejectReason: note });
        }
      });
      return;
    }
    submit({});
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
    const p = this.data.restockTarget;
    if (!p) return;
    const qty = parseInt(this.data.restockQty, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      wx.showToast({ title: '请输入正整数数量', icon: 'none' });
      return;
    }
    const fallbackCampusId = this.data.dashCampusId || (p.listings && p.listings[0] && p.listings[0].campusId) || ((this.data.dashCampuses || [])[0] && this.data.dashCampuses[0].id) || '';
    app.api('/products/' + p.id + '/restock', 'POST', { qty, note: this.data.restockNote, campusId: fallbackCampusId }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '入库成功', icon: 'success' });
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
    app.api('/tenant/delivery-fee', 'PATCH', { baseFee: Number(this.data.feeBase), freeThreshold: Number(this.data.feeFree) }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '配送费规则已保存', icon: 'success' });
    });
  },
  onFeeExpress(e) {
    this.setData({ feeExpress: e.detail.value });
  },
  onFeeExpressFree(e) {
    this.setData({ feeExpressFree: e.detail.value });
  },
  saveExpressFee() {
    app.api('/tenant/delivery-fee', 'PATCH', {
      expressFee: Number(this.data.feeExpress),
      expressFreeThreshold: Number(this.data.feeExpressFree)
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '快递费规则已保存', icon: 'success' });
      this.refreshTenantCampuses();
    });
  },

  refreshTenantCampuses() {
    app.api('/tenant/config', 'GET', {}, res => {
      if (res.code !== 0 || !res.data) return;
      const camps = res.data.campuses || [];
      const opts = [{ id: '', name: '全部院区' }].concat(camps.map(c => ({ id: c.id, name: c.name })));
      this.setData({
        config: res.data,
        campuses: camps,
        dashCampusOptions: opts,
        feeBase: String(res.data.baseFee !== undefined ? res.data.baseFee : this.data.feeBase),
        feeFree: String(res.data.freeThreshold !== undefined ? res.data.freeThreshold : this.data.feeFree),
        feeExpress: String(res.data.expressFee !== undefined ? res.data.expressFee : this.data.feeExpress),
        feeExpressFree: String(res.data.expressFreeThreshold !== undefined ? res.data.expressFreeThreshold : this.data.feeExpressFree)
      });
    });
  },

  openAddCampus() {
    this.setData({ showAddCampus: true, acName: '', acAddress: '', acMinOrder: '0' });
  },
  closeAddCampus() { this.setData({ showAddCampus: false }); },
  onAcName(e) { this.setData({ acName: e.detail.value }); },
  onAcAddress(e) { this.setData({ acAddress: e.detail.value }); },
  onAcMinOrder(e) { this.setData({ acMinOrder: e.detail.value }); },
  submitAddCampus() {
    const name = String(this.data.acName || '').trim();
    if (!name) {
      wx.showToast({ title: '请填写院区名称', icon: 'none' });
      return;
    }
    app.api('/tenant/campuses', 'POST', {
      name,
      address: String(this.data.acAddress || '').trim(),
      minOrderAmount: Number(this.data.acMinOrder) || 0
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '新增失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '院区已新增', icon: 'success' });
      this.setData({ showAddCampus: false });
      this.refreshTenantCampuses();
    });
  },

  editCampusMinOrder(e) {
    const cid = e.currentTarget.dataset.cid;
    const c = (this.data.campuses || []).find(x => x.id === cid);
    if (!c) return;
    wx.showModal({
      title: '修改起送金额 · ' + c.name,
      editable: true,
      content: String(c.minOrderAmount || 0),
      placeholderText: '请输入起送金额（元，0 表示不限）',
      success: r => {
        if (!r.confirm) return;
        const val = Number(String(r.content || '').trim());
        if (!Number.isFinite(val) || val < 0) {
          wx.showToast({ title: '起送金额必须为非负数字', icon: 'none' });
          return;
        }
        app.api('/tenant/campuses/' + cid + '/min-order', 'PATCH', { minOrderAmount: val }, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '修改失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '起送金额已更新', icon: 'success' });
          this.refreshTenantCampuses();
        });
      }
    });
  },

  deleteCampus(e) {
    const cid = e.currentTarget.dataset.cid;
    const c = (this.data.campuses || []).find(x => x.id === cid);
    if (!c) return;
    wx.showModal({
      title: '删除院区',
      content: '确定删除院区「' + c.name + '」及其下病区吗？若存在历史订单将无法删除。',
      confirmColor: '#dc2626',
      success: r => {
        if (!r.confirm) return;
        app.api('/tenant/campuses/' + cid, 'DELETE', {}, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '删除失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '院区已删除', icon: 'success' });
          this.refreshTenantCampuses();
        });
      }
    });
  },

  openAddDept(e) {
    const cid = e.currentTarget.dataset.cid;
    const c = (this.data.campuses || []).find(x => x.id === cid);
    if (!c) return;
    wx.showModal({
      title: '新增病区 · ' + c.name,
      editable: true,
      placeholderText: '请输入病区/科室名称（如：骨科三病区）',
      success: r => {
        if (!r.confirm) return;
        const name = String(r.content || '').trim();
        if (!name) {
          wx.showToast({ title: '请填写病区名称', icon: 'none' });
          return;
        }
        app.api('/tenant/departments', 'POST', { campusId: cid, name }, res => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '新增失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '病区已新增', icon: 'success' });
          this.refreshTenantCampuses();
        });
      }
    });
  },

  openEditDept(e) {
    if (this.data.role !== 'platform_admin' && this.data.role !== 'hospital_admin') return;
    const { cid, did } = e.currentTarget.dataset;
    const c = (this.data.campuses || []).find(x => x.id === cid);
    const d = c && (c.departments || []).find(x => x.id === did);
    if (!d) return;
    this.setData({
      editDeptTarget: d,
      edBuilding: d.building || '',
      edFloor: d.floor || '',
      edNursePhone: d.nursePhone || '',
      edBedCount: d.bedCount ? String(d.bedCount) : '',
      edDeliveryWindow: d.deliveryWindow || '',
      edDeliveryNotice: d.deliveryNotice || '',
      edIsIcu: !!d.isIcu,
      edIsIsolation: !!d.isIsolation,
      edNeedNurse: !!d.needNurseCollect,
      edStatus: d.status === 'disabled' ? 'disabled' : 'active'
    });
  },
  closeEditDept() { this.setData({ editDeptTarget: null }); },
  onEdBuilding(e) { this.setData({ edBuilding: e.detail.value }); },
  onEdFloor(e) { this.setData({ edFloor: e.detail.value }); },
  onEdNursePhone(e) { this.setData({ edNursePhone: e.detail.value }); },
  onEdBedCount(e) { this.setData({ edBedCount: e.detail.value }); },
  onEdDeliveryWindow(e) { this.setData({ edDeliveryWindow: e.detail.value }); },
  onEdDeliveryNotice(e) { this.setData({ edDeliveryNotice: e.detail.value }); },
  toggleEdFlag(e) {
    const k = e.currentTarget.dataset.k;
    if (!k) return;
    this.setData({ [k]: !this.data[k] });
  },
  onEdStatus(e) { this.setData({ edStatus: e.currentTarget.dataset.st }); },
  submitEditDept() {
    const d = this.data.editDeptTarget;
    if (!d) return;
    app.api('/tenant/departments/' + d.id, 'PATCH', {
      building: String(this.data.edBuilding || '').trim(),
      floor: String(this.data.edFloor || '').trim(),
      nursePhone: String(this.data.edNursePhone || '').trim(),
      bedCount: parseInt(this.data.edBedCount, 10) || 0,
      deliveryWindow: String(this.data.edDeliveryWindow || '').trim(),
      deliveryNotice: String(this.data.edDeliveryNotice || '').trim(),
      isIcu: !!this.data.edIsIcu,
      isIsolation: !!this.data.edIsIsolation,
      needNurseCollect: !!this.data.edNeedNurse,
      status: this.data.edStatus
    }, res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '保存失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '病区配置已保存', icon: 'success' });
      this.setData({ editDeptTarget: null });
      this.refreshTenantCampuses();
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
