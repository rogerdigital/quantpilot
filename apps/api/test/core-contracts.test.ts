import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrokerAccountSnapshotRecord } from '../../../packages/shared-types/src/trading.js';
import {
  assessExecutionCandidate,
  createBacktestRun,
  deriveRiskPosture,
} from '../src/app/routes/core-data.js';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
import { apiCache, shouldCache } from '../src/middleware/cache.js';
import { signToken } from '../src/modules/auth/jwt-service.js';
import {
  getKillSwitch,
  getRiskParameters,
  resetKillSwitch,
  resetRiskParameters,
  updateRiskParameters,
} from '../src/modules/risk/risk-state.js';
import { invokeGatewayRoute } from './helpers/invoke-gateway.js';

const defaults = {
  maxPositionWeightPct: 20,
  maxDailyLossPct: 3,
  maxDrawdownPct: 10,
  requireApprovalAboveNotional: 25000,
};

const handler = createGatewayHandler({
  tradingMode: 'simulated',
  brokerAdapter: 'simulated',
});

function resetRiskState() {
  apiCache.clear();
  resetKillSwitch();
  resetRiskParameters();
}

test.beforeEach(resetRiskState);
test.afterEach(resetRiskState);

test('kill switch endpoint and risk workbench expose the same current state', async () => {
  const [initialKillSwitch, initialWorkbench] = await Promise.all([
    invokeGatewayRoute(handler, { path: '/api/v1/risk/kill-switch' }),
    invokeGatewayRoute(handler, { path: '/api/v1/risk/workbench' }),
  ]);
  assert.equal(initialKillSwitch.json.killSwitch.active, false);
  assert.equal(initialWorkbench.json.killSwitch.active, false);

  const activation = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, activatedBy: 'risk-reviewer', reason: 'market event' },
  });
  assert.equal(activation.statusCode, 200);

  const [killSwitchResponse, workbenchResponse] = await Promise.all([
    invokeGatewayRoute(handler, { path: '/api/v1/risk/kill-switch' }),
    invokeGatewayRoute(handler, { path: '/api/v1/risk/workbench' }),
  ]);

  assert.deepEqual(killSwitchResponse.json.killSwitch, activation.json.killSwitch);
  assert.deepEqual(workbenchResponse.json.killSwitch, activation.json.killSwitch);
  assert.equal(workbenchResponse.json.posture.status, 'blocked');
  assert.equal(workbenchResponse.json.posture.title, 'Trading blocked');
});

test('risk posture requires a fresh authoritative broker snapshot', () => {
  const baseSnapshot = {
    id: 'snapshot-test',
    cycleId: 'cycle-test',
    cycle: 1,
    executionPlanId: '',
    executionRunId: '',
    provider: 'simulated',
    connected: true,
    account: null,
    positions: [],
    orders: [],
    message: 'broker synchronized',
  };
  const referenceTime = new Date('2026-06-14T10:10:00.000Z').getTime();
  const stale = deriveRiskPosture({
    killSwitch: getKillSwitch(),
    brokerSnapshot: {
      ...baseSnapshot,
      createdAt: '2026-06-14T10:00:00.000Z',
    } as BrokerAccountSnapshotRecord,
    approvalRequired: 0,
    blockedExecutions: 0,
    openRiskEvents: 0,
    referenceTime,
  });
  assert.equal(stale.status, 'unknown');

  const healthy = deriveRiskPosture({
    killSwitch: getKillSwitch(),
    brokerSnapshot: {
      ...baseSnapshot,
      createdAt: '2026-06-14T10:09:00.000Z',
    } as BrokerAccountSnapshotRecord,
    approvalRequired: 0,
    blockedExecutions: 0,
    openRiskEvents: 0,
    referenceTime,
  });
  assert.equal(healthy.status, 'healthy');
});

test('kill switch derives operator attribution', async () => {
  const activation = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, activatedBy: 'spoofed-user', reason: 'preserve this state' },
  });
  assert.equal(activation.json.killSwitch.activatedBy, 'local-user');
});

