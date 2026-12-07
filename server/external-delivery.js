'use strict';
// 外部配送系统对接网关：签名鉴权、参数校验、超时、重试、统一错误码与结构化日志
// 所有外部依赖（fetch / sleep / logger）均可注入，便于单元测试。
const crypto = require('crypto');

const ERROR_CODES = Object.freeze({
  OK: 0,
  INVALID_PARAM: 40001,
  SIGNATURE_FAILED: 40101,
  TIMESTAMP_SKEW: 40102,
  NONCE_REPLAY: 40103,
  PROVIDER_DISABLED: 40301,
  ORDER_NOT_FOUND: 40401,
  STATUS_CONFLICT: 40901,
  RATE_LIMITED: 42901,
  UPSTREAM_ERROR: 50001,
  NETWORK_ERROR: 50002,
  TIMEOUT: 50401,
  RESPONSE_INVALID: 50003
});

const ERROR_MESSAGES = Object.freeze({
  40001: '请求参数无效',
  40101: '签名校验失败',
  40102: '时间戳超出允许偏差',
  40103: 'nonce 重复，疑似重放请求',
  40301: '配送服务方已停用',
  40401: '订单不存在',
  40901: '订单状态冲突',
  42901: '上游限流',
  50001: '上游服务错误',
  50002: '网络异常',
  50401: '上游请求超时',
  50003: '上游响应格式无效'
});

const RETRYABLE = new Set([ERROR_CODES.RATE_LIMITED, ERROR_CODES.UPSTREAM_ERROR, ERROR_CODES.NETWORK_ERROR, ERROR_CODES.TIMEOUT]);

function error(code, message, extra = {}) {
  return { code, message: message || ERROR_MESSAGES[code] || '未知错误', ...extra };
}
function ok(data) {
  return { code: ERROR_CODES.OK, message: 'success', data };
}
function isRetryable(code) {
  return RETRYABLE.has(code);
}
function maskPhone(value) {
  return String(value || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
}
function safeLog(entry) {
  const e = { ts: new Date().toISOString(), module: 'external_delivery', ...entry };
  ['secret', 'appSecret', 'app_secret', 'authorization'].forEach(k => {
    delete e[k];
  });
  if (e.phone) e.phone = maskPhone(e.phone);
  return JSON.stringify(e);
}
function makeLogger(fn = console.log) {
  return entry => fn('[DELIVERY] ' + safeLog(entry));
}

function hmacSign(payload, secret) {
  return crypto
    .createHmac('sha256', String(secret || ''))
    .update(String(payload || ''))
    .digest('hex');
}
function buildSignPayload({ method, path, timestamp, nonce, body }) {
  return [String(method || 'POST').toUpperCase(), String(path || ''), String(timestamp), String(nonce), String(body || '')].join('\n');
}
function buildAuthHeaders({
  appKey,
  secret,
  method = 'POST',
  path = '',
  body = '',
  timestamp = Date.now(),
  nonce = crypto.randomBytes(8).toString('hex')
}) {
  const signature = hmacSign(buildSignPayload({ method, path, timestamp, nonce, body }), secret);
  return {
    'Content-Type': 'application/json',
    'X-App-Key': String(appKey),
    'X-Timestamp': String(timestamp),
    'X-Nonce': nonce,
    'X-Signature': signature
  };
}
function verifyCallback({ headers = {}, rawBody = '', path = '', secret, now = Date.now(), maxSkewMs = 5 * 60 * 1000, seenNonces = null }) {
  const pick = key => headers[key] || headers[key.toLowerCase()] || headers[key.toUpperCase()];
  const timestamp = Number(pick('X-Timestamp'));
  const nonce = String(pick('X-Nonce') || '');
  const signature = String(pick('X-Signature') || '');
  if (!timestamp || !nonce || !signature) return error(ERROR_CODES.INVALID_PARAM, '缺少 X-Timestamp / X-Nonce / X-Signature 请求头');
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > maxSkewMs) return error(ERROR_CODES.TIMESTAMP_SKEW);
  if (seenNonces && seenNonces.has(nonce)) return error(ERROR_CODES.NONCE_REPLAY);
  const expected = hmacSign(buildSignPayload({ method: 'POST', path, timestamp, nonce, body: rawBody }), secret);
  const a = Buffer.from(expected),
    b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return error(ERROR_CODES.SIGNATURE_FAILED);
  if (seenNonces) {
    seenNonces.add(nonce);
    const timer = setTimeout(() => seenNonces.delete(nonce), maxSkewMs);
    if (timer.unref) timer.unref();
  }
  return ok(true);
}

