#!/usr/bin/env node
/**
 * CareNexus 静默打印服务
 *
 * 完全无人值守：常驻轮询后端「待打印」订单，生成配货单 PDF 后直接调用
 * 系统 lp 命令发送到打印机，打印成功即把订单推进到「已打印·待配货」。
 * 不依赖浏览器，不需要人工点打印对话框。
 *
 * 用法：
 *   node index.js                 # 常驻运行
 *   node index.js --once          # 只扫描一次
 *   node index.js --dry-run       # 生成 PDF 但不真正打印（用于验证链路）
 *   node index.js --config x.json # 指定配置文件
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const DELIVERY_MODE_LABEL = { bed: '配送到病床', delivery: '配送到病床', express: '快递到家', pickup: '到店自取' };

const ARGS = process.argv.slice(2);
const once = ARGS.includes('--once');
const dryRun = ARGS.includes('--dry-run');
const configIdx = ARGS.indexOf('--config');
const CONFIG_PATH = configIdx >= 0 ? ARGS[configIdx + 1] : path.join(__dirname, 'config.json');

const DEFAULT_CONFIG = {
  apiBase: 'http://127.0.0.1:8090/api/v1',
  tenantId: 't_01',
  phone: '13910001002',
  password: '123456',
  printer: '',
  intervalMs: 6000,
  logFile: 'printer.log'
};

function loadConfig() {
  let file = {};
  if (fs.existsSync(CONFIG_PATH)) {
    file = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  }
  return Object.assign({}, DEFAULT_CONFIG, file);
}

function log(msg, cfg) {
  // 统一北京时间（UTC+8），不依赖系统时区
  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const line = `[${bj}] ${msg}`;
  console.log(line);
  if (cfg && cfg.logFile) {
    try {
      fs.appendFileSync(path.join(__dirname, cfg.logFile), line + '\n');
    } catch (e) {}
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ---------- 后端 API ----------
let TOKEN = '';

async function api(p, method, body, cfg) {
  const headers = { 'Content-Type': 'application/json' };
  if (TOKEN) headers['Authorization'] = 'Bearer ' + TOKEN;
  if (cfg.tenantId) headers['X-Tenant-Id'] = cfg.tenantId;
  const res = await fetch(cfg.apiBase + p, {
    method: method || 'GET',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  return res.json();
}

async function login(cfg) {
  const j = await api('/auth/login', 'POST', { phone: cfg.phone, password: cfg.password }, cfg);
  if (j.code !== 0) throw new Error('登录失败：' + j.message);
  TOKEN = j.data.token;
  log(`已登录：${j.data.user.name}（${j.data.user.role}）`, cfg);
}

// ---------- 配货单文本排版 ----------
function width(s) {
  let w = 0;
  for (const ch of String(s)) w += /[\u2E80-\uFFFF]/.test(ch) ? 2 : 1;
  return w;
}

function padLine(label, value, total = 72) {
  const left = width(label);
  const right = width(value);
  return label + ' '.repeat(Math.max(1, total - left - right)) + value;
}

function buildTextSheet(o) {
  const line = '='.repeat(72);
  const dash = '-'.repeat(72);
  const rows = [
    line,
    center('院内配货单 · ' + (o.brand || ''), 72),
    line,
    `订单号：${o.orderNo}`,
    `打印时间：${o.printTime}`,
    dash,
    `送达院区病区：${o.location}`,
    `床号：${o.bedNo}`,
    `收货人：${o.patientName}    联系电话：${o.contactPhone}`,
    `履约方式：${DELIVERY_MODE_LABEL[o.deliveryMode] || '配送到病床'}`,
    dash,
    '商品清单：'
  ];
  (o.items || []).forEach(it => {
    rows.push(padLine('  ' + it.name + ' × ' + it.qty, '¥' + (Number(it.price) * it.qty).toFixed(2)));
  });
  rows.push(dash);
  rows.push(padLine('商品金额', '¥' + Number(o.goodsAmount || 0).toFixed(2)));
  rows.push(padLine('院内配送费', '¥' + Number(o.deliveryFee || 0).toFixed(2)));
  rows.push(padLine('实付合计', '¥' + Number(o.totalAmount || 0).toFixed(2)));
  rows.push(line);
  rows.push('');
  rows.push('配货人签字：________________    复核人：________________');
  rows.push('');
  return rows.join('\n') + '\n';
}

function center(text, total) {
  const w = width(text);
  const left = Math.max(0, Math.floor((total - w) / 2));
  return ' '.repeat(left) + text;
}

// ---------- PDF 生成与打印 ----------
function makePdf(orderId, text) {
  const txtPath = path.join(os.tmpdir(), `carenexus-${orderId}.txt`);
  const pdfPath = path.join(os.tmpdir(), `carenexus-${orderId}.pdf`);
  fs.writeFileSync(txtPath, text, 'utf8');
  const out = fs.openSync(pdfPath, 'w');
  try {
    cp.execFileSync('cupsfilter', ['-m', 'application/pdf', txtPath], {
      stdio: ['ignore', out, 'ignore'],
      timeout: 30000
    });
  } finally {
    fs.closeSync(out);
  }
  if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size === 0) {
    throw new Error('PDF 生成失败');
  }
  fs.unlinkSync(txtPath);
  return pdfPath;
}

function sendToPrinter(pdfPath, cfg, copies) {
  const args = ['-n', String(copies)];
  if (cfg.printer) args.push('-d', cfg.printer);
  args.push(pdfPath);
  cp.execFileSync('lp', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
}

// ---------- 主循环 ----------
const processed = new Set();
const failed = new Map();

async function scanOnce(cfg) {
  let tenantCfg = await api('/tenant/config', 'GET', undefined, cfg);
  if (tenantCfg.code === 401) {
    log('登录态已过期，正在自动重新登录…', cfg);
    await login(cfg);
    tenantCfg = await api('/tenant/config', 'GET', undefined, cfg);
  }
  if (tenantCfg.code !== 0) {
    log('读取租户配置失败：' + tenantCfg.message, cfg);
    return;
  }
  if (!tenantCfg.data.autoPrint) {
    log('自动打印未开启（在 Web 后台启用后本服务开始工作）', cfg);
    return;
  }

  const list = await api('/orders?status=pending_print', 'GET', undefined, cfg);
  if (list.code !== 0) {
    log('读取订单失败：' + list.message, cfg);
    return;
  }
  const orders = list.data || [];

  for (const o of orders) {
    if (processed.has(o.id)) continue;
    const tries = failed.get(o.id) || 0;
    if (tries >= 3) {
      log(`订单 ${o.id} 已连续失败 3 次，跳过（需人工检查）`, cfg);
      continue;
    }
    try {
      const pr = await api(`/orders/${o.id}/print`, 'GET', undefined, cfg);
      if (pr.code !== 0) throw new Error(pr.message);
      const pdf = makePdf(o.id, buildTextSheet(pr.data));
      log(`订单 ${o.id} 配货单已生成：${path.basename(pdf)}`, cfg);

      if (dryRun) {
        log(`[DRY-RUN] 跳过实际打印，PDF：${pdf}`, cfg);
      } else {
        try {
          sendToPrinter(pdf, cfg, tenantCfg.data.printCopies || 1);
          log(`订单 ${o.id} 已发送到打印机${cfg.printer ? ' ' + cfg.printer : '（系统默认）'}`, cfg);
        } finally {
          try {
            fs.unlinkSync(pdf);
          } catch {}
        }
      }

      const adv = await api(`/orders/${o.id}/print-and-advance`, 'POST', {}, cfg);
      if (adv.code !== 0) throw new Error(adv.message);
      processed.add(o.id);
      failed.delete(o.id);
      log(`订单 ${o.id} 已自动进入「已打印·待配货」`, cfg);
    } catch (e) {
      failed.set(o.id, tries + 1);
      log(`订单 ${o.id} 处理失败（第 ${tries + 1} 次）：${e.message}`, cfg);
    }
  }
}

async function main() {
  const cfg = loadConfig();
  log(`CareNexus 静默打印服务启动（租户 ${cfg.tenantId}，间隔 ${cfg.intervalMs}ms${dryRun ? '，DRY-RUN' : ''}）`, cfg);
  await login(cfg);

  if (once) {
    await scanOnce(cfg);
    return;
  }
  while (true) {
    try {
      await scanOnce(cfg);
    } catch (e) {
      log('轮询异常：' + e.message, cfg);
    }
    await sleep(cfg.intervalMs);
  }
}

main().catch(e => {
  console.error('服务启动失败：' + e.message);
  process.exit(1);
});
