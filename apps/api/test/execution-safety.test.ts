import assert from 'node:assert/strict';
import test from 'node:test';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
import { createGatewayConfig } from '../src/gateways/alpaca-config.js';
import { signToken } from '../src/modules/auth/jwt-service.js';
import { evaluateExecutionPolicy } from '../src/modules/risk/execution-policy.js';
import { invokeGatewayRoute } from './helpers/invoke-gateway.js';

const originalFetch = globalThis.fetch;
const originalJwtSecret = process.env.JWT_SECRET;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test.after(() => {
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
});

function alpacaHandler(overrides: Record<string, unknown> = {}) {
  return createGatewayHandler({
    tradingMode: 'paper',
    brokerAdapter: 'alpaca',
    alpacaUsePaper: true,
    alpacaKeyId: 'test-key',
    alpacaSecretKey: 'test-secret',
    ...overrides,
  });
}

test('execution policy checks permission, endpoint mode, live acknowledgement, and kill switch', () => {
  const paperConfig = createGatewayConfig({
    tradingMode: 'paper',
    brokerAdapter: 'alpaca',
    alpacaUsePaper: true,
    alpacaKeyId: 'test-key',
    alpacaSecretKey: 'test-secret',
  });
  assert.deepEqual(
    evaluateExecutionPolicy({ config: paperConfig, permissions: ['dashboard:read'] }),
    {
      allowed: false,
      status: 403,
      code: 'EXECUTION_PERMISSION_REQUIRED',
      message: 'The execution:approve permission is required for broker mutations.',
    }
  );

  const liveEndpointInSimulatedMode = createGatewayConfig({
    tradingMode: 'simulated',
    brokerAdapter: 'alpaca',
    alpacaUsePaper: false,
    alpacaKeyId: 'test-key',
    alpacaSecretKey: 'test-secret',
  });
  const mismatch = evaluateExecutionPolicy({
    config: liveEndpointInSimulatedMode,
    permissions: ['execution:approve'],
  });
  assert.equal(mismatch.allowed, false);
  if (!mismatch.allowed) {
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.code, 'TRADING_MODE_MISMATCH');
  }

  const liveWithoutAck = createGatewayConfig({
    tradingMode: 'live',
    brokerAdapter: 'alpaca',
    alpacaUsePaper: false,
    alpacaKeyId: 'test-key',
    alpacaSecretKey: 'test-secret',
    liveTradingAck: '',
  });
  const disabled = evaluateExecutionPolicy({
    config: liveWithoutAck,
    permissions: ['execution:approve'],
  });
  assert.equal(disabled.allowed, false);
  if (!disabled.allowed) assert.equal(disabled.code, 'LIVE_TRADING_DISABLED');

  const killSwitched = evaluateExecutionPolicy({
    config: paperConfig,
    permissions: null,
    killSwitchActive: true,
  });
  assert.equal(killSwitched.allowed, false);
  if (!killSwitched.allowed) assert.equal(killSwitched.code, 'KILL_SWITCH_ACTIVE');

  assert.deepEqual(evaluateExecutionPolicy({ config: paperConfig, permissions: null }), {
    allowed: true,
  });
});

test('blocks a simulated-mode order before it reaches the live Alpaca endpoint', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = alpacaHandler({
    tradingMode: 'simulated',
    alpacaUsePaper: false,
    liveTradingAck: '',
  });

  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/broker/orders',
    body: { orders: [{ symbol: 'AAPL', qty: 1, side: 'BUY' }] },
  });

  assert.equal(response.statusCode, 409);
  assert.match(response.json.code, /LIVE_TRADING_DISABLED|TRADING_MODE_MISMATCH/);
  assert.equal(upstreamCalls, 0);
});

test('does not expose raw Alpaca order mutation routes', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = alpacaHandler();

  for (const request of [
    { method: 'POST', path: '/api/v1/alpaca/broker/orders', body: { orders: [] } },
    { method: 'DELETE', path: '/api/v1/alpaca/broker/orders/order-1' },
  ]) {
    const response = await invokeGatewayRoute(handler, request);
    assert.equal(response.statusCode, 404, `${request.method} ${request.path}`);
  }
  assert.equal(upstreamCalls, 0);
});

test('keeps Alpaca market-data routes available', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ snapshots: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const handler = alpacaHandler();

  const response = await invokeGatewayRoute(handler, {
    path: '/api/v1/alpaca/market/snapshots?symbols=AAPL',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(upstreamCalls, 1);
});

test('requires execution approval permission for unified submit and cancel', async () => {
  process.env.JWT_SECRET = 'execution-safety-test-secret';
  const token = await signToken({ userId: 'read-only-user', permissions: ['dashboard:read'] });
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = alpacaHandler();

  for (const request of [
    {
      method: 'POST',
      path: '/api/v1/broker/orders',
      body: { orders: [{ symbol: 'AAPL', qty: 1, side: 'BUY' }] },
    },
    { method: 'DELETE', path: '/api/v1/broker/orders/order-1' },
  ]) {
    const response = await invokeGatewayRoute(handler, {
      ...request,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.statusCode, 403, `${request.method} ${request.path}`);
    assert.equal(response.json.code, 'EXECUTION_PERMISSION_REQUIRED');
  }
  assert.equal(upstreamCalls, 0);
});

test('keeps the simulated adapter local-only for unified HTTP mutations', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = createGatewayHandler({
    tradingMode: 'simulated',
    brokerAdapter: 'simulated',
  });

  for (const request of [
    { method: 'POST', path: '/api/v1/broker/orders', body: { orders: [] } },
    { method: 'DELETE', path: '/api/v1/broker/orders/order-1' },
  ]) {
    const response = await invokeGatewayRoute(handler, request);
    assert.equal(response.statusCode, 409, `${request.method} ${request.path}`);
    assert.equal(response.json.code, 'SIMULATED_BROKER_LOCAL_ONLY');
  }
  assert.equal(upstreamCalls, 0);
});

test('rejects unsupported broker adapters without upstream access', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = createGatewayHandler({
    tradingMode: 'simulated',
    brokerAdapter: 'unknown-adapter',
  });

  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/broker/orders',
    body: { orders: [] },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json.code, 'UNSUPPORTED_BROKER_ADAPTER');
  assert.equal(upstreamCalls, 0);
});
