'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../external-delivery');

const SECRET = 'unit-test-secret-123456';
const BODY = JSON.stringify({ orderId: 'ORD_TEST', eventId: 'evt_1' });
const PATH = '/api/v1/delivery/callback/dp_test';

function mockFetch(items) {
  let i = 0;
  return async () => {
    const item = items[Math.min(i++, items.length - 1)];
    if (item.throw) throw item.throw;
    return {
      ok: !item.status || (item.status >= 200 && item.status < 300),
      status: item.status || 200,
      text: async () => (item.body !== undefined ? item.body : JSON.stringify({ code: 0, data: { externalOrderId: 'EXT_1' } }))
    };
  };
}
function nowHeaders(overrides = {}) {
  return E.buildAuthHeaders({ appKey: 'app_test', secret: SECRET, method: 'POST', path: PATH, body: BODY, ...overrides });
}

test('签名：相同输入确定，不同 body 签名不同', () => {
  const a = E.buildSignPayload({ method: 'POST', path: PATH, timestamp: 1000, nonce: 'n1', body: BODY });
  const b = E.buildSignPayload({ method: 'POST', path: PATH, timestamp: 1000, nonce: 'n1', body: BODY });
  assert.equal(E.hmacSign(a, SECRET), E.hmacSign(b, SECRET));
  assert.notEqual(E.hmacSign(a, SECRET), E.hmacSign(a + 'x', SECRET));
});

test('鉴权头：包含 App-Key / Timestamp / Nonce / Signature', () => {
  const h = nowHeaders();
  assert.equal(h['X-App-Key'], 'app_test');
  assert.ok(h['X-Timestamp'] && h['X-Nonce'] && h['X-Signature']);
  assert.match(h['X-Signature'], /^[0-9a-f]{64}$/);
});

test('回调校验：正确签名通过，篡改 body 失败', () => {
  const h = nowHeaders({ timestamp: Date.now() });
  assert.equal(E.verifyCallback({ headers: h, rawBody: BODY, path: PATH, secret: SECRET }).code, 0);
  const bad = E.verifyCallback({ headers: h, rawBody: BODY + 'x', path: PATH, secret: SECRET });
  assert.equal(bad.code, E.ERROR_CODES.SIGNATURE_FAILED);
});

test('回调校验：错误 secret 失败，缺头返回参数错误', () => {
  const h = nowHeaders({ timestamp: Date.now() });
  assert.equal(E.verifyCallback({ headers: h, rawBody: BODY, path: PATH, secret: 'wrong-secret' }).code, E.ERROR_CODES.SIGNATURE_FAILED);
  assert.equal(E.verifyCallback({ headers: {}, rawBody: BODY, path: PATH, secret: SECRET }).code, E.ERROR_CODES.INVALID_PARAM);
});

test('回调校验：时间戳偏差超限被拒', () => {
  const h = nowHeaders({ timestamp: Date.now() - 10 * 60 * 1000 });
  assert.equal(E.verifyCallback({ headers: h, rawBody: BODY, path: PATH, secret: SECRET }).code, E.ERROR_CODES.TIMESTAMP_SKEW);
});

test('回调校验：nonce 重放被拒', () => {
  const seen = new Set();
  const h = nowHeaders({ timestamp: Date.now() });
  const args = { headers: h, rawBody: BODY, path: PATH, secret: SECRET, seenNonces: seen };
  assert.equal(E.verifyCallback(args).code, 0);
  assert.equal(E.verifyCallback(args).code, E.ERROR_CODES.NONCE_REPLAY);
});

test('响应解析：合法 / 非法 JSON / 业务失败码', () => {
  assert.equal(E.parseResponse(JSON.stringify({ code: 0, data: { ok: 1 } })).data.ok, 1);
  assert.equal(E.parseResponse('not json').code, E.ERROR_CODES.RESPONSE_INVALID);
  assert.equal(E.parseResponse('').code, E.ERROR_CODES.RESPONSE_INVALID);
  const fail = E.parseResponse(JSON.stringify({ code: 5001, message: '上游忙' }));
  assert.equal(fail.code, E.ERROR_CODES.UPSTREAM_ERROR);
  assert.equal(fail.externalCode, 5001);
});

