import assert from 'node:assert/strict';
import test from 'node:test';
import { assessExecutionCandidate } from '../src/app/routes/core-data.js';
import { createGatewayHandler } from '../src/gateways/alpaca.js';
import { apiCache, shouldCache } from '../src/middleware/cache.js';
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
