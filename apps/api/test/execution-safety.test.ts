import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getExecutionPlan,
  listBrokerAccountSnapshots,
  listExecutionHandoffs,
} from '../src/app/routes/core-data.js';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
import { createGatewayConfig } from '../src/gateways/alpaca-config.js';
import { submitBrokerOrders } from '../src/gateways/broker-orders.js';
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

test('defaults the server broker adapter to simulated', () => {
  assert.equal(createGatewayConfig().brokerAdapter, 'simulated');
});

test('requires an approved execution plan for direct broker submission', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const response = await invokeGatewayRoute(alpacaHandler(), {
    method: 'POST',
    path: '/api/v1/broker/orders',
    body: {
      orders: [{ symbol: 'AAPL', side: 'BUY', qty: 1, clientOrderId: 'caller-owned-id' }],
    },
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json.code, 'EXECUTION_PLAN_REQUIRED');
  assert.equal(upstreamCalls, 0);
});

test('materializes terminal handoffs as execution plans with server-owned order ids', async () => {
  const handler = alpacaHandler();
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'amd', side: 'buy', orderType: 'limit', qty: 2.5, price: 125.5 },
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.json.planId, /^plan-terminal-/);
  const detail = await invokeGatewayRoute(handler, {
    path: `/api/v1/execution/plans/${response.json.planId}`,
  });
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.json.plan.handoffId, response.json.handoffId);
  assert.equal(detail.json.plan.riskStatus, 'approved');
  assert.equal(detail.json.plan.approvalState, response.json.approvalState);
  assert.equal(detail.json.plan.orders[0].symbol, 'AMD');
  assert.equal(detail.json.plan.orders[0].orderType, 'limit');
  assert.equal(detail.json.plan.orders[0].price, 125.5);
  assert.equal(detail.json.plan.metadata.source, 'trading-terminal');
  assert.match(detail.json.plan.orders[0].clientOrderId, /^qp-[A-Za-z0-9_-]+$/);
});

test('terminal request ids return the same server plan and reject conflicting reuse', async () => {
  const handler = alpacaHandler();
  const beforeHandoffs = listExecutionHandoffs().handoffs.length;
  const request = {
    symbol: 'AAPL',
    side: 'buy',
    orderType: 'market',
    qty: 1,
    source: 'live-intent',
    mode: 'live',
    requestId: 'local-intent-123',
  };
  const first = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: request,
  });
  const retry = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: request,
  });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json.planId, first.json.planId);
  assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs + 1);

  const conflict = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { ...request, qty: 2 },
  });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json.code, 'TRADING_REQUEST_ID_REUSED');
  assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs + 1);

  const cancelled = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${first.json.planId}/cancel`,
    body: {
      reason: 'operator cancelled before submission',
      requestId: 'attempted-request-id-overwrite',
      requestScope: 'attempted-scope-overwrite',
      requestFingerprint: 'attempted-fingerprint-overwrite',
    },
  });
  assert.equal(cancelled.statusCode, 200);

  const retryAfterAction = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: request,
  });
  assert.equal(retryAfterAction.statusCode, 200);
  assert.equal(retryAfterAction.json.planId, first.json.planId);
  assert.equal(listExecutionHandoffs().handoffs.length, beforeHandoffs + 1);
});

test('execution approval submits only plan-owned orders and records broker state', async () => {
  const submitted: unknown[][] = [];
  const handler = alpacaHandler({
    submitBrokerOrders: async (orders: unknown[]) => {
      submitted.push(orders);
      const order = orders[0] as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        message: 'broker accepted plan',
        orders: [{ ...order, id: 'broker-amd-1', status: 'accepted', source: 'alpaca' }],
        rejectedOrders: [],
        snapshot: {
          connected: true,
          message: 'broker state synced',
          account: { cash: 9900, buyingPower: 19_800, equity: 20_000 },
          positions: [],
          orders: [],
        },
      };
    },
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'AMD', side: 'buy', orderType: 'market', qty: 1 },
  });
  const snapshotsBefore = listBrokerAccountSnapshots().length;
  const approved = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {
      orders: [{ symbol: 'TSLA', side: 'SELL', qty: 999, clientOrderId: 'caller-forged' }],
    },
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(approved.json.plan.lifecycleStatus, 'submitted');
  assert.equal(approved.json.brokerResult.message, 'broker accepted plan');
  assert.equal(submitted.length, 1);
  assert.equal((submitted[0][0] as Record<string, unknown>).symbol, 'AMD');
  assert.notEqual((submitted[0][0] as Record<string, unknown>).clientOrderId, 'caller-forged');
  assert.equal(listBrokerAccountSnapshots().length, snapshotsBefore + 1);
  assert.equal(listBrokerAccountSnapshots()[0].executionPlanId, created.json.planId);
});

test('paper plans cannot be approved through a live broker configuration', async () => {
  let brokerCalls = 0;
  const handler = alpacaHandler({
    tradingMode: 'live',
    alpacaUsePaper: false,
    liveTradingAck: 'I_UNDERSTAND_LIVE_TRADING_RISK',
    submitBrokerOrders: async (orders: Record<string, unknown>[]) => {
      brokerCalls += 1;
      return {
        ok: true,
        status: 200,
        message: 'live broker accepted plan',
        orders: [{ ...orders[0], id: 'live-1', status: 'accepted', source: 'alpaca' }],
        rejectedOrders: [],
        snapshot: {
          connected: true,
          message: 'broker state synced',
          account: { cash: 100, buyingPower: 200, equity: 300 },
          positions: [],
          orders: [],
        },
      };
    },
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'AMD', side: 'buy', orderType: 'market', qty: 1 },
  });
  const approved = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(approved.statusCode, 409);
  assert.equal(approved.json.code, 'EXECUTION_PLAN_MODE_MISMATCH');
  assert.equal(brokerCalls, 0);

  const liveCreated = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'AMD', side: 'buy', orderType: 'market', qty: 1, mode: 'live' },
  });
  const liveApproved = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${liveCreated.json.planId}/approve`,
    body: {},
  });
  assert.equal(liveApproved.statusCode, 200);
  assert.equal(liveApproved.json.plan.mode, 'live');
  assert.equal(brokerCalls, 1);
});

