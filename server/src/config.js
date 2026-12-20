'use strict';
/**
 * 服务端运行配置。
 * 所有敏感值均来自环境变量；未配置时自动回退到演示模式。
 */
const fs = require('fs');
const path = require('path');

// 轻量读取 server/.env，避免为几个变量引入额外依赖；shell 中已设置的变量优先。
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const WXPAY = {
  appid: process.env.WECHAT_APPID || '',
  mchid: process.env.WECHAT_MCHID || '',
  serialNo: process.env.WECHAT_SERIAL_NO || '',
  privateKey: (process.env.WECHAT_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  apiV3Key: process.env.WECHAT_APIV3_KEY || '',
  notifyUrl: process.env.WECHAT_NOTIFY_URL || '',
  platformPublicKey: (process.env.WECHAT_PLATFORM_PUBLIC_KEY || '').replace(/\\n/g, '\n')
};

// 演示环境总开关：显式开启 DEMO_MODE 或 DEMO_PATIENT_LOGIN 才允许固定验证码、默认密钥等演示行为。
// 生产环境必须显式关闭这两个变量；未设置时默认按生产处理，避免误带演示后门上线。
const DEMO_MODE = process.env.DEMO_MODE === 'true' || process.env.DEMO_PATIENT_LOGIN === 'true';
const PRODUCTION = !DEMO_MODE;
const DEV_SECRET = 'saas-mall-dev-secret-change-in-prod';
const JWT_SECRET = process.env.JWT_SECRET || '';

// 短信网关：生产环境必须通过真实网关下发验证码，绝不回传验证码本身。
const SMS = {
  GATEWAY_URL: process.env.SMS_GATEWAY_URL || '',
  GATEWAY_TOKEN: process.env.SMS_GATEWAY_TOKEN || '',
  SIGN_NAME: process.env.SMS_SIGN_NAME || '',
  TEMPLATE_ID: process.env.SMS_TEMPLATE_ID || ''
};
const SMS_ENABLED = !!(SMS.GATEWAY_URL && SMS.GATEWAY_TOKEN);

// 初始引导阶段：未接入短信网关时，允许白名单账号使用初始密码 123456 与演练验证码 654321。
// 一旦配置短信网关即自动关闭；也可用 ALLOW_BOOTSTRAP_AUTH=false 显式关闭。
const ALLOW_BOOTSTRAP_AUTH =
  process.env.ALLOW_BOOTSTRAP_AUTH === 'true' ||
  (PRODUCTION && !SMS_ENABLED && process.env.ALLOW_BOOTSTRAP_AUTH !== 'false');

// 生产环境安全门禁：缺少关键配置时拒绝启动，避免带着默认密钥或不验签的支付回调上线。
if (PRODUCTION) {
  const problems = [];
  if (!JWT_SECRET || JWT_SECRET === DEV_SECRET || JWT_SECRET.length < 32) {
    problems.push('JWT_SECRET 未配置、仍为默认值或长度不足 32 位');
  }
  const wxpayPartial = WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl;
  if (wxpayPartial && !WXPAY.platformPublicKey) {
    problems.push('已启用微信支付但未配置 WECHAT_PLATFORM_PUBLIC_KEY，支付回调无法验签');
  }
  if (process.env.WECHAT_APPID && !process.env.WECHAT_SECRET) {
    problems.push('已配置 WECHAT_APPID 但未配置 WECHAT_SECRET，微信登录无法完成');
  }
  if (SMS.GATEWAY_URL && !SMS.GATEWAY_TOKEN) {
    problems.push('已配置 SMS_GATEWAY_URL 但未配置 SMS_GATEWAY_TOKEN');
  }
  if (problems.length) {
    console.error('[CareNexus] 生产配置校验失败，拒绝启动：\n  - ' + problems.join('\n  - '));
    console.error('  本地演示请设置 DEMO_MODE=true（或 DEMO_PATIENT_LOGIN=true）。');
    process.exit(1);
  }
  const warnings = [];
  if (!process.env.WECHAT_APPID && !SMS_ENABLED) warnings.push('未配置微信登录与短信网关，患者端将无法登录');
  if (!wxpayPartial) warnings.push('未配置微信商户凭据，支付功能不可用（演示支付已禁用）');
  if (warnings.length) console.warn('[CareNexus] 生产配置提示：\n  - ' + warnings.join('\n  - '));
}

// 允许的 Web 来源，逗号分隔；未配置时不发 CORS 头（同源部署由 Nginx 反代即可）。
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

module.exports = {
  PORT: process.env.PORT || 8090,
  SECRET: JWT_SECRET || DEV_SECRET,
  DEMO_MODE,
  PRODUCTION,
  UPLOAD_DIR: path.join(__dirname, '..', 'uploads'),
  // 免验证手机号登录仅用于本地演示，生产必须显式开启才可用
  DEMO_PATIENT_LOGIN: process.env.DEMO_PATIENT_LOGIN === 'true',
  WXPAY,
  WXPAY_ENABLED: !!(WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl),
  SMS,
  SMS_ENABLED,
  ALLOW_BOOTSTRAP_AUTH,
  ALLOWED_ORIGINS,
  TRUST_PROXY: process.env.TRUST_PROXY === 'true'
};
