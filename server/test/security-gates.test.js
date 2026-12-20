'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const Database = require('better-sqlite3');

const SERVER_DIR = path.join(__dirname, '..');
const STRONG_SECRET = 'prod-unit-test-jwt-secret-with-more-than-32-chars-0123456789';

function runConfigCheck(extraEnv) {
  return spawnSync(process.execPath, ['-e', "require('./src/config')"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      DEMO_MODE: 'false',
      DEMO_PATIENT_LOGIN: 'false',
      JWT_SECRET: '',
      WECHAT_APPID: '',
      WECHAT_MCHID: '',
      WECHAT_SERIAL_NO: '',
      WECHAT_PRIVATE_KEY: '',
      WECHAT_APIV3_KEY: '',
      WECHAT_NOTIFY_URL: '',
      WECHAT_PLATFORM_PUBLIC_KEY: '',
      ...extraEnv
    },
    encoding: 'utf8'
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

function cleanDb(dbPath) {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix, { force: true });
  }
}

test('生产启动门禁：未配置、使用默认或过短 JWT_SECRET 时拒绝启动', () => {
  const emptyRes = runConfigCheck({ JWT_SECRET: '' });
  assert.equal(emptyRes.status, 1);
  assert.match(emptyRes.stderr, /JWT_SECRET/);

  const defaultRes = runConfigCheck({ JWT_SECRET: 'saas-mall-dev-secret-change-in-prod' });
  assert.equal(defaultRes.status, 1);
  assert.match(defaultRes.stderr, /JWT_SECRET/);

  const shortRes = runConfigCheck({ JWT_SECRET: 'too-short-secret-12345' });
  assert.equal(shortRes.status, 1);
  assert.match(shortRes.stderr, /JWT_SECRET/);

  const okRes = runConfigCheck({ JWT_SECRET: STRONG_SECRET });
  assert.equal(okRes.status, 0);
});

test('生产启动门禁：启用微信支付但缺少 WECHAT_PLATFORM_PUBLIC_KEY 时拒绝启动', () => {
  const res = runConfigCheck({
    JWT_SECRET: STRONG_SECRET,
    WECHAT_APPID: 'wx_test_app',
    WECHAT_MCHID: '1900000109',
    WECHAT_SERIAL_NO: 'SERIAL123',
    WECHAT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\ndummy\n-----END PRIVATE KEY-----',
    WECHAT_APIV3_KEY: '0123456789abcdef0123456789abcdef',
    WECHAT_NOTIFY_URL: 'https://example.com/api/v1/payments/notify',
    WECHAT_PLATFORM_PUBLIC_KEY: ''
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /WECHAT_PLATFORM_PUBLIC_KEY/);
});

test('生产运行门禁：封堵固定验证码越权、共享演示 openid、未验签支付回调与验证码重放', async () => {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const dbPath = path.join(os.tmpdir(), `carenexus-sec-gate-${process.pid}-${Date.now()}.db`);
  cleanDb(dbPath);

  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      CARENA_DB_PATH: dbPath,
      DEMO_MODE: 'false',
      DEMO_PATIENT_LOGIN: 'false',
      ALLOW_BOOTSTRAP_AUTH: 'false',
      JWT_SECRET: STRONG_SECRET,
      WECHAT_APPID: '',
      WECHAT_SECRET: '',
      WECHAT_PLATFORM_PUBLIC_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const deadline = Date.now() + 15000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`API exited early: ${child.exitCode}`);
      try {
        const r = await fetch(`${baseUrl}/api/v1/health`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    assert.ok(ready, '生产模式服务应正常启动');

    // 0. 初始密码强制改造：改造前不能登录，改造后旧密码失效、新密码可用且不可重复改造
    const boot = await fetch(`${baseUrl}/api/v1/auth/password/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000001', oldPassword: '123456', newPassword: 'ProdPass123' })
    });
    assert.equal((await boot.json()).code, 0);

    const oldLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000001', password: '123456' })
    });
    assert.notEqual((await oldLogin.json()).code, 0);

    const newLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000001', password: 'ProdPass123' })
    });
    const newLoginBody = await newLogin.json();
    assert.equal(newLoginBody.code, 0);
    const prodToken = newLoginBody.data.token;

    const bootAgain = await fetch(`${baseUrl}/api/v1/auth/password/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000001', oldPassword: '123456', newPassword: 'ProdPass456' })
    });
    assert.equal((await bootAgain.json()).code, 403);

    // 0b. 生产模式永久禁用模拟支付
    const demoPay = await fetch(`${baseUrl}/api/v1/orders/NO_SUCH_ORDER/pay-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + prodToken },
      body: JSON.stringify({})
    });
    assert.equal((await demoPay.json()).code, 403);

    // 1. 短信发送在未接网关的生产模式下拒绝服务且绝不泄露 demoCode
    const smsRes = await fetch(`${baseUrl}/api/v1/auth/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000000' })
    });
    const smsBody = await smsRes.json();
    assert.equal(smsBody.code, 503);
    assert.equal(smsBody.data, null);

    // 尝试用旧固定码 654321 冒充平台总管理员应失败
    const hijackRes = await fetch(`${baseUrl}/api/v1/auth/phone-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13800000000', smsCode: '654321' })
    });
    const hijackBody = await hijackRes.json();
    assert.equal(hijackBody.code, 401);

    // 2. wx-login 未配置微信密钥时拒绝降级到共享 wx_demo_patient
    const wxRes = await fetch(`${baseUrl}/api/v1/auth/wx-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'mock_wx_code', appid: 'wx_yixian_demo' })
    });
    const wxBody = await wxRes.json();
    assert.equal(wxBody.code, 503);

    // 3. 微信支付回调在未配置平台公钥的生产模式下直接返回 HTTP 401
    const payNotifyRes = await fetch(`${baseUrl}/api/v1/payments/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resource: {} })
    });
    assert.equal(payNotifyRes.status, 401);

    // 4. 生产模式短信验证码：输错即销毁（防枚举）且成功后一次性销毁（防重放）
    const directDb = new Database(dbPath);
    try {
      const testPhone = '13999998888';
      directDb
        .prepare('INSERT OR REPLACE INTO sms_codes (phone,code,expires_at) VALUES (?,?,?)')
        .run(testPhone, '839201', Date.now() + 300000);

      // 输错一次后，再用正确验证码也必须失败
      const wrongTry = await fetch(`${baseUrl}/api/v1/auth/phone-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: testPhone, smsCode: '000000' })
      });
      assert.equal((await wrongTry.json()).code, 401);

      const afterBurnTry = await fetch(`${baseUrl}/api/v1/auth/phone-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: testPhone, smsCode: '839201' })
      });
      assert.equal((await afterBurnTry.json()).code, 401);

      // 重新写入验证码：首次验证成功，二次重放失败
      directDb
        .prepare('INSERT OR REPLACE INTO sms_codes (phone,code,expires_at) VALUES (?,?,?)')
        .run(testPhone, '472915', Date.now() + 300000);

      const okLogin = await fetch(`${baseUrl}/api/v1/auth/phone-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: testPhone, smsCode: '472915' })
      });
      assert.equal((await okLogin.json()).code, 0);

      const replayLogin = await fetch(`${baseUrl}/api/v1/auth/phone-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: testPhone, smsCode: '472915' })
      });
      assert.equal((await replayLogin.json()).code, 401);
    } finally {
      directDb.close();
    }
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('exit', resolve));
    }
    cleanDb(dbPath);
  }
});