test('错误分类与重试判定', () => {
  assert.equal(E.classifyError({ name: 'AbortError' }).code, E.ERROR_CODES.TIMEOUT);
  assert.equal(E.classifyError({ status: 429 }).code, E.ERROR_CODES.RATE_LIMITED);
  assert.equal(E.classifyError({ status: 503 }).code, E.ERROR_CODES.UPSTREAM_ERROR);
  assert.equal(E.classifyError({ status: 400 }).code, E.ERROR_CODES.INVALID_PARAM);
  assert.equal(E.classifyError({ code: 'ECONNREFUSED' }).code, E.ERROR_CODES.NETWORK_ERROR);
  assert.equal(E.isRetryable(E.ERROR_CODES.TIMEOUT), true);
  assert.equal(E.isRetryable(E.ERROR_CODES.INVALID_PARAM), false);
});

test('请求重试：首次成功，不触发 sleep', async () => {
  let sleeps = 0;
  const r = await E.requestWithRetry({
    url: 'http://example.test/orders',
    fetchImpl: mockFetch([{ body: JSON.stringify({ code: 0, data: { externalOrderId: 'E1' } }) }]),
    sleep: async () => {
      sleeps++;
    },
    logger: () => {}
  });
  assert.equal(r.code, 0);
  assert.equal(r.data.externalOrderId, 'E1');
  assert.equal(r.attempts, 1);
  assert.equal(sleeps, 0);
});

test('请求重试：网络失败一次后成功，attempts=2', async () => {
  let sleeps = 0;
  const r = await E.requestWithRetry({
    url: 'http://example.test/orders',
    retryMax: 2,
    fetchImpl: mockFetch([{ throw: Object.assign(new Error('connect refused'), { code: 'ECONNREFUSED' }) }, {}]),
    sleep: async () => {
      sleeps++;
    },
    logger: () => {}
  });
  assert.equal(r.code, 0);
  assert.equal(r.attempts, 2);
  assert.equal(sleeps, 1);
});

test('请求重试：持续超时后返回 TIMEOUT，attempts=3', async () => {
  const r = await E.requestWithRetry({
    url: 'http://example.test/orders',
    retryMax: 2,
    timeoutMs: 100,
    fetchImpl: mockFetch([{ throw: Object.assign(new Error('aborted'), { name: 'AbortError' }) }]),
    sleep: async () => {},
    logger: () => {}
  });
  assert.equal(r.code, E.ERROR_CODES.TIMEOUT);
  assert.equal(r.attempts, 3);
});

test('请求重试：4xx 不重试', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return { ok: false, status: 401, text: async () => 'unauthorized' };
  };
  const r = await E.requestWithRetry({
    url: 'http://example.test/orders',
    retryMax: 3,
    fetchImpl,
    sleep: async () => {},
    logger: () => {}
  });
  assert.equal(r.code, E.ERROR_CODES.INVALID_PARAM);
  assert.equal(r.attempts, 1);
  assert.equal(calls, 1);
});

test('请求重试：上游业务码非 0 可重试并最终失败', async () => {
  const r = await E.requestWithRetry({
    url: 'http://example.test/orders',
    retryMax: 1,
    fetchImpl: mockFetch([{ body: JSON.stringify({ code: 5001, message: '上游忙' }) }]),
    sleep: async () => {},
    logger: () => {}
  });
  assert.equal(r.code, E.ERROR_CODES.UPSTREAM_ERROR);
  assert.equal(r.externalCode, 5001);
  assert.equal(r.attempts, 2);
});

test('请求重试：每次重试重新签名（nonce 不复用）', async () => {
  const nonces = [];
  const signer = headers => {
    const signed = E.buildAuthHeaders({ appKey: 'app_test', secret: 's', method: 'POST', path: '/orders', body: '' });
    nonces.push(signed['X-Nonce']);
    return { ...headers, ...signed };
  };
  await E.requestWithRetry({
    url: 'http://example.test/orders',
    retryMax: 1,
    fetchImpl: mockFetch([{ throw: new Error('net') }, {}]),
    sleep: async () => {},
    logger: () => {},
    signer
  });
  assert.equal(nonces.length, 2);
  assert.notEqual(nonces[0], nonces[1]);
});

test('日志脱敏：手机号打码、密钥不落盘', () => {
  assert.equal(E.maskPhone('13900139000'), '139****9000');
  const line = E.safeLog({ action: 'dispatch', phone: '13900139000', secret: 'super-secret', appSecret: 'x' });
  assert.ok(!line.includes('super-secret'));
  assert.ok(!line.includes('appSecret'));
  assert.ok(line.includes('139****9000'));
});
