import assert from 'node:assert/strict';
import test from 'node:test';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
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
