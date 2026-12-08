// WorkBuddy 发布的应用需要带分享码访问；正式发布换成自己的 HTTPS 域名后可移除
const SHARE_CODE = 'T4ACGK5OAJ';
const withShare = url => url + (url.indexOf('?') === -1 ? '?' : '&') + 'sharecode=' + SHARE_CODE;

App({
  globalData: {
    // 真机调试用固定 HTTPS 应用地址；正式发布需换自己的 HTTPS 域名并在微信后台配置 request 合法域名
    apiBase: 'https://wbapp-vjxq5tu1s2dllhqf2ycywu.apps.workbuddy.host/api/v1',
    // 演示用 AppID → 租户映射；真实 SaaS 由服务端按小程序自身 appid 解析
    appidMap: { wxc21090f69a556c5f: 'wx_yixian_demo' },
    appid: 'wx_yixian_demo',
    token: '',
    user: null,
    tenantId: '',
    config: null,
    matchedCampus: null,
    fontScale: 1
  },

  onLaunch() {
    const g = this.globalData;
    try {
      const info = wx.getAccountInfoSync();
      g.appid = g.appidMap[info.miniProgram.appId] || g.appid;
    } catch (e) {}
    g.token = wx.getStorageSync('mall_token') || '';
    g.user = wx.getStorageSync('mall_user') || null;
    g.matchedCampus = wx.getStorageSync('mall_matched') || null;
    const savedScale = Number(wx.getStorageSync('mall_font_scale'));
    g.fontScale = Number.isFinite(savedScale) && savedScale >= 0.85 && savedScale <= 1.6 ? savedScale : 1;
    this.resolveTenant();
  },

  setFontScale(scale) {
    const n = Number(scale);
    const next = Number.isFinite(n) && n >= 0.85 && n <= 1.6 ? n : 1;
    this.globalData.fontScale = next;
    wx.setStorageSync('mall_font_scale', next);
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
    wx.request({
      url: withShare(g.apiBase + path),
      method: method || 'GET',
      data: data || {},
      header: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + g.token,
        'X-Tenant-Id': g.tenantId || ''
      },
      success(res) {
        cb(res.data);
      },
      fail() {
        cb({ code: -1, message: '网络错误' });
      }
    });
  },

  // 员工（白名单手机号 + 密码）
  loginStaff(phone, password, cb) {
    const that = this;
    wx.request({
      url: withShare(that.globalData.apiBase + '/auth/login'),
      method: 'POST',
      data: { phone, password },
      success(res) {
        const j = res.data;
        if (!j || j.code !== 0) {
          cb && cb(false, j && j.message);
          return;
        }
        that.globalData.token = j.data.token;
        that.globalData.user = j.data.user;
        wx.setStorageSync('mall_token', j.data.token);
        wx.setStorageSync('mall_user', j.data.user);
        cb && cb(true, j.data.user);
      },
      fail() {
        cb && cb(false, '网络错误');
      }
    });
  },

  // 患者/家属（手机号 + 姓名，无需密码）
  loginPatient(phone, name, cb) {
    const that = this;
    wx.request({
      url: withShare(that.globalData.apiBase + '/auth/patient-login'),
      method: 'POST',
      data: { phone, name, appid: that.globalData.appid },
      success(res) {
        const j = res.data;
        if (!j || j.code !== 0) {
          cb && cb(false, j && j.message);
          return;
        }
        that.globalData.token = j.data.token;
        that.globalData.user = j.data.user;
        wx.setStorageSync('mall_token', j.data.token);
        wx.setStorageSync('mall_user', j.data.user);
        cb && cb(true, j.data.user);
      },
      fail() {
        cb && cb(false, '网络错误');
      }
    });
  },

  // 微信授权登录：wx.login 取 code + 定位 + 用户信息，交后端换 openid 并匹配院区
  // 必须在用户点击事件中调用（wx.getUserProfile / getLocation 的限制）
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
          fail: () => resolve(null) // 拒绝授权时降级为手动选择院区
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

    // 授权弹窗/定位可能一直不返回（用户不确认、拒绝授权），统一加超时兜底，避免卡死登录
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
          wx.setStorageSync('mall_token', j.data.token);
          wx.setStorageSync('mall_user', j.data.user);
          wx.setStorageSync('mall_matched', g.matchedCampus);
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
    wx.removeStorageSync('mall_token');
    wx.removeStorageSync('mall_user');
    wx.removeStorageSync('mall_matched');
  }
});