function parseResponse(text) {
  if (typeof text !== 'string' || !text.trim()) return error(ERROR_CODES.RESPONSE_INVALID, '上游返回空响应');
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return error(ERROR_CODES.RESPONSE_INVALID, '上游响应不是合法 JSON');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return error(ERROR_CODES.RESPONSE_INVALID);
  if (json.code !== undefined && json.code !== 0 && json.code !== 200) {
    return error(ERROR_CODES.UPSTREAM_ERROR, String(json.message || '上游业务失败'), { externalCode: Number(json.code) || 0 });
  }
  return ok(json.data !== undefined ? json.data : json);
}

function classifyError(err) {
  if (!err) return error(ERROR_CODES.NETWORK_ERROR);
  if (err.code === ERROR_CODES.TIMEOUT || err.name === 'AbortError') return error(ERROR_CODES.TIMEOUT);
  if (typeof err.status === 'number') {
    if (err.status === 429) return error(ERROR_CODES.RATE_LIMITED);
    if (err.status >= 500) return error(ERROR_CODES.UPSTREAM_ERROR, '上游 HTTP ' + err.status, { httpStatus: err.status });
    return error(ERROR_CODES.INVALID_PARAM, '上游 HTTP ' + err.status, { httpStatus: err.status });
  }
  return error(ERROR_CODES.NETWORK_ERROR, String(err.message || '网络异常').slice(0, 200));
}

async function requestWithRetry({
  url,
  method = 'POST',
  headers = {},
  body = '',
  timeoutMs = 5000,
  retryMax = 2,
  fetchImpl = fetch,
  sleep,
  logger = () => {},
  signer = null,
  backoffBase = 200
}) {
  const started = Date.now();
  let last = error(ERROR_CODES.NETWORK_ERROR),
    attempts = 0;
  for (let i = 0; i <= retryMax; i++) {
    attempts = i + 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const t0 = Date.now();
    try {
      const finalHeaders = signer ? signer({ ...headers }, body) : headers;
      const res = await fetchImpl(url, { method, headers: finalHeaders, body: body || undefined, signal: controller.signal });
      const text = await res.text();
      const durationMs = Date.now() - t0;
      if (!res.ok) {
        last = classifyError({ status: res.status, message: text.slice(0, 200) });
        logger({ level: 'warn', attempt: attempts, url, httpStatus: res.status, durationMs, errorCode: last.code, message: last.message });
        if (!isRetryable(last.code)) return { ...last, attempts, durationMs: Date.now() - started };
      } else {
        const parsed = parseResponse(text);
        if (parsed.code === ERROR_CODES.OK) {
          logger({ level: 'info', attempt: attempts, url, durationMs, errorCode: 0 });
          return { code: 0, message: 'success', data: parsed.data, attempts, durationMs: Date.now() - started };
        }
        last = parsed;
        logger({ level: 'warn', attempt: attempts, url, durationMs, errorCode: last.code, message: last.message });
        if (!isRetryable(last.code)) return { ...last, attempts, durationMs: Date.now() - started };
      }
    } catch (e) {
      last = classifyError(e);
      logger({ level: 'warn', attempt: attempts, url, durationMs: Date.now() - t0, errorCode: last.code, message: last.message });
      if (!isRetryable(last.code)) return { ...last, attempts, durationMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
    if (i < retryMax) {
      const wait = Math.min(backoffBase * Math.pow(2, i), 2000) + Math.floor(Math.random() * 100);
      if (sleep) await sleep(wait);
      else await new Promise(r => setTimeout(r, wait));
    }
  }
  return { ...last, attempts, durationMs: Date.now() - started };
}

module.exports = {
  ERROR_CODES,
  ERROR_MESSAGES,
  error,
  ok,
  isRetryable,
  maskPhone,
  safeLog,
  makeLogger,
  hmacSign,
  buildSignPayload,
  buildAuthHeaders,
  verifyCallback,
  parseResponse,
  classifyError,
  requestWithRetry
};