test('execution approval reserves a plan before awaiting the broker', async () => {
  let releaseBroker!: () => void;
  const brokerStarted = new Promise<void>((resolve) => {
    releaseBroker = resolve;
  });
  let brokerCalls = 0;
  const handler = alpacaHandler({
    submitBrokerOrders: async (orders: Record<string, unknown>[]) => {
      brokerCalls += 1;
      await brokerStarted;
      return {
        ok: true,
        status: 200,
        message: 'broker accepted plan',
        orders: [{ ...orders[0], id: 'broker-lock-1', status: 'accepted', source: 'alpaca' }],
        rejectedOrders: [],
        snapshot: {
          connected: true,
          message: 'broker state synced',
          account: { cash: 100, buyingPower: 200, equity: 300 },
          positions: [],
          orders: [],
        },
      };
    },
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'AMD', side: 'buy', orderType: 'market', qty: 1 },
  });
  const firstApproval = invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  await new Promise((resolve) => setImmediate(resolve));
  const secondApproval = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(secondApproval.statusCode, 409);
  assert.equal(secondApproval.json.code, 'EXECUTION_PLAN_NOT_ACTIONABLE');
  assert.equal(brokerCalls, 1);
  releaseBroker();
  assert.equal((await firstApproval).statusCode, 200);
});

test('failed remote approval keeps the plan actionable and records the failure', async () => {
  const handler = alpacaHandler({
    submitBrokerOrders: async () => ({
      ok: false,
      status: 502,
      message: 'broker unavailable',
      orders: [],
      rejectedOrders: [],
      snapshot: {
        connected: false,
        message: 'broker unavailable',
        account: null,
        positions: [],
        orders: [],
      },
    }),
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'INTC', side: 'sell', orderType: 'market', qty: 1 },
  });
  const approved = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(approved.statusCode, 502);
  assert.equal(approved.json.code, 'BROKER_SUBMISSION_FAILED');
  assert.equal(approved.json.plan.approvalState, 'required');
  assert.equal(approved.json.plan.lifecycleStatus, 'awaiting_approval');
  assert.equal(approved.json.brokerResult.message, 'broker unavailable');
});

