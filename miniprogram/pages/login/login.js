const app = getApp();

// 演示账号快捷入口：默认关闭，正式版本不展示任何测试账号。
// 仅本地演示时可临时改为 true。
const SHOW_DEMO_ACCOUNTS = false;

const DEMO_ACCOUNTS = [
  { role: '普通用户', phone: '13888886666', isStaff: false },
  { role: '配送员', phone: '13910002001', isStaff: true },
  { role: '运营管理员', phone: '13910001002', isStaff: true },
  { role: '医院管理员', phone: '13910001001', isStaff: true },
  { role: '系统总管理员', phone: '13800000001', isStaff: true }
];

Page({
  data: {
    authMethod: 'sms', // 'sms' 手机号验证码（统一认证） | 'pwd' 工作人员密码
    phone: '',
    smsCode: '',
    password: '',
    demoCode: '',
    countdown: 0,
    err: '',
    busy: false,
    demoAccounts: SHOW_DEMO_ACCOUNTS ? DEMO_ACCOUNTS : [],
    brand: '',
    fontScale: 1
  },

  onShow() {
    const cfg = app.globalData.config;
    this.setData({ brand: cfg ? cfg.brand : '', fontScale: app.globalData.fontScale || 1 });
  },

  onUnload() {
    if (this._timer) clearInterval(this._timer);
  },

  switchAuthMethod(e) {
    this.setData({ authMethod: e.currentTarget.dataset.method, err: '' });
  },

  onPhone(e) {
    this.setData({ phone: e.detail.value.trim(), err: '' });
  },
  onSmsCode(e) {
    this.setData({ smsCode: e.detail.value.trim(), err: '' });
  },
  onPassword(e) {
    this.setData({ password: e.detail.value, err: '' });
  },

  sendSms() {
    const phone = this.data.phone;
    if (!/^1\d{10}$/.test(phone)) {
      this.setData({ err: '请先输入正确的 11 位手机号' });
      return;
    }
    if (this.data.countdown > 0) return;
    this.setData({ err: '' });
    app.sendLoginSms(phone, (ok, data) => {
      if (!ok) {
        this.setData({ err: typeof data === 'string' ? data : '验证码发送失败' });
        return;
      }
      const code = data && data.demoCode ? String(data.demoCode) : '';
      this.setData({
        demoCode: code,
        smsCode: code || this.data.smsCode,
        countdown: 60
      });
      if (this._timer) clearInterval(this._timer);
      this._timer = setInterval(() => {
        const next = this.data.countdown - 1;
        if (next <= 0) {
          clearInterval(this._timer);
          this.setData({ countdown: 0 });
        } else {
          this.setData({ countdown: next });
        }
      }, 1000);
      wx.showToast({ title: code ? '验证码已发送（演练 ' + code + '）' : '验证码已发送', icon: 'none' });
    });
  },

  // 微信手机号一键认证（真机返回 e.detail.code，由服务端换取真实手机号并自动识别角色）
  onWechatPhone(e) {
    if (this.data.busy) return;
    const code = e && e.detail && e.detail.code;
    if (!code) {
      this.setData({ err: '未获取微信手机号授权，您可使用下方手机号验证码登录' });
      return;
    }
    this.setData({ busy: true, err: '' });
    app.loginByPhone({ wxPhoneCode: code, phone: this.data.phone }, (ok, res) => {
      this.setData({ busy: false });
      if (!ok) {
        this.setData({ err: typeof res === 'string' ? res : '微信手机号认证失败，请改用短信验证码' });
        return;
      }
      wx.reLaunch({ url: '/pages/workbench/workbench' });
    });
  },

  fillDemo(e) {
    const phone = e.currentTarget.dataset.phone;
    const isStaff = e.currentTarget.dataset.staff === '1';
    if (isStaff && this.data.authMethod === 'pwd') {
      this.setData({ phone, password: '123456', err: '' });
    } else {
      this.setData({ phone, authMethod: 'sms', err: '' });
      this.sendSms();
    }
  },

  submit() {
    const { authMethod, phone, smsCode, password } = this.data;
    if (!/^1\d{10}$/.test(phone)) {
      this.setData({ err: '请输入正确的 11 位手机号' });
      return;
    }
    if (authMethod === 'sms' && !smsCode) {
      this.setData({ err: '请输入 6 位短信验证码' });
      return;
    }
    if (authMethod === 'pwd' && !password) {
      this.setData({ err: '请输入工作人员登录密码' });
      return;
    }
    this.setData({ busy: true, err: '' });
    const payload = authMethod === 'sms' ? { phone, smsCode } : { phone, password };
    app.loginByPhone(payload, (ok, res) => {
      this.setData({ busy: false });
      if (!ok) {
        this.setData({ err: typeof res === 'string' ? res : '认证失败，请重试' });
        return;
      }
      wx.showToast({
        title: res && res.isStaff ? '已识别工作人员身份' : '手机号认证成功',
        icon: 'success'
      });
      setTimeout(() => {
        wx.reLaunch({ url: '/pages/workbench/workbench' });
      }, 300);
    });
  },

  enterGuest() {
    wx.reLaunch({ url: '/pages/workbench/workbench' });
  }
});
