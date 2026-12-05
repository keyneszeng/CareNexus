const app = getApp();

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
    { k: 'mall', n: '病区商城' },
    { k: 'cart', n: '购物车' },
    { k: 'orders', n: '我的订单' },
    { k: 'me', n: '我的' }
  ],
  rider: [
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
    modeText: o.deliveryMode === 'pickup' ? '到店自取' : '配送到病区',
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
    user: null, role: '', roleName: '', config: null, tabs: [], tab: '', loading: true,
    matchedCampus: null, patientProfile: null,
    campuses: [], campusIdx: 0, departments: [], deptIdx: 0,
    products: [], cart: [], cartCount: 0, cartSubtotal: '0.00',
    myOrders: [], myReturns: [],
    showNotice: false, showCheckout: false,
    ckPatient: '', ckPhone: '', ckBed: '', ckMode: 'delivery', ckFee: '0.00', ckTotal: '0.00',
    showReturn: false, retOrder: null, retIdx: 0, retQty: 1, retReason: '', retFee: false,
    tasks: [], summaryPeriod: 'today', sumTotal: 0, sumDone: 0, sumPending: 0, sumItems: 0, sumOrders: [],
    dash: null, adminProducts: [], adminOrders: [], adminReturns: [], statusFilter: 'all', riders: [],
    restockTarget: null, restockQty: '20', restockNote: '',
    feeBase: '', feeFree: '',
    oldPwd: '', newPwd: '', confirmPwd: '', sms: '', demoCode: '', countdown: 0
  },

  onShow() {
    this.init();
  },

  init() {
    const g = app.globalData;
    if (!g.token || !g.user) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    const role = g.user.role;
    const group = role === 'user' ? 'user' : role === 'rider' ? 'rider' : 'admin';
    const tabs = TABS[group];
    this.setData({
      user: g.user, role, roleName: ROLE_NAME[role] || role, tabs,
      tab: this.data.tab && tabs.some(t => t.k === this.data.tab) ? this.data.tab : tabs[0].k,
      ckPatient: g.user.role === 'user' ? g.user.name : '', ckPhone: g.user.phone || ''
    });
    // 患者：加载首次下单时沉淀的档案，结算表单自动带出
    if (group === 'user') {
      app.api('/mp/profile', 'GET', {}, res => {
        if (res.code !== 0) return;
        const p = res.data;
        this.setData({
          patientProfile: p,
          ckPatient: p.name || this.data.user.name || '',
          ckPhone: p.phone || '',
          ckBed: p.bedNo || ''
        });
      });
    }
    app.api('/tenant/config', 'GET', {}, res => {
      if (res.code !== 0) { this.setData({ loading: false }); return; }
      const cfg = res.data;
      const campuses = cfg.campuses || [];
      // 默认选中微信登录时按定位匹配到的院区（globalData 与 storage 双兜底）
      const matched = app.globalData.matchedCampus || wx.getStorageSync('mall_matched') || null;
      let campusIdx = 0;
      if (matched && matched.id) {
        const i = campuses.findIndex(c => c.id === matched.id);
        if (i >= 0) campusIdx = i;
      }
      const departments = campuses[campusIdx] ? campuses[campusIdx].departments : [];
      this.setData({
        config: cfg, campuses, campusIdx, departments, deptIdx: 0,
        matchedCampus: matched && matched.id ? matched : null,
        feeBase: String(cfg.baseFee), feeFree: String(cfg.freeThreshold),
        loading: false
      });
      if (group === 'user' && cfg.notice && cfg.notice.enabled && !wx.getStorageSync('notice_' + cfg.id)) {
        this.setData({ showNotice: true });
      }
      this.loadTab(this.data.tab);
    });
  },

  loadTab(tab) {
    const role = this.data.role;
    if (role === 'user') {
      if (tab === 'mall') this.loadProducts();
      if (tab === 'orders') this.loadMyOrders();
    } else if (role === 'rider') {
      if (tab === 'tasks' || tab === 'summary') this.loadTasks();
    } else {
      if (tab === 'dash') this.loadDash();
      if (tab === 'products') this.loadAdminProducts();
      if (tab === 'orders') this.loadAdminOrders();
      if (tab === 'returns') this.loadAdminReturns();
    }
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.k;
    this.setData({ tab });
    this.loadTab(tab);
  },

  // ================= 患者端 =================
  onCampus(e) {
    const idx = Number(e.detail.value);
    const campus = this.data.campuses[idx];
    this.setData({ campusIdx: idx, departments: campus ? campus.departments : [], deptIdx: 0, cart: [], cartCount: 0, cartSubtotal: '0.00' });
    this.loadProducts();
  },

  onDept(e) {
    this.setData({ deptIdx: Number(e.detail.value), cart: [], cartCount: 0, cartSubtotal: '0.00' });
    this.loadProducts();
  },

  loadProducts() {
    const dept = this.data.departments[this.data.deptIdx];
    if (!dept) { this.setData({ products: [] }); return; }
    app.api('/mp/products?appid=' + app.globalData.appid + '&departmentId=' + dept.id, 'GET', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      const cart = this.data.cart;
      const list = (res.data.products || []).map(p => {
        const inCart = cart.find(c => c.productId === p.id);
        return Object.assign({}, p, { priceText: Number(p.price).toFixed(2), qty: inCart ? inCart.qty : 0 });
      });
      this.setData({ products: list });
    });
  },

  changeQty(e) {
    const { id, delta } = e.currentTarget.dataset;
    const p = this.data.products.find(x => x.id === id);
    if (!p) return;
    const next = p.qty + Number(delta);
    if (next > p.stock) { wx.showToast({ title: '库存仅剩 ' + p.stock + ' 件', icon: 'none' }); return; }
    const products = this.data.products.map(x => x.id === id ? Object.assign({}, x, { qty: Math.max(0, next) }) : x);
    const cart = products.filter(x => x.qty > 0).map(x => ({ productId: x.id, name: x.name, price: x.price, qty: x.qty }));
    this.recalc(products, cart);
  },

  recalc(products, cart) {
    let count = 0, sub = 0;
    cart.forEach(c => { count += c.qty; sub += c.price * c.qty; });
    this.setData({ products, cart, cartCount: count, cartSubtotal: sub.toFixed(2) });
  },

  openCheckout() {
    const cfg = this.data.config;
    const sub = Number(this.data.cartSubtotal);
    const fee = this.data.ckMode === 'pickup' ? 0 : (sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee));
    this.setData({ showCheckout: true, ckFee: fee.toFixed(2), ckTotal: (sub + fee).toFixed(2) });
  },

  closeCheckout() { this.setData({ showCheckout: false }); },

  setMode(e) {
    const mode = e.currentTarget.dataset.mode;
    const cfg = this.data.config;
    const sub = Number(this.data.cartSubtotal);
    const fee = mode === 'pickup' ? 0 : (sub >= Number(cfg.freeThreshold) ? 0 : Number(cfg.baseFee));
    this.setData({ ckMode: mode, ckFee: fee.toFixed(2), ckTotal: (sub + fee).toFixed(2) });
  },

  onCkPatient(e) { this.setData({ ckPatient: e.detail.value }); },
  onCkPhone(e) { this.setData({ ckPhone: e.detail.value }); },
  onCkBed(e) { this.setData({ ckBed: e.detail.value }); },

  submitOrder() {
    const d = this.data;
    const dept = d.departments[d.deptIdx];
    if (!dept) { wx.showToast({ title: '请选择配送病区', icon: 'none' }); return; }
    if (!d.ckPatient.trim()) { wx.showToast({ title: '请填写患者/家属姓名', icon: 'none' }); return; }
    if (!d.ckPhone.trim()) { wx.showToast({ title: '请填写联系电话（配送需要）', icon: 'none' }); return; }
    if (!/^1\d{10}$/.test(d.ckPhone.trim())) { wx.showToast({ title: '联系电话格式不正确', icon: 'none' }); return; }
    if (!d.ckBed.trim()) { wx.showToast({ title: '请填写床号', icon: 'none' }); return; }
    const items = d.cart.map(c => ({ productId: c.productId, qty: c.qty }));
    if (!items.length) { wx.showToast({ title: '购物车为空', icon: 'none' }); return; }
    app.api('/orders', 'POST', {
      items, patientName: d.ckPatient.trim(), contactPhone: d.ckPhone.trim(),
      bedNo: d.ckBed.trim(), departmentId: dept.id, deliveryMode: d.ckMode
    }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      // 订单已创建（待支付），立即拉起微信支付
      this.setData({
        showCheckout: false, cart: [], cartCount: 0, cartSubtotal: '0.00',
        patientProfile: Object.assign({}, this.data.patientProfile, {
          name: d.ckPatient.trim(),
          phone: d.ckPhone.trim(),
          bedNo: d.ckBed.trim(),
          departmentId: dept.id,
          hasProfile: true
        })
      });
      this.loadProducts();
      this.startPay(res.data.id);
    });
  },

  // 拉起微信支付：真实模式 wx.requestPayment；未配置商户凭据时走演示支付
  startPay(orderId) {
    app.api('/orders/' + orderId + '/pay', 'POST', {}, res => {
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
              if (r2.code !== 0) { wx.showToast({ title: r2.message, icon: 'none' }); this.goOrders(); return; }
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
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      const orders = (res.data || []).map(decorateOrder);
      app.api('/returns', 'GET', {}, r2 => {
        const rets = r2.code === 0 ? (r2.data || []).map(decorateReturn) : [];
        this.setData({
          myReturns: rets,
          myOrders: orders.map(o => {
            const mine = rets.find(r => r.orderId === o.id) || null;
            return Object.assign({}, o, {
              returnInfo: mine,
              canReturn: ['delivered', 'completed'].includes(o.status) && !mine
            });
          })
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
      showReturn: true, retOrder: o, retIdx: 0,
      retQty: first ? first.qty : 1, retReason: '', retFee: false
    });
  },

  closeReturn() { this.setData({ showReturn: false }); },
  onRetIdx(e) { this.setData({ retIdx: Number(e.detail.value) }); },
  onRetQty(e) { this.setData({ retQty: Number(e.detail.value) }); },
  onRetReason(e) { this.setData({ retReason: e.detail.value }); },
  onRetFee(e) { this.setData({ retFee: e.detail.value.length > 0 }); },

  submitReturn() {
    const d = this.data;
    const o = d.retOrder;
    const item = o.items[d.retIdx];
    if (!item) return;
    if (!d.retReason.trim()) { wx.showToast({ title: '请填写退货原因', icon: 'none' }); return; }
    if (!Number.isInteger(d.retQty) || d.retQty <= 0 || d.retQty > item.qty) {
      wx.showToast({ title: '退货数量不正确', icon: 'none' }); return;
    }
    app.api('/returns', 'POST', {
      orderId: o.id, productId: item.productId, qty: d.retQty,
      reason: d.retReason.trim(), includeDeliveryFee: d.retFee
    }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '退货申请已提交', icon: 'success' });
      this.setData({ showReturn: false });
      this.loadMyOrders();
    });
  },

  dismissNotice() {
    const cfg = this.data.config;
    if (cfg) wx.setStorageSync('notice_' + cfg.id, true);
    this.setData({ showNotice: false });
  },

  // ================= 配送员 =================
  loadTasks() {
    app.api('/orders', 'GET', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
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
    filtered.forEach(o => (o.items || []).forEach(i => { items += i.qty; }));
    this.setData({
      sumOrders: filtered, sumTotal: filtered.length, sumDone: done,
      sumPending: filtered.length - done, sumItems: items
    });
  },

  today() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  },

  daysAgo(str) {
    if (!str) return 999;
    const t = new Date(str.replace(' ', 'T')).getTime();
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
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '已更新状态', icon: 'success' });
      this.loadTasks();
    });
  },

  // ================= 管理端 =================
  loadDash() {
    app.api('/dashboard', 'GET', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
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
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      this.setData({
        adminProducts: (res.data || []).map(p => Object.assign({}, p, {
          priceText: Number(p.price).toFixed(2), listingCount: (p.listings || []).length
        }))
      });
    });
  },

  loadAdminOrders() {
    app.api('/orders', 'GET', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      this.setData({ adminOrders: (res.data || []).map(decorateOrder) });
    });
    app.api('/riders', 'GET', {}, res => {
      if (res.code === 0) this.setData({ riders: res.data || [] });
    });
  },

  loadAdminReturns() {
    app.api('/returns', 'GET', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      this.setData({ adminReturns: (res.data || []).map(decorateReturn) });
    });
  },

  setStatusFilter(e) {
    this.setData({ statusFilter: e.currentTarget.dataset.s });
  },

  assignRider(e) {
    const id = e.currentTarget.dataset.id;
    const riders = this.data.riders;
    if (!riders.length) { wx.showToast({ title: '本院暂无可用配送员', icon: 'none' }); return; }
    wx.showActionSheet({
      itemList: riders.map(r => r.name + '（' + r.phone + '）'),
      success: r => {
        app.api('/orders/' + id + '/assign', 'POST', { riderId: riders[r.tapIndex].id }, res => {
          if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
          wx.showToast({ title: '已指派', icon: 'success' });
          this.loadAdminOrders();
        });
      }
    });
  },

  printOrder(e) {
    const id = e.currentTarget.dataset.id;
    app.api('/orders/' + id + '/print-and-advance', 'POST', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '已打印并进入配货', icon: 'success' });
      this.loadAdminOrders();
    });
  },

  returnAction(e) {
    const { id, act } = e.currentTarget.dataset;
    app.api('/returns/' + id + '/' + act, 'POST', {}, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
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

  closeRestock() { this.setData({ restockTarget: null }); },
  onRestockQty(e) { this.setData({ restockQty: e.detail.value }); },
  onRestockNote(e) { this.setData({ restockNote: e.detail.value }); },

  submitRestock() {
    const d = this.data;
    const qty = parseInt(d.restockQty, 10);
    if (!Number.isInteger(qty) || qty <= 0) { wx.showToast({ title: '补货数量必须为正整数', icon: 'none' }); return; }
    app.api('/products/' + d.restockTarget.id + '/restock', 'POST', { qty, note: d.restockNote }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '补货成功', icon: 'success' });
      this.setData({ restockTarget: null });
      this.loadAdminProducts();
    });
  },

  onFeeBase(e) { this.setData({ feeBase: e.detail.value }); },
  onFeeFree(e) { this.setData({ feeFree: e.detail.value }); },

  saveFee() {
    const b = Number(this.data.feeBase), f = Number(this.data.feeFree);
    if (!Number.isFinite(b) || b < 0 || !Number.isFinite(f) || f < 0) {
      wx.showToast({ title: '配送费配置必须是非负数字', icon: 'none' }); return;
    }
    app.api('/tenant/delivery-fee', 'PATCH', { baseFee: b, freeThreshold: f }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '配送费规则已保存', icon: 'success' });
      this.init();
    });
  },

  // ================= 我的 / 改密 =================
  onOldPwd(e) { this.setData({ oldPwd: e.detail.value }); },
  onNewPwd(e) { this.setData({ newPwd: e.detail.value }); },
  onConfirmPwd(e) { this.setData({ confirmPwd: e.detail.value }); },
  onSms(e) { this.setData({ sms: e.detail.value }); },

  sendSms() {
    if (this.data.countdown > 0) return;
    app.api('/auth/sms/send', 'POST', { phone: this.data.user.phone }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      this.setData({ demoCode: res.data.demoCode, countdown: 60 });
      wx.showToast({ title: '验证码已发送', icon: 'success' });
      const timer = setInterval(() => {
        const c = this.data.countdown - 1;
        if (c <= 0) { clearInterval(timer); this.setData({ countdown: 0 }); return; }
        this.setData({ countdown: c });
      }, 1000);
    });
  },

  submitPwd() {
    const d = this.data;
    if (!d.oldPwd || !d.newPwd || !d.confirmPwd || !d.sms) {
      wx.showToast({ title: '请完整填写各项', icon: 'none' }); return;
    }
    if (d.newPwd.length < 6) { wx.showToast({ title: '新密码至少 6 位', icon: 'none' }); return; }
    if (d.newPwd !== d.confirmPwd) { wx.showToast({ title: '两次输入不一致', icon: 'none' }); return; }
    app.api('/auth/password', 'POST', {
      oldPassword: d.oldPwd, newPassword: d.newPwd, smsCode: d.sms
    }, res => {
      if (res.code !== 0) { wx.showToast({ title: res.message, icon: 'none' }); return; }
      wx.showToast({ title: '密码修改成功', icon: 'success' });
      this.setData({ oldPwd: '', newPwd: '', confirmPwd: '', sms: '', demoCode: '' });
    });
  },

  logout() {
    app.logout();
    wx.reLaunch({ url: '/pages/login/login' });
  }
});
