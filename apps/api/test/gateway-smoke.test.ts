import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createGatewayHandler, createGatewayServer } from '../src/app/index.js';
import { invokeGatewayRoute } from './helpers/invoke-gateway.js';

const originalCorsOrigins = process.env.CORS_ORIGINS;

test.before(() => {
  process.env.CORS_ORIGINS = 'https://one.example, https://two.example';
});

test.after(() => {
  if (originalCorsOrigins === undefined) {
    delete process.env.CORS_ORIGINS;
  } else {
    process.env.CORS_ORIGINS = originalCorsOrigins;
  }
});

test('gateway preflight echoes each allowed origin and required headers', async () => {
  const handler = createGatewayHandler();

  for (const origin of ['https://one.example', 'https://two.example']) {
    const response = await invokeGatewayRoute(handler, {
      method: 'OPTIONS',
      path: '/api/v1/health',
      headers: { origin },
    });

    assert.equal(response.statusCode, 204);
    assert.equal(response.headers['Access-Control-Allow-Origin'], origin);
    assert.equal(response.headers.Vary, 'Origin');
    assert.equal(
      response.headers['Access-Control-Allow-Headers'],
      'Authorization, Content-Type, X-Request-Id'
    );
    assert.equal(response.headers['Access-Control-Allow-Methods'], 'GET, POST, DELETE, OPTIONS');
  }
});

test('gateway does not authorize an unlisted origin', async () => {
  const response = await invokeGatewayRoute(createGatewayHandler(), {
    method: 'OPTIONS',
    path: '/api/v1/health',
    headers: { origin: 'https://blocked.example' },
  });

  assert.equal(response.statusCode, 204);
  assert.equal(response.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(response.headers.Vary, undefined);
});

test('gateway applies the selected CORS origin to ordinary responses', async () => {
  const response = await invokeGatewayRoute(createGatewayHandler(), {
    path: '/api/v1/health',
    headers: { origin: 'https://two.example' },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Access-Control-Allow-Origin'], 'https://two.example');
  assert.equal(response.headers.Vary, 'Origin');
});

test('gateway exposes only the supported core API over real HTTP', async (t) => {
  const server = createGatewayServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  );

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const requestJson = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${baseUrl}${path}`, init);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
    const body = await response.json();
    return { response, body };
  };

  for (const path of [
    '/api/v1/health',
    '/api/v1/auth/session',
    '/api/v1/strategy/catalog',
    '/api/v1/backtest/runs',
    '/api/v1/risk/workbench',
    '/api/v1/execution/ledger',
  ]) {
    const { response, body } = await requestJson(path);
    assert.equal(response.status, 200, path);
    assert.equal(typeof body, 'object', path);
    assert.notEqual(body, null, path);
  }

  for (const path of ['/api/v1/research/hub', '/api/v1/user-account', '/api/v1/notifications']) {
    const { response } = await requestJson(path);
    assert.equal(response.status, 404, path);
  }

  for (const [path, init] of [
    [
      '/api/v1/alpaca/broker/orders',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol: 'AAPL', qty: 1, side: 'buy', type: 'market' }),
      },
    ],
    ['/api/v1/alpaca/broker/orders/order-1', { method: 'DELETE' }],
  ] satisfies Array<[string, RequestInit]>) {
    const { response } = await requestJson(path, init);
    assert.equal(response.status, 404, `${init.method} ${path}`);
  }
});
