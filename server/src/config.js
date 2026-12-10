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

// 演示环境总开关：显式开启 DEMO_MODE 或 DEMO_PATIENT_LOGIN 才允许固定验证码、默认密钥等演示行为
const DEMO_MODE = process.env.DEMO_MODE === 'true' || process.env.DEMO_PATIENT_LOGIN === 'true';
const DEV_SECRET = 'saas-mall-dev-secret-change-in-prod';
const JWT_SECRET = process.env.JWT_SECRET || '';

// 生产环境安全门禁：缺少关键配置时拒绝启动，避免带着默认密钥或不验签的支付回调上线
if (!DEMO_MODE) {
  const problems = [];
  if (!JWT_SECRET || JWT_SECRET === DEV_SECRET || JWT_SECRET.length < 32) {
    problems.push('JWT_SECRET 未配置、仍为默认值或长度不足 32 位');
  }
  const wxpayPartial = WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl;
  if (wxpayPartial && !WXPAY.platformPublicKey) {
    problems.push('已启用微信支付但未配置 WECHAT_PLATFORM_PUBLIC_KEY，支付回调无法验签');
  }
  if (problems.length) {
    console.error('[CareNexus] 生产配置校验失败，拒绝启动：\n  - ' + problems.join('\n  - '));
    console.error('  本地演示请设置 DEMO_MODE=true（或 DEMO_PATIENT_LOGIN=true）。');
    process.exit(1);
  }
}

module.exports = {
  PORT: process.env.PORT || 8090,
  SECRET: JWT_SECRET || DEV_SECRET,
  DEMO_MODE,
  UPLOAD_DIR: path.join(__dirname, '..', 'uploads'),
  // 免验证手机号登录仅用于本地演示，生产必须显式开启才可用
  DEMO_PATIENT_LOGIN: process.env.DEMO_PATIENT_LOGIN === 'true',
  WXPAY,
  WXPAY_ENABLED: !!(WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl)
};
