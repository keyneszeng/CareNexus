const app = getApp();

Page({
  data: { ready: false, fontScale: 1 },
  onShow() {
    const g = app.globalData;
    this.setData({ fontScale: g.fontScale || 1 });
    const url = g.token && g.user ? '/pages/workbench/workbench' : '/pages/login/login';
    wx.reLaunch({ url });
  }
});
