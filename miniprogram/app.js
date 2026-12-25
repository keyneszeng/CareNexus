// WorkBuddy 发布的应用需要带分享码访问；正式发布换成自己的 HTTPS 域名后可移除
const SHARE_CODE = 'T4ACGK5OAJ';
const withShare = url => url + (url.indexOf('?') === -1 ? '?' : '&') + 'sharecode=' + SHARE_CODE;

App({
  globalData: {
    // 真机调试用固定 HTTPS 应用地址；正式发布需换自己的 HTTPS 域名并在微信后台配置 request 合法域名
    apiBase: 'https://wbapp-vjxq5tu1s2dllhqf2ycywu.apps.workbuddy.host/api/v1',
    // 演示用 AppID → 租户映射；真实 SaaS 由服务端按小程序自身 appid 解析
    appidMap: {
      wxc21090f69a556c5f: 'wx_yixian_demo',
      wx1b39ae238a00c7e5: 'wx_yixian_demo'
    },
    appid: 'wx_yixian_demo',
    token: '',
    user: null,
    tenantId: '',
    config: null,
    matchedCampus: null,
    viewMode: 'mall', // 'mall' 普通用户商城视图 | 'staff' 工作人员工作台视图
    fontScale: 1,
    pendingDoctorCode: ''
  },

  onLaunch(options) {
    const g = this.globalData;
    try {
      const info = wx.getAccountInfoSync();
      const wxAppId = info && info.miniProgram && info.miniProgram.appId;
      if (wxAppId) {
        g.appid = g.appidMap[wxAppId] || wxAppId;
      }
    } catch (e) {}
    g.token = wx.getStorageSync('mall_token') || '';
    g.user = wx.getStorageSync('mall_user') || null;
    g.matchedCampus = wx.getStorageSync('mall_matched') || null;
    g.viewMode = wx.getStorageSync('mall_view_mode') || (g.user && g.user.isStaff ? 'staff' : 'mall');
    const savedScale = Number(wx.getStorageSync('mall_font_scale'));
    g.fontScale = Number.isFinite(savedScale) && savedScale >= 0.85 && savedScale <= 1.6 ? savedScale : 1;
    g.pendingDoctorCode = wx.getStorageSync('mall_pending_doctor_code') || '';
    this.captureReferral(options);
    this.resolveTenant();
  },

  onShow(options) {
    this.captureReferral(options);
    if (this.globalData.token && this.globalData.pendingDoctorCode) {
      this.tryBindDoctorReferral();
    }
  },

  captureReferral(options) {
    const q = (options && options.query) || options || {};
    let raw = q.dr || q.referralCode || '';
    if (!raw && q.scene) {
      try {
        const dec = decodeURIComponent(String(q.scene));
        const m = dec.match(/(?:^|&)dr=([A-Za-z0-9]+)/i);
        raw = m ? m[1] : dec;
      } catch (e) {
        raw = String(q.scene);
      }
    }
    const clean = String(raw || '').trim().replace(/^dr=/i, '').toUpperCase();
    if (clean && /^DR[A-Z0-9]{4,}$/.test(clean)) {
      this.globalData.pendingDoctorCode = clean;
      wx.setStorageSync('mall_pending_doctor_code', clean);
      if (this.globalData.token) this.tryBindDoctorReferral();
    }
  },

  tryBindDoctorReferral() {
    const code = this.globalData.pendingDoctorCode || wx.getStorageSync('mall_pending_doctor_code') || '';
    if (!code || !this.globalData.token || typeof this.api !== 'function') return;
    this.api('/doctors/bind', 'POST', { referralCode: code }, res => {
      if (res && (res.code === 0 || res.code === 400 || res.code === 403 || res.code === 404)) {
        this.globalData.pendingDoctorCode = '';
        wx.removeStorageSync('mall_pending_doctor_code');
      }
    });
  },

  setFontScale(scale) {
    const n = Number(scale);
    const next = Number.isFinite(n) && n >= 0.85 && n <= 1.6 ? n : 1;
    this.globalData.fontScale = next;
    wx.setStorageSync('mall_font_scale', next);
    return next;
  },

  setViewMode(mode) {
    const next = mode === 'staff' ? 'staff' : 'mall';
    this.globalData.viewMode = next;
    wx.setStorageSync('mall_view_mode', next);
    return next;
  },

  resolveTenant(cb) {
    const that = this;
    wx.request({
      url: withShare(that.globalData.apiBase + '/tenant/resolve?appid=' + that.globalData.appid),
      success(res) {
        const d = res.data && res.data.data;
        if (d) {
          that.globalData.tenantId = d.tenantId;
          that.globalData.config = d.config;
        }
        cb && cb(d || null);
      },
      fail() {
        cb && cb(null);
      }
    });
  },

  api(path, method, data, cb) {
    const g = this.globalData;
    const header = {
      'Content-Type': 'application/json',
      'X-Tenant-Id': g.tenantId || ''
    };
    if (g.token) {
      header.Authorization = 'Bearer ' + g.token;
      // WorkBuddy 固定 HTTPS 代理会剥离 Authorization；自定义头可透传到后端。
      header['X-CareNexus-Token'] = g.token;
    }
    wx.request({
      url: withShare(g.apiBase + path),
      method: method || 'GET',
      data: data || {},
      header,
      success(res) {
        cb(res.data);
      },
      fail() {
        cb({ code: -1, message: '网络错误' });
      }
    });
  },

  // 发送手机短信验证码
  sendLoginSms(phone, cb) {
    const that = this;
    wx.request({
      url: withShare(that.globalData.apiBase + '/auth/sms/send'),
      method: 'POST',
      data: { phone },
      success(res) {
        const j = res.data;
        if (!j || j.code !== 0) {
          cb && cb(false, (j && j.message) || '发送失败');
          return;
        }
        cb && cb(true, j.data);
      },
      fail() {
        cb && cb(false, '网络错误');
      }
    });
  },

  // 统一手机号认证登录：手机号作为唯一系统关联认证，自动识别普通用户与工作人员
  loginByPhone(payload, cb) {
    const that = this;
    const body = Object.assign({ appid: that.globalData.appid }, payload || {});
    wx.request({
      url: withShare(that.globalData.apiBase + '/auth/phone-login'),
      method: 'POST',
      data: body,
      success(res) {
        const j = res.data;
        if (!j || j.code !== 0) {
          cb && cb(false, (j && j.message) || '登录失败');
          return;
        }
        const u = j.data.user;
        that.globalData.token = j.data.token;
        that.globalData.user = u;
        const mode = u && u.isStaff ? 'staff' : 'mall';
        that.globalData.viewMode = mode;
        wx.setStorageSync('mall_token', j.data.token);
        wx.setStorageSync('mall_user', u);
        wx.setStorageSync('mall_view_mode', mode);
        if (u && u.staffTenantMismatch) {
          wx.showModal({
            title: '已切换为普通用户商城',
            content: '检测到您为「' + (u.homeTenantName || '其他医院') + '」工作人员，当前小程序为「' + (u.currentTenantName || '本院') + '」，已为您以普通用户身份登录商城；如需使用工作台请打开所属医院小程序。',
            showCancel: false
          });
        }
        cb && cb(true, u);
      },
      fail() {
        cb && cb(false, '网络错误');
      }
    });
  },

  // 员工（白名单手机号 + 密码，兼容旧调用）
  loginStaff(phone, password, cb) {
    this.loginByPhone({ phone, password }, cb);
  },

  // 患者/家属（手机号 + 姓名，兼容旧调用）
  loginPatient(phone, name, cb) {
    this.loginByPhone({ phone, name }, cb);
  },

  // 微信授权登录：wx.login 取 code + 定位 + 用户信息，交后端换 openid 并匹配院区
  wxLogin(cb) {
    const that = this;
    const g = this.globalData;

    const getCode = () =>
      new Promise(resolve => {
        wx.login({ success: r => resolve(r.code || ''), fail: () => resolve('') });
      });

    const getGeo = () =>
      new Promise(resolve => {
        wx.getLocation({
          type: 'gcj02',
          success: r => resolve({ latitude: r.latitude, longitude: r.longitude }),
          fail: () => resolve(null)
        });
      });

    const getProfile = () =>
      new Promise(resolve => {
        wx.getUserProfile({
          desc: '用于完善您的个人信息',
          success: r => resolve(r.userInfo || null),
          fail: () => resolve(null)
        });
      });

    const withTimeout = (p, ms) => Promise.race([p, new Promise(resolve => setTimeout(() => resolve(null), ms))]);

    Promise.all([withTimeout(getCode(), 6000), withTimeout(getGeo(), 6000), withTimeout(getProfile(), 6000)]).then(res => {
      const code = res[0],
        geo = res[1],
        profile = res[2];
      if (!code) {
        cb && cb(false, '获取微信登录凭证失败，请重试');
        return;
      }
      wx.request({
        url: withShare(g.apiBase + '/auth/wx-login'),
        method: 'POST',
        data: {
          code: code,
          appid: g.appid,
          nickname: profile ? profile.nickName : '',
          avatar: profile ? profile.avatarUrl : '',
          latitude: geo ? geo.latitude : null,
          longitude: geo ? geo.longitude : null
        },
        success(r) {
          const j = r.data;
          if (!j || j.code !== 0) {
            cb && cb(false, j && j.message ? j.message : '微信登录失败');
            return;
          }
          g.token = j.data.token;
          g.user = j.data.user;
          g.matchedCampus = j.data.matchedCampus || null;
          g.viewMode = 'mall';
          wx.setStorageSync('mall_token', j.data.token);
          wx.setStorageSync('mall_user', j.data.user);
          wx.setStorageSync('mall_matched', g.matchedCampus);
          wx.setStorageSync('mall_view_mode', 'mall');
          cb && cb(true, j.data);
        },
        fail() {
          cb && cb(false, '网络错误');
        }
      });
    });
  },

  logout() {
    this.globalData.token = '';
    this.globalData.user = null;
    this.globalData.matchedCampus = null;
    this.globalData.viewMode = 'mall';
    wx.removeStorageSync('mall_token');
    wx.removeStorageSync('mall_user');
    wx.removeStorageSync('mall_matched');
    wx.removeStorageSync('mall_view_mode');
  }
});
