'use strict';

/**
 * 可重复的多角色黑盒回归运行器。
 * 每个回归脚本使用独立临时 SQLite 数据库和临时 API 端口，
 * 避免测试改写开发/生产数据库中的库存、权限或订单。
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const ROOT = path.join(__dirname, '..');
const CASES = ['core-regression.js', 'role-paths-regression.js', 'zip-fixes-regression.js'];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => (error ? reject(error) : resolve(port)));
    });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForApi(baseUrl, child) {
  const deadline = Date.now() + 30000;
  let lastError = 'API 尚未就绪';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`API 进程提前退出（exit=${child.exitCode}）`);
    try {
      const response = await fetch(baseUrl + '/api/v1/health');
      const payload = await response.json();
      if (response.ok && payload.code === 0 && payload.data?.status === 'ok') return;
      lastError = JSON.stringify(payload);
    } catch (error) {
      lastError = error.message;
    }
    await sleep(300);
  }
  throw new Error(`等待 API 启动超时：${lastError}`);
}

function removeDatabaseFiles(dbPath) {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = dbPath + suffix;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    sleep(5000).then(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    })
  ]);
}

async function runCase(file, index) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const dbPath = path.join(os.tmpdir(), `carenexus-regression-${process.pid}-${index}.db`);
  removeDatabaseFiles(dbPath);

  const env = {
    ...process.env,
    PORT: String(port),
    DEMO_PATIENT_LOGIN: 'true',
    CARENA_DB_PATH: dbPath,
    CARENA_TEST_BASE_URL: baseUrl
  };
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env,
    stdio: 'inherit'
  });

  try {
    console.log(`\n===== 启动隔离环境：${file} =====`);
    await waitForApi(baseUrl, server);
    const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
      cwd: ROOT,
      env,
      stdio: 'inherit',
      timeout: 120000
    });
    if (result.error) throw result.error;
    if (result.signal || result.status !== 0) {
      throw new Error(`${file} 失败（status=${result.status}, signal=${result.signal || 'none'}）`);
    }
    console.log(`===== ${file} 通过 =====\n`);
  } finally {
    await stopChild(server);
    removeDatabaseFiles(dbPath);
  }
}

(async () => {
  for (let i = 0; i < CASES.length; i++) await runCase(CASES[i], i + 1);
  console.log('多角色黑盒回归全部通过。每个用例均在独立临时数据库中运行，测试数据已自动清除。');
})().catch(error => {
  console.error('\n多角色黑盒回归失败：', error.stack || error.message);
  process.exitCode = 1;
});
