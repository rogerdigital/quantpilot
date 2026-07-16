import assert from 'node:assert/strict';
import test from 'node:test';
import { listExecutionHandoffs } from '../src/app/routes/core-data.js';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
import { createGatewayConfig } from '../src/gateways/alpaca-config.js';
import { signToken } from '../src/modules/auth/jwt-service.js';
import { evaluateExecutionPolicy } from '../src/modules/risk/execution-policy.js';
import { resetKillSwitch, resetRiskParameters } from '../src/modules/risk/risk-state.js';
import { invokeGatewayRoute } from './helpers/invoke-gateway.js';

const originalFetch = globalThis.fetch;
const originalJwtSecret = process.env.JWT_SECRET;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  resetKillSwitch();
  resetRiskParameters();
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
    evaluateExecutionPolicy({
      config: paperConfig,
      permissions: [],
      killSwitchActive: false,
    }),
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
  const missingPermissionBeforeLiveGate = evaluateExecutionPolicy({
    config: liveEndpointInSimulatedMode,
    permissions: [],
    killSwitchActive: false,
  });
  assert.equal(missingPermissionBeforeLiveGate.allowed, false);
  if (!missingPermissionBeforeLiveGate.allowed) {
    assert.equal(missingPermissionBeforeLiveGate.code, 'EXECUTION_PERMISSION_REQUIRED');
  }

  const disabledLiveEndpoint = evaluateExecutionPolicy({
    config: liveEndpointInSimulatedMode,
    permissions: ['execution:approve'],
    killSwitchActive: false,
  });
  assert.equal(disabledLiveEndpoint.allowed, false);
  if (!disabledLiveEndpoint.allowed) {
    assert.equal(disabledLiveEndpoint.status, 409);
    assert.equal(disabledLiveEndpoint.code, 'LIVE_TRADING_DISABLED');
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
    killSwitchActive: false,
  });
  assert.equal(disabled.allowed, false);
  if (!disabled.allowed) assert.equal(disabled.code, 'LIVE_TRADING_DISABLED');

  const killSwitched = evaluateExecutionPolicy({
    config: paperConfig,
    permissions: ['execution:approve'],
    killSwitchActive: true,
  });
  assert.equal(killSwitched.allowed, false);
  if (!killSwitched.allowed) assert.equal(killSwitched.code, 'KILL_SWITCH_ACTIVE');

  assert.deepEqual(
    evaluateExecutionPolicy({
      config: paperConfig,
      permissions: ['execution:approve'],
      killSwitchActive: false,
    }),
    { allowed: true }
  );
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
  assert.equal(response.json.code, 'LIVE_TRADING_DISABLED');
  assert.equal(upstreamCalls, 0);
});

test('rejects malformed cancel paths before upstream access', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(null, { status: 204 });
  };
  const handler = alpacaHandler();

  for (const path of ['/api/v1/broker/orders/', '/api/v1/broker/orders/order-1/nested']) {
    const response = await invokeGatewayRoute(handler, { method: 'DELETE', path });
    assert.equal(response.statusCode, 404, path);
  }
  assert.equal(upstreamCalls, 0);
});

test('accepts exactly one non-empty cancel order id for the local operator', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(null, { status: 204 });
  };
  const handler = alpacaHandler();

  const response = await invokeGatewayRoute(handler, {
    method: 'DELETE',
    path: '/api/v1/broker/orders/order-1',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(upstreamCalls, 1);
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

test('active kill switch blocks terminal submit and unified broker mutations', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const handler = alpacaHandler();
  const beforeHandoffs = listExecutionHandoffs().handoffs.length;

  const activation = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, activatedBy: 'test-operator', reason: 'safety test' },
  });
  assert.equal(activation.statusCode, 200);

  try {
    for (const request of [
      {
        method: 'POST',
        path: '/api/v1/trading/orders',
        body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1 },
      },
      {
        method: 'POST',
        path: '/api/v1/broker/orders',
        body: { orders: [{ symbol: 'AAPL', qty: 1, side: 'BUY' }] },
      },
      { method: 'DELETE', path: '/api/v1/broker/orders/order-1' },
    ]) {
      const response = await invokeGatewayRoute(handler, request);
      assert.equal(response.statusCode, 409, `${request.method} ${request.path}`);
      assert.equal(response.json.code, 'KILL_SWITCH_ACTIVE');
    }

    assert.equal(upstreamCalls, 0);
    assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs);
  } finally {
    await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/risk/kill-switch',
      body: { active: false },
    });
  }
});

test('terminal orders reject invalid numeric inputs before appending a handoff', async () => {
  const handler = alpacaHandler();
  const beforeHandoffs = listExecutionHandoffs().handoffs.length;
  const requests = [
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: '1' } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: null } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 'NaN' } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 0 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: -1 } },
    { rawBody: '{"symbol":"AAPL","side":"buy","orderType":"market","qty":1e999}' },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1, price: '10' } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1, price: null } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1, price: 0 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1, price: -1 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'limit', qty: 1 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'limit', qty: 1, price: 'NaN' } },
    {
      rawBody: '{"symbol":"AAPL","side":"buy","orderType":"limit","qty":1,"price":1e999}',
    },
  ];

  for (const request of requests) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/trading/orders',
      ...request,
    });
    assert.equal(response.statusCode, 400, JSON.stringify(request));
  }

  assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs);
});

test('terminal orders report notional overflow without appending a handoff', async () => {
  const handler = alpacaHandler();
  const beforeHandoffs = listExecutionHandoffs().handoffs.length;

  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: {
      symbol: 'AAPL',
      side: 'buy',
      orderType: 'market',
      qty: Number.MAX_VALUE,
      price: 2,
    },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json.code, 'INVALID_ORDER_NOTIONAL');
  assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs);
});