test('partial broker acknowledgement freezes the plan instead of resubmitting accepted orders', async () => {
  let brokerCalls = 0;
  const handler = alpacaHandler({
    submitBrokerOrders: async (orders: Record<string, unknown>[]) => {
      brokerCalls += 1;
      return {
        ok: false,
        status: 207,
        code: 'BROKER_SUBMISSION_FAILED',
        message: 'Broker accepted 1 order(s) and rejected 1.',
        orders: [{ ...orders[0], id: 'accepted-1', status: 'accepted', source: 'alpaca' }],
        rejectedOrders: [{ ...orders[1], status: 'rejected', source: 'alpaca' }],
        snapshot: {
          connected: true,
          message: 'broker state synced',
          account: { cash: 100, buyingPower: 200, equity: 300 },
          positions: [],
          orders: [],
        },
      };
    },
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'AMD', side: 'buy', orderType: 'market', qty: 1 },
  });
  const plan = getExecutionPlan(created.json.planId)?.plan;
  assert.ok(plan);
  plan.orders.push({
    ...plan.orders[0],
    symbol: 'MSFT',
    clientOrderId: 'qp-partial-msft-2',
  });
  plan.orderCount = 2;

  const firstApproval = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(firstApproval.statusCode, 207);
  assert.equal(firstApproval.json.plan.status, 'blocked');
  assert.equal(firstApproval.json.plan.lifecycleStatus, 'failed');

  const retry = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(retry.statusCode, 409);
  assert.equal(retry.json.code, 'EXECUTION_PLAN_NOT_ACTIONABLE');
  assert.equal(brokerCalls, 1);
});

test('thrown broker dependencies fail closed and freeze the uncertain plan', async () => {
  let brokerCalls = 0;
  const handler = alpacaHandler({
    submitBrokerOrders: async () => {
      brokerCalls += 1;
      throw new Error('secret upstream failure');
    },
  });
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'ORCL', side: 'buy', orderType: 'market', qty: 1 },
  });
  const approved = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(approved.statusCode, 502);
  assert.equal(approved.json.code, 'BROKER_SUBMISSION_FAILED');
  assert.equal(approved.json.plan.approvalState, 'required');
  assert.equal(approved.json.plan.status, 'blocked');
  assert.equal(approved.json.plan.lifecycleStatus, 'failed');
  assert.equal(approved.json.brokerResult.uncertain, true);
  assert.equal(JSON.stringify(approved.json).includes('secret upstream failure'), false);
  const retry = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(retry.statusCode, 409);
  assert.equal(retry.json.code, 'EXECUTION_PLAN_NOT_ACTIONABLE');
  assert.equal(brokerCalls, 1);
});

test('remote adapters reject invalid plan order schemas before upstream access', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const invalidOrders = [
    { symbol: 'AAPL;DROP', side: 'BUY', qty: 1, clientOrderId: 'qp-valid' },
    { symbol: 'AAPL', side: 'HOLD', qty: 1, clientOrderId: 'qp-valid' },
    {
      symbol: 'AAPL',
      side: 'BUY',
      qty: 1,
      orderType: 'limit',
      clientOrderId: 'qp-valid',
    },
    { symbol: 'AAPL', side: 'BUY', qty: 1, clientOrderId: 'caller-owned' },
  ];
  for (const order of invalidOrders) {
    const result = await submitBrokerOrders(
      createGatewayConfig({
        brokerAdapter: 'alpaca',
        alpacaKeyId: 'key',
        alpacaSecretKey: 'secret',
      }),
      [order]
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.code, 'INVALID_EXECUTION_PLAN_ORDERS');
  }
  assert.equal(upstreamCalls, 0);
});

