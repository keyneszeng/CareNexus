'use strict';
/**
 * 健康检查领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function healthRoutes(app, ctx) {
  const { ok } = ctx;

  // ================= 健康检查 =================
  app.get('/api/v1/health', (req, res) => ok(res, { status: 'ok', time: new Date().toISOString() }));
};
