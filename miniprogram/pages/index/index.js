const app = getApp();

Page({
  data: { ready: false },
  onShow() {
    const g = app.globalData;
    const url = g.token && g.user ? '/pages/workbench/workbench' : '/pages/login/login';
    wx.reLaunch({ url });
  }
});