test('kill switch rejects invalid requests without changing state', async () => {
  const activation = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, reason: 'preserve this state' },
  });
  const activeState = activation.json.killSwitch;

  for (const body of [{}, null, { active: 'true' }]) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/risk/kill-switch',
      body,
    });
    assert.equal(response.statusCode, 400, JSON.stringify(body));
    assert.equal(response.json.code, 'INVALID_KILL_SWITCH_REQUEST');
    const current = await invokeGatewayRoute(handler, { path: '/api/v1/risk/kill-switch' });
    assert.deepEqual(current.json.killSwitch, activeState);
  }
});

test('risk parameter updates reject invalid values without mutation', async () => {
  const invalidPatches = [
    { maxPositionWeightPct: '20' },
    { maxPositionWeightPct: null },
    { maxPositionWeightPct: 0 },
    { maxPositionWeightPct: 101 },
    { maxDailyLossPct: 0.09 },
    { maxDailyLossPct: 101 },
    { maxDrawdownPct: 0.09 },
    { maxDrawdownPct: 101 },
    { requireApprovalAboveNotional: -1 },
    { requireApprovalAboveNotional: 1_000_000_001 },
    { requireApprovalAboveNotional: 'Infinity' },
  ];

  for (const patch of invalidPatches) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/risk/parameters',
      body: patch,
    });
    assert.equal(response.statusCode, 400, JSON.stringify(patch));
    assert.equal(response.json.code, 'INVALID_RISK_PARAMETERS');

    const current = await invokeGatewayRoute(handler, { path: '/api/v1/risk/parameters' });
    assert.deepEqual(current.json.parameters, defaults);
  }

  const nonFinite = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    rawBody: '{"requireApprovalAboveNotional":1e999}',
  });
  assert.equal(nonFinite.statusCode, 400);
  assert.equal(nonFinite.json.code, 'INVALID_RISK_PARAMETERS');
  const current = await invokeGatewayRoute(handler, { path: '/api/v1/risk/parameters' });
  assert.deepEqual(current.json.parameters, defaults);
});

test('risk parameter updates reject unknown fields atomically', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: { maxDailyLossPct: 5, unexpectedLimit: 10 },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json.code, 'INVALID_RISK_PARAMETERS');
  const current = await invokeGatewayRoute(handler, { path: '/api/v1/risk/parameters' });
  assert.deepEqual(current.json.parameters, defaults);
});

test('valid partial risk updates preserve other fields and reset exact defaults', async () => {
  const updated = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: { maxDailyLossPct: 4.5 },
  });

  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.json.parameters, { ...defaults, maxDailyLossPct: 4.5 });

  const boundaries = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: {
      maxPositionWeightPct: 1,
      maxDailyLossPct: 100,
      maxDrawdownPct: 0.1,
      requireApprovalAboveNotional: 1_000_000_000,
    },
  });
  assert.equal(boundaries.statusCode, 200);

  const reset = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters/reset',
    body: {},
  });
  assert.deepEqual(reset.json.parameters, defaults);
  assert.deepEqual(Object.keys(reset.json.parameters).sort(), Object.keys(defaults).sort());
});

test('risk state getters return copies', () => {
  const parameters = getRiskParameters();
  const killSwitch = getKillSwitch();
  parameters.maxDailyLossPct = 99;
  killSwitch.active = true;

  assert.deepEqual(getRiskParameters(), defaults);
  assert.equal(getKillSwitch().active, false);
});

test('risk parameters are not cached and API reads current authoritative values', async () => {
  assert.equal(shouldCache('GET', '/api/risk/parameters'), false);
  const initial = await invokeGatewayRoute(handler, { path: '/api/v1/risk/parameters' });
  assert.equal(initial.json.parameters.maxDailyLossPct, 3);
  updateRiskParameters({ maxDailyLossPct: 4.5 });
  const current = await invokeGatewayRoute(handler, { path: '/api/v1/risk/parameters' });
  assert.equal(current.json.parameters.maxDailyLossPct, 4.5);
});

test('execution assessment requires approval above a finite threshold and blocks when killed', async () => {
  const invalid = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: { requireApprovalAboveNotional: 'not-a-number' },
  });
  assert.equal(invalid.statusCode, 400);

  const threshold = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: { requireApprovalAboveNotional: 100 },
  });
  assert.equal(threshold.statusCode, 200);
  assert.deepEqual(assessExecutionCandidate({ capital: 101 }), {
    riskStatus: 'pass',
    approvalState: 'required',
    summary: 'Approval required by notional threshold.',
  });

  await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, reason: 'assessment test' },
  });
  const blocked = assessExecutionCandidate({ capital: 0 });
  assert.equal(blocked.riskStatus, 'blocked');
  assert.equal(blocked.approvalState, 'required');
  assert.equal(blocked.code, 'KILL_SWITCH_ACTIVE');
});

