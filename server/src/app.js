'use strict';
/**
 * Express 应用装配：中间件 → 领域路由 → 错误处理 → 定时任务 → 监听。
 * 启动入口仍为 server/index.js，便于保持既有部署脚本不变。
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const { UPLOAD_DIR, PORT, PRODUCTION, ALLOWED_ORIGINS, TRUST_PROXY } = require('./config');
const ctx = require('./core');
const { fail, closeExpiredOrders } = ctx;

const app = express();
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

if (TRUST_PROXY) app.set('trust proxy', 1);

// CORS：同源部署默认不发跨域头；需要跨站访问时通过 ALLOWED_ORIGINS 白名单显式授权。
app.use(cors(ALLOWED_ORIGINS.length ? { origin: ALLOWED_ORIGINS } : { origin: false }));

// 生产安全响应头
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// 认证接口轻量限流：每 IP 每分钟 60 次，防暴力枚举；演示环境不启用以免干扰回归。
if (PRODUCTION) {
  const buckets = new Map();
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/v1/auth/')) return next();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const b = buckets.get(key) || { count: 0, reset: now + 60000 };
    if (now >= b.reset) {
      b.count = 0;
      b.reset = now + 60000;
    }
    b.count += 1;
    buckets.set(key, b);
    if (buckets.size > 5000) buckets.clear();
    if (b.count > 60) return res.status(429).json({ code: 429, message: '请求过于频繁，请稍后重试', data: null });
    next();
  });
}

app.use('/uploads', express.static(UPLOAD_DIR));
// 保留原始报文供微信支付回调验签；放宽到 4mb 以支持 base64 商品图上传
app.use(
  express.json({
    limit: '4mb',
    verify: (req, res, buf) => {
      req.rawBody = buf.toString('utf8');
    }
  })
);

// 领域路由按原业务顺序注册
require('./routes/health.js')(app, ctx); // 健康检查
require('./routes/auth.js')(app, ctx); // 认证与登录
require('./routes/location.js')(app, ctx); // 定位与院区匹配
require('./routes/permissions.js')(app, ctx); // 配置权逐级下发
require('./routes/tenants.js')(app, ctx); // 租户与租户配置
require('./routes/campuses.js')(app, ctx); // 院区与病区管理
require('./routes/categories.js')(app, ctx); // 商品类目树
require('./routes/products.js')(app, ctx); // 商品与库存
require('./routes/orders.js')(app, ctx); // 订单
require('./routes/payments.js')(app, ctx); // 支付
require('./routes/returns.js')(app, ctx); // 退货与原路退款
require('./routes/staff.js')(app, ctx); // 白名单授权
require('./routes/dashboard.js')(app, ctx); // 看板
require('./routes/reports.js')(app, ctx); // 科室业绩报表
require('./routes/prd-extras.js')(app, ctx); // PRD 补齐接口
require('./routes/audience.js')(app, ctx); // 职工专区预留
require('./routes/recommendations.js')(app, ctx); // 病区自动推荐
require('./routes/mini-program.js')(app, ctx); // 小程序端
require('./routes/merchants.js')(app, ctx); // 多商户与结算
require('./routes/supply.js')(app, ctx); // 供应链
require('./routes/messages.js')(app, ctx); // 订阅消息推送
require('./routes/storefront.js')(app, ctx); // 小程序店面管理
require('./routes/coupons.js')(app, ctx); // 优惠券营销
require('./routes/service-orders.js')(app, ctx); // 服务包履约
require('./routes/rider.js')(app, ctx); // 独立骑手端
require('./routes/delivery-provider.js')(app, ctx); // 外部配送系统对接
require('./routes/compliance.js')(app, ctx); // PRD v1.3 合规审核、禁用词与批号效期 FEFO
require('./routes/import-export.js')(app, ctx); // PRD v1.3 批量导入与带水印导出
require('./routes/pricing.js')(app, ctx); // PRD v1.3 价格管理与批量调价回滚
require('./routes/media.js')(app, ctx); // PRD v1.3 媒体素材库与防误删校验
require('./routes/announcements.js')(app, ctx); // PRD v1.3 事务性公告管理
require('./routes/rider-manage.js')(app, ctx);
require('./routes/doctors.js')(app, ctx); // 医生服务与专属推荐二维码 // PRD v1.3 配送员排班考核、异常工单与登录日志

// ================= 错误处理 =================
app.use((req, res) => fail(res, '接口不存在', 404));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ code: 500, message: '服务器内部错误', data: null });
});

// FR-PAY-002 / FR-INV-002：启动即扫描，并每分钟惰性扫描超时未支付订单
closeExpiredOrders();
setInterval(closeExpiredOrders, 60 * 1000).unref();

app.listen(PORT, () => console.log(`CareNexus API running on http://127.0.0.1:${PORT}`));
module.exports = app;
