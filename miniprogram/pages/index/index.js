const app = getApp();

Page({
  data: { ready: false, fontScale: 1 },
  onLoad(options) {
    if (app.captureReferral) app.captureReferral(options);
  },
  onShow() {
    const g = app.globalData;
    this.setData({ fontScale: g.fontScale || 1 });
    // 支持游客直接浏览商城，登录态与工作人员身份由手机号统一关联认证
    wx.reLaunch({ url: '/pages/workbench/workbench' });
  }
});