test('execution assessment blocks invalid notionals', () => {
  for (const capital of [Number.NaN, Number.POSITIVE_INFINITY, -1, 'not-a-number']) {
    assert.deepEqual(assessExecutionCandidate({ capital }), {
      riskStatus: 'blocked',
      approvalState: 'required',
      code: 'INVALID_ORDER_NOTIONAL',
      summary: 'Execution notional must be a finite non-negative number.',
    });
  }
});

test('simulated approval advances the plan locally without a remote broker call', async () => {
  let brokerCalls = 0;
  const simulatedHandler = createGatewayHandler({
    tradingMode: 'simulated',
    brokerAdapter: 'simulated',
    submitBrokerOrders: async () => {
      brokerCalls += 1;
      throw new Error('simulated execution must stay local');
    },
  });
  const created = await invokeGatewayRoute(simulatedHandler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'IBM', side: 'buy', orderType: 'market', qty: 1 },
  });
  const approved = await invokeGatewayRoute(simulatedHandler, {
    method: 'POST',
    path: `/api/v1/execution/plans/${created.json.planId}/approve`,
    body: {},
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(approved.json.plan.lifecycleStatus, 'submitted');
  assert.equal(approved.json.brokerResult.adapter, 'simulated');
  assert.equal(approved.json.brokerResult.submittedOrderCount, 1);
  assert.equal(approved.json.snapshot.connected, false);
  assert.equal(approved.json.snapshot.account, null);
  assert.equal(brokerCalls, 0);
});

test('execution actions apply explicit state transitions and record action events', async () => {
  const planId = 'plan-momentum-core';
  const cases = [
    {
      action: 'approve',
      expected: {
        status: 'ready',
        approvalState: 'not_required',
        lifecycleStatus: 'submitted',
      },
    },
    {
      action: 'cancel',
      expected: {
        status: 'blocked',
        approvalState: 'not_required',
        lifecycleStatus: 'cancelled',
      },
    },
    {
      action: 'reconcile',
      expected: {
        status: 'ready',
        approvalState: 'not_required',
        lifecycleStatus: 'reconciled',
      },
    },
  ] as const;

  let previous = {
    status: 'ready',
    approvalState: 'required',
    lifecycleStatus: 'awaiting_approval',
  };

  for (const { action, expected } of cases) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: `/api/v1/execution/plans/${planId}/${action}`,
      body: { reason: `${action} test` },
    });
    assert.equal(response.statusCode, 200, action);
    assert.deepEqual(
      {
        status: response.json.plan.status,
        approvalState: response.json.plan.approvalState,
        lifecycleStatus: response.json.plan.lifecycleStatus,
      },
      expected
    );
    assert.deepEqual(response.json.plan.metadata, { reason: `${action} test` });

    const detail = await invokeGatewayRoute(handler, {
      path: `/api/v1/execution/plans/${planId}`,
    });
    const event = detail.json.runtimeEvents[0];
    assert.equal(event.type, action);
    assert.deepEqual(event.before, previous);
    assert.deepEqual(event.after, expected);
    assert.ok(Number.isFinite(Date.parse(event.createdAt)));
    previous = expected;
  }
});

test('execution actions reject unknown actions and preserve missing-plan 404s', async () => {
  const detailBefore = await invokeGatewayRoute(handler, {
    path: '/api/v1/execution/plans/plan-momentum-core',
  });
  const eventCount = detailBefore.json.runtimeEvents.length;

  const unknown = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/execution/plans/plan-momentum-core/promote',
    body: {},
  });
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.json.code, 'INVALID_EXECUTION_ACTION');

  const detailAfter = await invokeGatewayRoute(handler, {
    path: '/api/v1/execution/plans/plan-momentum-core',
  });
  assert.equal(detailAfter.json.runtimeEvents.length, eventCount);

  const missing = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/execution/plans/missing/approve',
    body: {},
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json.message, 'execution plan not found');
});