test('custom-http submits a narrow validated plan payload instead of proxying extra fields', async () => {
  const requestBodies: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/orders')) {
      requestBodies.push(JSON.parse(String(init?.body)));
      return Response.json({
        message: 'private upstream detail token=secret',
        orders: [
          {
            id: 'custom-1',
            clientOrderId: 'qp-custom-1',
            symbol: 'AAPL',
            side: 'BUY',
            qty: 1,
            status: 'accepted',
          },
        ],
        rejectedOrders: [],
      });
    }
    return Response.json({
      account: { cash: 100, buyingPower: 200, equity: 300 },
      positions: [
        {
          symbol: 'AAPL',
          qty: '2',
          avgCost: '100',
          marketValue: '220',
          privateField: 'must not persist',
        },
      ],
      orders: [],
      privateField: 'must not persist',
    });
  };
  const result = await submitBrokerOrders(
    createGatewayConfig({
      tradingMode: 'paper',
      brokerAdapter: 'custom-http',
      brokerUpstreamUrl: 'https://broker.example',
    }),
    [
      {
        symbol: 'AAPL',
        side: 'BUY',
        qty: 1,
        orderType: 'limit',
        price: 125.5,
        clientOrderId: 'qp-custom-1',
        callerInjected: { approval: true },
      },
    ]
  );
  assert.equal(result.ok, true);
  assert.equal(result.message.includes('private upstream detail'), false);
  assert.deepEqual(result.snapshot.positions, [
    { symbol: 'AAPL', qty: 2, avgCost: 100, marketValue: 220 },
  ]);
  assert.equal(JSON.stringify(result.snapshot).includes('privateField'), false);
  assert.deepEqual(requestBodies, [
    {
      orders: [
        {
          symbol: 'AAPL',
          side: 'BUY',
          qty: 1,
          orderType: 'limit',
          price: 125.5,
          clientOrderId: 'qp-custom-1',
        },
      ],
    },
  ]);
});

function alpacaAcceptedOrder(clientOrderId: string, symbol: string, qty = '1') {
  return {
    id: `alpaca-${symbol}`,
    client_order_id: clientOrderId,
    side: 'buy',
    symbol,
    qty,
    filled_qty: '0',
    filled_avg_price: '0',
    status: 'accepted',
    submitted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function alpacaOrderConfig() {
  return createGatewayConfig({
    tradingMode: 'paper',
    brokerAdapter: 'alpaca',
    alpacaUsePaper: true,
    alpacaKeyId: 'test-key',
    alpacaSecretKey: 'test-secret',
  });
}

function brokerStateResponse() {
  return Response.json({ cash: '1000', buying_power: '2000', equity: '3000' });
}

test('internal Alpaca submission preserves partial results across a network failure', async () => {
  const submittedBodies: Record<string, unknown>[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/v2/account')) return brokerStateResponse();
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    submittedBodies.push(body);
    if (submittedBodies.length === 2) throw new Error('network secret=test-secret');
    return Response.json(
      alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty))
    );
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-network-aapl-1' },
    { symbol: 'TSLA', qty: 2, side: 'SELL', clientOrderId: 'qp-network-tsla-2' },
    { symbol: 'MSFT', qty: 3, side: 'BUY', clientOrderId: 'qp-network-msft-3' },
  ]);
  assert.equal(result.status, 207);
  assert.equal(result.ok, false);
  assert.equal(result.uncertain, true);
  assert.deepEqual(
    result.orders.map((order) => order.symbol),
    ['AAPL', 'MSFT']
  );
  assert.equal(result.rejectedOrders[0].clientOrderId, 'qp-network-tsla-2');
  assert.equal(JSON.stringify(result).includes('network secret'), false);
  assert.equal(JSON.stringify(result).includes('test-secret'), false);
});

test('internal Alpaca submission returns a complete rejection on network failure', async () => {
  globalThis.fetch = async (input) => {
    if (String(input).endsWith('/v2/account')) return brokerStateResponse();
    throw new Error('socket closed with test-secret');
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-network-aapl-1' },
    { symbol: 'TSLA', qty: 2, side: 'SELL', clientOrderId: 'qp-network-tsla-2' },
  ]);
  assert.equal(result.status, 502);
  assert.deepEqual(result.orders, []);
  assert.equal(result.rejectedOrders.length, 2);
  assert.equal(JSON.stringify(result).includes('test-secret'), false);
});

test('internal Alpaca submission isolates non-2xx failures and continues the batch', async () => {
  let orderCalls = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/v2/account')) return brokerStateResponse();
    orderCalls += 1;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (orderCalls === 1) return Response.json({ private: 'broker detail' }, { status: 422 });
    return Response.json(
      alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty))
    );
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-http-aapl-1' },
    { symbol: 'MSFT', qty: 1, side: 'BUY', clientOrderId: 'qp-http-msft-2' },
  ]);
  assert.equal(result.status, 207);
  assert.equal(result.orders[0].symbol, 'MSFT');
  assert.equal(result.rejectedOrders[0].tag, 'HTTP 422');
  assert.equal(result.uncertain, undefined);
  assert.equal(JSON.stringify(result).includes('broker detail'), false);
});

