'use strict';
/**
 * 职工专区预留领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function audienceRoutes(app, ctx) {
  const { ok, fail, auth } = ctx;

  // ============ 职工专区：本期只预留接口与字段，前台不开放（评审文档 10.5） ============
  app.get('/api/v1/audience/list', auth, (req, res) => {
    ok(res, {
      enabled: false,
      items: [
        { code: 'patient', name: '患者' },
        { code: 'family', name: '家属' },
        { code: 'staff', name: '职工', enabled: false },
        { code: 'medical', name: '医护', enabled: false }
      ],
      message: '职工专区已预留，本期不开放'
    });
  });
  app.post('/api/v1/audience/bind', auth, (req, res) => fail(res, '职工身份绑定接口已预留，本期未开放', 501));
  app.get('/api/v1/audience/verify', auth, (req, res) =>
    ok(res, { enabled: false, isStaff: false, message: '职工身份校验接口已预留，本期未开放' })
  );
};
