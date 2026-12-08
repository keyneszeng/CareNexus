const app = getApp();

const DEMO_STAFF = [
  { role: '医院管理员', phone: '13910001001' },
  { role: '运营管理员', phone: '13910001002' },
  { role: '配送员', phone: '13910002001' },
  { role: '系统总管理员', phone: '13800000001' }
];

Page({
  data: {
    mode: 'patient',
    phone: '',
    name: '',
    password: '',
    err: '',
    busy: false,
    demoStaff: DEMO_STAFF,
    brand: '',
    fontScale: 1
  },

  onShow() {
    const cfg = app.globalData.config;
    this.setData({ brand: cfg ? cfg.brand : '', fontScale: app.globalData.fontScale || 1 });
  },

  switchMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode, err: '' });
  },

  onPhone(e) {
    this.setData({ phone: e.detail.value });
  },
  onName(e) {
    this.setData({ name: e.detail.value });
  },
  onPassword(e) {
    this.setData({ password: e.detail.value });
  },

  fillDemo(e) {
    this.setData({ mode: 'staff', phone: e.currentTarget.dataset.phone, password: '123456', err: '' });
  },

  // 微信授权登录（昵称 + 定位 → 后端换 openid 并匹配院区）
  wxLogin() {
    if (this.data.busy) return;
    this.setData({ busy: true, err: '' });
    app.wxLogin((ok, data) => {
      this.setData({ busy: false });
      if (!ok) {
        this.setData({ err: typeof data === 'string' ? data : '微信登录失败' });
        return;
      }
      wx.reLaunch({ url: '/pages/workbench/workbench' });
    });
  },

  submit() {
    const { mode, phone, name, password } = this.data;
    if (!/^1\d{10}$/.test(phone)) {
      this.setData({ err: '请输入正确的 11 位手机号' });
      return;
    }
    if (mode === 'patient' && !name.trim()) {
      this.setData({ err: '请输入姓名' });
      return;
    }
    if (mode === 'staff' && !password) {
      this.setData({ err: '请输入密码' });
      return;
    }
    this.setData({ busy: true, err: '' });

    const done = (ok, msg) => {
      this.setData({ busy: false });
      if (!ok) {
        this.setData({ err: msg || '登录失败' });
        return;
      }
      wx.reLaunch({ url: '/pages/workbench/workbench' });
    };

    if (mode === 'patient') app.loginPatient(phone, name.trim(), done);
    else app.loginStaff(phone, password, done);
  }
});
