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

module.exports = {
  PORT: process.env.PORT || 8090,
  SECRET: process.env.JWT_SECRET || 'saas-mall-dev-secret-change-in-prod',
  UPLOAD_DIR: path.join(__dirname, '..', 'uploads'),
  // 免验证手机号登录仅用于本地演示，生产必须显式开启才可用
  DEMO_PATIENT_LOGIN: process.env.DEMO_PATIENT_LOGIN === 'true',
  WXPAY,
  WXPAY_ENABLED: !!(WXPAY.appid && WXPAY.mchid && WXPAY.serialNo && WXPAY.privateKey && WXPAY.apiV3Key && WXPAY.notifyUrl)
};