test('internal Alpaca submission freezes ambiguous 5xx responses', async () => {
  globalThis.fetch = async (input) => {
    if (!String(input).endsWith('/v2/orders')) return brokerStateResponse();
    return Response.json({ message: 'upstream failed after receipt' }, { status: 500 });
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-http-500-aapl-1' },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.uncertain, true);
});

test('internal Alpaca submission preserves server-owned ids across retries', async () => {
  const submittedIds: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/v2/account')) return brokerStateResponse();
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    submittedIds.push(String(body.client_order_id));
    return Response.json(
      alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty))
    );
  };
  const order = { symbol: 'NVDA', qty: 3, side: 'BUY' as const, clientOrderId: 'qp-retry-nvda-1' };
  await submitBrokerOrders(alpacaOrderConfig(), [order]);
  await submitBrokerOrders(alpacaOrderConfig(), [order]);
  assert.deepEqual(submittedIds, ['qp-retry-nvda-1', 'qp-retry-nvda-1']);
});

test('internal Alpaca submission rejects invalid upstream payloads and continues', async () => {
  const invalidPayloads = [
    { secret: 'raw-upstream-secret' },
    [],
    { ...alpacaAcceptedOrder('qp-schema-aapl-1', 'AAPL'), id: ' ' },
  ];
  for (const invalidPayload of invalidPayloads) {
    let orderCalls = 0;
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/v2/account')) return brokerStateResponse();
      orderCalls += 1;
      if (orderCalls === 1) return Response.json(invalidPayload);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json(
        alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty))
      );
    };
    const result = await submitBrokerOrders(alpacaOrderConfig(), [
      { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-schema-aapl-1' },
      { symbol: 'MSFT', qty: 1, side: 'BUY', clientOrderId: 'qp-schema-msft-2' },
    ]);
    assert.equal(result.status, 207);
    assert.deepEqual(
      result.orders.map((order) => order.symbol),
      ['MSFT']
    );
    assert.equal(result.rejectedOrders[0].tag, 'invalid upstream response');
    assert.equal(JSON.stringify(result).includes('raw-upstream-secret'), false);
  }
});

test('internal Alpaca submission rejects mismatched client order ids and continues', async () => {
  let orderCalls = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/v2/account')) return brokerStateResponse();
    orderCalls += 1;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const clientOrderId =
      orderCalls === 1 ? 'qp-different-client-id' : String(body.client_order_id);
    return Response.json(alpacaAcceptedOrder(clientOrderId, String(body.symbol), String(body.qty)));
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-expected-aapl-1' },
    { symbol: 'MSFT', qty: 1, side: 'BUY', clientOrderId: 'qp-expected-msft-2' },
  ]);
  assert.equal(result.status, 207);
  assert.deepEqual(
    result.orders.map((order) => order.clientOrderId),
    ['qp-expected-msft-2']
  );
  assert.equal(result.rejectedOrders[0].tag, 'invalid upstream response');
});