test('execution action permission checks precede action validation', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'core-contracts-execution-secret';
  try {
    const token = await signToken({ userId: 'read-only-user', permissions: ['dashboard:read'] });
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/execution/plans/plan-momentum-core/promote',
      body: {},
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 403);
    assert.equal(response.json.missingPermission, 'execution:approve');
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('bulk execution actions use the same transition and audit path', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/execution/plans/bulk',
    body: {
      action: 'cancel',
      planIds: ['plan-momentum-core'],
      actor: 'local-user',
    },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json.updatedIds, ['plan-momentum-core']);
  assert.equal(response.json.results[0].action, 'cancel');
  assert.equal(response.json.results[0].lifecycleStatus, 'cancelled');

  const detail = await invokeGatewayRoute(handler, {
    path: '/api/v1/execution/plans/plan-momentum-core',
  });
  assert.equal(detail.json.plan.status, 'blocked');
  assert.equal(detail.json.plan.lifecycleStatus, 'cancelled');
  assert.equal(detail.json.runtimeEvents[0].type, 'cancel');
});

test('backtest runs are computed by the engine from a narrow server-owned contract', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/backtest/runs',
    body: {
      strategyId: 'momentum-core',
      windowLabel: '30D',
      initialCapital: 50_000,
      universe: ['AAPL', 'MSFT'],
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json.run.strategyId, 'momentum-core');
  assert.equal(response.json.run.windowLabel, '30D');
  assert.equal(response.json.result.runId, response.json.run.id);
  assert.equal(response.json.result.strategyId, 'momentum-core');
  for (const field of [
    'annualizedReturnPct',
    'maxDrawdownPct',
    'sharpe',
    'winRatePct',
    'turnoverPct',
  ]) {
    assert.ok(Number.isFinite(response.json.result[field]), field);
    assert.equal(response.json.run[field], response.json.result[field]);
  }
  assert.ok(Number.isInteger(response.json.result.metadata.tradeCount));
  assert.ok(Array.isArray(response.json.result.metadata.equityCurve));
  assert.match(response.json.result.metadata.startDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(response.json.result.metadata.endDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(response.json.result.benchmarkReturnPct, null);
  assert.equal(response.json.result.excessReturnPct, null);
});

test('research core endpoints expose narrow list contracts and no legacy hub', async () => {
  const [catalog, runs, results, legacyHub] = await Promise.all([
    invokeGatewayRoute(handler, { path: '/api/v1/strategy/catalog' }),
    invokeGatewayRoute(handler, { path: '/api/v1/backtest/runs' }),
    invokeGatewayRoute(handler, { path: '/api/v1/backtest/results' }),
    invokeGatewayRoute(handler, { path: '/api/v1/research/hub' }),
  ]);

  assert.equal(catalog.statusCode, 200);
  assert.equal(runs.statusCode, 200);
  assert.equal(results.statusCode, 200);
  assert.ok(Array.isArray(catalog.json.strategies));
  assert.ok(Array.isArray(runs.json.runs));
  assert.ok(Array.isArray(results.json.results));
  assert.equal(legacyHub.statusCode, 404);

  for (const strategy of catalog.json.strategies) {
    for (const field of ['id', 'name', 'family', 'timeframe', 'universe', 'status', 'summary']) {
      assert.equal(typeof strategy[field], 'string', `${strategy.id}.${field}`);
      assert.ok(strategy[field].length > 0, `${strategy.id}.${field}`);
    }
    for (const field of ['score', 'expectedReturnPct', 'maxDrawdownPct', 'sharpe']) {
      assert.ok(Number.isFinite(strategy[field]), `${strategy.id}.${field}`);
    }
  }
});

test('strategy updates preserve the complete catalog contract', async () => {
  const id = `contract-strategy-${Date.now()}`;
  const created = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/strategy/catalog',
    body: {
      id,
      name: 'Contract Strategy',
      family: 'trend',
      timeframe: '1D',
      universe: 'US large cap',
      status: 'researching',
      score: 72,
      expectedReturnPct: 9.4,
      maxDrawdownPct: 7.1,
      sharpe: 1.25,
      summary: 'Tests the complete strategy catalog contract.',
    },
  });
  assert.equal(created.statusCode, 200);

  const updated = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/strategy/catalog',
    body: { id, score: 81 },
  });
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(
    {
      name: updated.json.strategy.name,
      timeframe: updated.json.strategy.timeframe,
      universe: updated.json.strategy.universe,
      summary: updated.json.strategy.summary,
      score: updated.json.strategy.score,
    },
    {
      name: 'Contract Strategy',
      timeframe: '1D',
      universe: 'US large cap',
      summary: 'Tests the complete strategy catalog contract.',
      score: 81,
    }
  );
});

test('strategy writes reject invalid values without mutating the catalog', async () => {
  const before = await invokeGatewayRoute(handler, { path: '/api/v1/strategy/catalog' });
  const invalidBodies = [
    { id: 'invalid-score', score: '70' },
    { id: 'invalid-return', expectedReturnPct: 1001 },
    { id: 'invalid-drawdown', maxDrawdownPct: 101 },
    { id: 'invalid-sharpe', sharpe: 21 },
    { id: 'invalid-status', status: 'approved' },
    { id: 'invalid-string', name: '' },
    { id: 'invalid-field', unexpected: true },
  ];

  for (const body of invalidBodies) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/strategy/catalog',
      body,
    });
    assert.equal(response.statusCode, 400, JSON.stringify(body));
    assert.equal(response.json.code, 'INVALID_STRATEGY_REQUEST');
  }

  const after = await invokeGatewayRoute(handler, { path: '/api/v1/strategy/catalog' });
  assert.equal(after.json.strategies.length, before.json.strategies.length);
});

test('backtest run requests reject forged metrics and invalid parameters', async () => {
  const runsBefore = await invokeGatewayRoute(handler, { path: '/api/v1/backtest/runs' });
  const resultsBefore = await invokeGatewayRoute(handler, { path: '/api/v1/backtest/results' });
  const invalidBodies = [
    { strategyId: 'momentum-core', windowLabel: '30D', metrics: { sharpe: 999 } },
    { strategyId: 'momentum-core', windowLabel: '2024-01-01 -> 2026-03-01' },
    { strategyId: 'momentum-core', windowLabel: '30D', startDate: 'not-a-date' },
    { strategyId: 'momentum-core', windowLabel: '30D', initialCapital: 0 },
    { strategyId: 'momentum-core', windowLabel: '30D', initialCapital: Number.NaN },
    { strategyId: 'momentum-core', windowLabel: '30D', universe: [] },
    { strategyId: 'momentum-core', windowLabel: '30D', universe: ['AAPL', 'AAPL'] },
    {
      strategyId: 'momentum-core',
      windowLabel: '30D',
      universe: Array.from({ length: 51 }, (_, index) => `SYM${index}`),
    },
    { strategyId: 'momentum-core', windowLabel: '30D', universe: ['AAPL', ''] },
  ];

  for (const body of invalidBodies) {
    const response = await invokeGatewayRoute(handler, {
      method: 'POST',
      path: '/api/v1/backtest/runs',
      body,
    });
    assert.equal(response.statusCode, 400, JSON.stringify(body));
    assert.equal(response.json.code, 'INVALID_BACKTEST_REQUEST');
  }

  const runsAfter = await invokeGatewayRoute(handler, { path: '/api/v1/backtest/runs' });
  const resultsAfter = await invokeGatewayRoute(handler, { path: '/api/v1/backtest/results' });
  assert.equal(runsAfter.json.runs.length, runsBefore.json.runs.length);
  assert.equal(resultsAfter.json.results.length, resultsBefore.json.results.length);
});

test('backtest runs reject unknown strategies without creating a result', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/backtest/runs',
    body: { strategyId: 'missing', windowLabel: '30D' },
  });

  assert.equal(response.statusCode, 404);
  assert.equal(response.json.code, 'STRATEGY_NOT_FOUND');
});

test('backtest run and result ids stay unique within the same millisecond', () => {
  const originalNow = Date.now;
  Date.now = () => 1_234_567_890;
  try {
    const request = {
      strategyId: 'momentum-core',
      windowLabel: '30D',
      universe: ['AAPL'],
    } as const;
    const first = createBacktestRun(request);
    const second = createBacktestRun(request);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (first.ok && second.ok) {
      assert.notEqual(first.run.id, second.run.id);
      assert.notEqual(first.result.id, second.result.id);
    }
  } finally {
    Date.now = originalNow;
  }
});