test('internal broker submission rejects terminal failure acknowledgements', async () => {
  globalThis.fetch = async (input, init) => {
    if (!String(input).endsWith('/v2/orders')) return brokerStateResponse();
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      ...alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty)),
      status: 'rejected',
    });
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-rejected-aapl-1' },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.equal(result.orders.length, 0);
  assert.equal(result.rejectedOrders[0].tag, 'invalid upstream response');

  globalThis.fetch = async (input) => {
    if (String(input).endsWith('/orders')) {
      return Response.json({
        orders: [
          {
            id: 'custom-rejected-1',
            clientOrderId: 'qp-rejected-aapl-1',
            symbol: 'AAPL',
            side: 'BUY',
            qty: 1,
            status: 'rejected',
          },
        ],
        rejectedOrders: [],
      });
    }
    return Response.json({
      account: { cash: 100, buyingPower: 200, equity: 300 },
      positions: [],
      orders: [],
    });
  };
  const customResult = await submitBrokerOrders(
    createGatewayConfig({
      tradingMode: 'paper',
      brokerAdapter: 'custom-http',
      brokerUpstreamUrl: 'https://broker.example',
    }),
    [{ symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-rejected-aapl-1' }]
  );
  assert.equal(customResult.ok, false);
  assert.equal(customResult.uncertain, true);

  globalThis.fetch = async (input) => {
    if (String(input).endsWith('/orders')) {
      return Response.json({
        orders: [],
        rejectedOrders: [
          {
            clientOrderId: 'qp-partial-reject-aapl-1',
            symbol: 'AAPL',
            side: 'BUY',
            qty: 1,
            status: 'rejected',
          },
        ],
      });
    }
    return Response.json({
      account: { cash: 100, buyingPower: 200, equity: 300 },
      positions: [],
      orders: [],
    });
  };
  const partialRejection = await submitBrokerOrders(
    createGatewayConfig({
      tradingMode: 'paper',
      brokerAdapter: 'custom-http',
      brokerUpstreamUrl: 'https://broker.example',
    }),
    [
      { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-partial-reject-aapl-1' },
      { symbol: 'MSFT', qty: 1, side: 'BUY', clientOrderId: 'qp-unknown-msft-2' },
    ]
  );
  assert.equal(partialRejection.ok, false);
  assert.equal(partialRejection.uncertain, true);
});

test('Alpaca broker snapshots include normalized account, positions, and orders', async () => {
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/v2/account')) {
      return Response.json({ cash: '1000', buying_power: '2000', equity: '3000' });
    }
    if (url.endsWith('/v2/positions')) {
      return Response.json([
        {
          symbol: 'AAPL',
          qty: '2',
          avg_entry_price: '100',
          market_value: '220',
          private_field: 'must not persist',
        },
      ]);
    }
    if (url.includes('/v2/orders?')) {
      return Response.json([alpacaAcceptedOrder('qp-snapshot-aapl-1', 'AAPL', '1')]);
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json(
      alpacaAcceptedOrder(String(body.client_order_id), String(body.symbol), String(body.qty))
    );
  };
  const result = await submitBrokerOrders(alpacaOrderConfig(), [
    { symbol: 'AAPL', qty: 1, side: 'BUY', clientOrderId: 'qp-snapshot-aapl-1' },
  ]);
  assert.equal(result.snapshot.connected, true);
  assert.deepEqual(result.snapshot.account, { cash: 1000, buyingPower: 2000, equity: 3000 });
  assert.deepEqual(result.snapshot.positions, [
    { symbol: 'AAPL', qty: 2, avgCost: 100, marketValue: 220 },
  ]);
  assert.equal(result.snapshot.orders[0].clientOrderId, 'qp-snapshot-aapl-1');
  assert.equal(JSON.stringify(result.snapshot).includes('private_field'), false);
});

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

  const submit = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/broker/orders',
    body: { orders: [] },
  });
  assert.equal(submit.statusCode, 409);
  assert.equal(submit.json.code, 'EXECUTION_PLAN_REQUIRED');

  const cancel = await invokeGatewayRoute(handler, {
    method: 'DELETE',
    path: '/api/v1/broker/orders/order-1',
  });
  assert.equal(cancel.statusCode, 409);
  assert.equal(cancel.json.code, 'SIMULATED_BROKER_LOCAL_ONLY');
  assert.equal(upstreamCalls, 0);
});

test('requires an execution plan before resolving unsupported submit adapters', async () => {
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

  assert.equal(response.statusCode, 409);
  assert.equal(response.json.code, 'EXECUTION_PLAN_REQUIRED');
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
    { body: { symbol: 'AAPL;DROP', side: 'buy', orderType: 'market', qty: 1 } },
    { body: { symbol: 'AAPL', side: 'hold', orderType: 'market', qty: 1 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'iceberg', qty: 1 } },
    { body: { symbol: 'AAPL', side: 'buy', orderType: 'market', qty: 1, mode: 'preview' } },
    {
      body: {
        symbol: 'AAPL',
        side: 'buy',
        orderType: 'market',
        qty: 1,
        requestId: 'invalid request id',
      },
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
