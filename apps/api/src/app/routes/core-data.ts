import { randomUUID } from 'node:crypto';
import type {
  BacktestResultRecord,
  BacktestRunItem,
  BacktestRunRequest,
  BacktestWindowLabel,
  BrokerAccountSnapshotRecord,
  ExecutionLedgerEntry,
  ExecutionPlanRecord,
  RiskEvent,
  RiskWorkbenchResponse,
  StrategyCatalogItem,
} from '../../../../../packages/shared-types/src/trading.ts';
import { runBacktestEngine } from '../../../../../packages/trading-engine/src/backtest/engine.js';
import {
  DEFAULT_ENGINE_CONFIG,
  STOCK_UNIVERSE,
} from '../../../../../packages/trading-engine/src/core/constants.js';
import type { BrokerSubmissionResult } from '../../gateways/broker-orders.js';
import { getKillSwitch, getRiskParameters } from '../../modules/risk/risk-state.js';

const now = () => new Date().toISOString();

type AnyRecord = Record<string, any>;

type ExecutionStateSnapshot = Pick<
  ExecutionPlanRecord,
  'status' | 'approvalState' | 'lifecycleStatus'
>;

type ExecutionPlanPatch = Partial<ExecutionStateSnapshot> & {
  metadata?: Record<string, unknown>;
};

const executionTransitions = {
  approve: {
    status: 'ready',
    approvalState: 'not_required',
    lifecycleStatus: 'routing',
  },
  cancel: {
    status: 'blocked',
    lifecycleStatus: 'cancelled',
  },
  reconcile: {
    status: 'ready',
    lifecycleStatus: 'reconciled',
  },
} as const satisfies Record<string, ExecutionPlanPatch>;

export type ExecutionAction = keyof typeof executionTransitions;

type ExecutionCandidateAssessment =
  | {
      riskStatus: 'blocked';
      approvalState: 'required';
      code: 'KILL_SWITCH_ACTIVE' | 'INVALID_ORDER_NOTIONAL';
      summary: string;
    }
  | {
      riskStatus: 'pass';
      approvalState: 'required' | 'not_required';
      summary: string;
    };

const strategies: StrategyCatalogItem[] = [
  {
    id: 'momentum-core',
    name: 'Momentum Core',
    family: 'trend',
    timeframe: '1D',
    universe: 'US large cap',
    status: 'paper',
    score: 78,
    expectedReturnPct: 12.4,
    maxDrawdownPct: 8.6,
    sharpe: 1.42,
    summary: 'Daily trend-following strategy for liquid US large-cap equities.',
    dataSource: 'local-catalog',
    updatedAt: now(),
  },
  {
    id: 'mean-reversion-core',
    name: 'Mean Reversion Core',
    family: 'mean-reversion',
    timeframe: '1D',
    universe: 'US large cap',
    status: 'draft',
    score: 69,
    expectedReturnPct: 8.8,
    maxDrawdownPct: 6.1,
    sharpe: 1.18,
    summary: 'Daily mean-reversion research baseline for liquid US large-cap equities.',
    dataSource: 'local-catalog',
    updatedAt: now(),
  },
];

const backtestRuns: BacktestRunItem[] = [
  {
    id: 'run-momentum-core',
    strategyId: 'momentum-core',
    strategyName: 'Momentum Core',
    status: 'completed',
    windowLabel: '30D',
    startedAt: now(),
    completedAt: now(),
    annualizedReturnPct: 14.2,
    maxDrawdownPct: 7.8,
    sharpe: 1.36,
    winRatePct: 56.4,
    turnoverPct: 42,
    summary: 'Baseline engine backtest.',
    dataSource: 'trading-engine',
  },
];

const backtestResults: BacktestResultRecord[] = [
  {
    id: 'result-momentum-core',
    runId: 'run-momentum-core',
    workflowRunId: '',
    strategyId: 'momentum-core',
    strategyName: 'Momentum Core',
    windowLabel: '30D',
    status: 'completed',
    stage: 'generated',
    version: 1,
    generatedAt: now(),
    summary: 'Baseline engine backtest.',
    annualizedReturnPct: 14.2,
    maxDrawdownPct: 7.8,
    sharpe: 1.36,
    winRatePct: 56.4,
    turnoverPct: 42,
    benchmarkReturnPct: null,
    excessReturnPct: null,
    reviewVerdict: '',
    createdAt: now(),
    updatedAt: now(),
    metadata: {},
  },
];

const executionPlans: ExecutionPlanRecord[] = [
  {
    id: 'plan-momentum-core',
    workflowRunId: '',
    handoffId: '',
    executionRunId: '',
    strategyId: 'momentum-core',
    strategyName: 'Momentum Core',
    mode: 'paper',
    status: 'ready',
    lifecycleStatus: 'awaiting_approval',
    approvalState: 'required',
    riskStatus: 'approved',
    summary: 'Paper rebalance candidate for Momentum Core.',
    capital: 10000,
    orderCount: 1,
    orders: [
      {
        symbol: 'SPY',
        side: 'BUY',
        qty: 10,
        weight: 1,
        rationale: 'Core momentum allocation.',
      },
    ],
    metadata: {},
    createdAt: now(),
    updatedAt: now(),
  },
];

const executionHandoffs: AnyRecord[] = [];
const runtimeEvents: AnyRecord[] = [];
const brokerEvents: AnyRecord[] = [];
const riskEvents: RiskEvent[] = [];

const accountSnapshots: BrokerAccountSnapshotRecord[] = [];

export function listStrategies() {
  return { ok: true, strategies };
}

export function getStrategy(strategyId: string) {
  const strategy = strategies.find((item) => item.id === strategyId);
  if (!strategy) return { ok: false, message: 'strategy not found' };
  return {
    ok: true,
    strategy,
    recentRuns: backtestRuns.filter((run) => run.strategyId === strategyId),
    recentResults: backtestResults.filter((result) => result.strategyId === strategyId),
    recentHandoffs: executionHandoffs.filter((handoff) => handoff.strategyId === strategyId),
  };
}

const strategyStatuses = new Set<StrategyCatalogItem['status']>([
  'draft',
  'researching',
  'candidate',
  'paper',
  'live',
  'archived',
]);

const strategyWriteFields = new Set([
  'id',
  'name',
  'family',
  'timeframe',
  'universe',
  'status',
  'score',
  'expectedReturnPct',
  'maxDrawdownPct',
  'sharpe',
  'summary',
]);

function isNonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidStrategyWrite(payload: unknown): payload is Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const body = payload as Record<string, unknown>;
  if (Object.keys(body).some((key) => !strategyWriteFields.has(key))) return false;
  for (const field of ['id', 'name', 'family', 'timeframe', 'universe', 'summary']) {
    if (body[field] !== undefined && !isNonEmptyString(body[field])) return false;
  }
  if (
    body.status !== undefined &&
    !strategyStatuses.has(body.status as StrategyCatalogItem['status'])
  ) {
    return false;
  }
  for (const field of ['score', 'expectedReturnPct', 'maxDrawdownPct', 'sharpe']) {
    if (body[field] !== undefined && !isFiniteNumber(body[field])) return false;
  }
  if (typeof body.score === 'number' && (body.score < 0 || body.score > 100)) return false;
  if (
    typeof body.expectedReturnPct === 'number' &&
    (body.expectedReturnPct < -100 || body.expectedReturnPct > 1000)
  ) {
    return false;
  }
  if (
    typeof body.maxDrawdownPct === 'number' &&
    (body.maxDrawdownPct < 0 || body.maxDrawdownPct > 100)
  ) {
    return false;
  }
  if (typeof body.sharpe === 'number' && (body.sharpe < -20 || body.sharpe > 20)) return false;
  return true;
}

export function saveStrategy(payload: unknown = {}) {
  if (!isValidStrategyWrite(payload)) {
    return {
      ok: false as const,
      code: 'INVALID_STRATEGY_REQUEST',
      message: 'strategy payload is invalid',
    };
  }
  const id = typeof payload.id === 'string' ? payload.id.trim() : `strategy-${randomUUID()}`;
  const existing = strategies.find((item) => item.id === id);
  const next: StrategyCatalogItem = {
    id,
    name:
      typeof payload.name === 'string'
        ? payload.name.trim()
        : (existing?.name ?? 'Untitled Strategy'),
    family:
      typeof payload.family === 'string' ? payload.family.trim() : (existing?.family ?? 'custom'),
    timeframe:
      typeof payload.timeframe === 'string'
        ? payload.timeframe.trim()
        : (existing?.timeframe ?? '1D'),
    universe:
      typeof payload.universe === 'string'
        ? payload.universe.trim()
        : (existing?.universe ?? 'US large cap'),
    status:
      (payload.status as StrategyCatalogItem['status'] | undefined) ?? existing?.status ?? 'draft',
    score: (payload.score as number | undefined) ?? existing?.score ?? 50,
    expectedReturnPct:
      (payload.expectedReturnPct as number | undefined) ?? existing?.expectedReturnPct ?? 0,
    maxDrawdownPct: (payload.maxDrawdownPct as number | undefined) ?? existing?.maxDrawdownPct ?? 0,
    sharpe: (payload.sharpe as number | undefined) ?? existing?.sharpe ?? 0,
    summary:
      typeof payload.summary === 'string'
        ? payload.summary.trim()
        : (existing?.summary ?? 'Local strategy research entry.'),
    baseline: existing?.baseline,
    champion: existing?.champion,
    baselineUpdatedAt: existing?.baselineUpdatedAt,
    championUpdatedAt: existing?.championUpdatedAt,
    dataSource: existing?.dataSource ?? 'local-catalog',
    updatedAt: now(),
  };
  if (existing) Object.assign(existing, next);
  else strategies.unshift(next);
  return { ok: true as const, strategy: next };
}

export function promoteStrategy(strategyId: string, payload: AnyRecord = {}) {
  const found = strategies.find((item) => item.id === strategyId);
  if (!found) return { ok: false, message: 'strategy not found' };
  found.status = payload.status || 'paper';
  found.updatedAt = now();
  return { ok: true, strategy: found };
}

export function listBacktestRuns() {
  return { ok: true, runs: backtestRuns };
}

export function getBacktestRun(runId = '') {
  const run = backtestRuns.find((item) => item.id === runId);
  return run ? { ok: true, run } : { ok: false, message: 'backtest run not found' };
}

const backtestWindows: Record<BacktestWindowLabel, number> = {
  '30D': 30,
  '90D': 90,
  '1Y': 365,
};

function validateBacktestRequest(payload: unknown): BacktestRunRequest | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;
  const allowedKeys = new Set(['strategyId', 'windowLabel', 'initialCapital', 'universe']);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) return null;
  if (typeof body.strategyId !== 'string' || body.strategyId.length === 0) return null;
  if (typeof body.windowLabel !== 'string' || !Object.hasOwn(backtestWindows, body.windowLabel)) {
    return null;
  }
  if (
    body.initialCapital !== undefined &&
    (typeof body.initialCapital !== 'number' ||
      !Number.isFinite(body.initialCapital) ||
      body.initialCapital <= 0)
  ) {
    return null;
  }
  if (body.universe !== undefined) {
    if (
      !Array.isArray(body.universe) ||
      body.universe.length === 0 ||
      body.universe.length > 50 ||
      new Set(body.universe).size !== body.universe.length ||
      body.universe.some((symbol) => typeof symbol !== 'string' || !/^[A-Z0-9.-]+$/.test(symbol))
    ) {
      return null;
    }
  }
  return body as BacktestRunRequest;
}

function resolveBacktestDates(windowLabel: BacktestWindowLabel) {
  const end = new Date();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - backtestWindows[windowLabel] + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

export function createBacktestRun(payload: unknown = {}) {
  const request = validateBacktestRequest(payload);
  if (!request) {
    return {
      ok: false as const,
      code: 'INVALID_BACKTEST_REQUEST' as const,
      message: 'backtest request is invalid',
    };
  }

  const strategy = strategies.find((item) => item.id === request.strategyId);
  if (!strategy) {
    return {
      ok: false as const,
      code: 'STRATEGY_NOT_FOUND' as const,
      message: 'strategy not found',
    };
  }

  const createdAt = now();
  const runId = `run-${randomUUID()}`;
  const initialCapital = request.initialCapital ?? 100_000;
  const universe = request.universe ?? STOCK_UNIVERSE.map((item) => item.symbol);
  const { startDate, endDate } = resolveBacktestDates(request.windowLabel);
  const engineResult = runBacktestEngine({
    strategyId: strategy.id,
    runId,
    startDate,
    endDate,
    initialCapital,
    universe,
    buyThreshold: DEFAULT_ENGINE_CONFIG.buyThreshold,
    sellThreshold: DEFAULT_ENGINE_CONFIG.sellThreshold,
    maxPositionWeight: getRiskParameters().maxPositionWeightPct / 100,
    slippagePct: 0.001,
    commissionPct: 0.001,
  });
  const summary = `Engine backtest completed for ${strategy.name}.`;
  const run: BacktestRunItem = {
    id: runId,
    strategyId: strategy.id,
    strategyName: strategy.name,
    status: engineResult.status,
    windowLabel: request.windowLabel,
    startedAt: createdAt,
    completedAt: createdAt,
    annualizedReturnPct: engineResult.annualizedReturnPct,
    maxDrawdownPct: engineResult.maxDrawdownPct,
    sharpe: engineResult.sharpe,
    winRatePct: engineResult.winRatePct,
    turnoverPct: engineResult.turnoverPct,
    summary,
    createdAt,
    updatedAt: createdAt,
    dataSource: 'trading-engine',
  };
  const result: BacktestResultRecord = {
    id: `result-${randomUUID()}`,
    runId,
    workflowRunId: '',
    strategyId: strategy.id,
    strategyName: strategy.name,
    windowLabel: request.windowLabel,
    status: engineResult.status,
    stage: 'generated',
    version: 1,
    generatedAt: createdAt,
    summary,
    annualizedReturnPct: engineResult.annualizedReturnPct,
    maxDrawdownPct: engineResult.maxDrawdownPct,
    sharpe: engineResult.sharpe,
    winRatePct: engineResult.winRatePct,
    turnoverPct: engineResult.turnoverPct,
    benchmarkReturnPct: null,
    excessReturnPct: null,
    reviewVerdict: '',
    createdAt,
    updatedAt: createdAt,
    metadata: {
      tradeCount: engineResult.tradeCount,
      equityCurve: engineResult.equityCurve,
      initialCapital,
      universe,
      startDate,
      endDate,
    },
  };
  backtestRuns.unshift(run);
  backtestResults.unshift(result);
  return { ok: true, run, result };
}

export function listBacktestResults() {
  return { ok: true, results: backtestResults };
}

export function getBacktestResult(resultId = '') {
  const result = backtestResults.find((item) => item.id === resultId);
  return result ? { ok: true, result } : { ok: false, message: 'backtest result not found' };
}

export function getBacktestSummary() {
  return {
    ok: true,
    summary: {
      strategies: strategies.length,
      runs: backtestRuns.length,
      results: backtestResults.length,
      averageSharpe:
        backtestResults.reduce((sum, item) => sum + item.sharpe, 0) /
        Math.max(backtestResults.length, 1),
    },
  };
}

export function reviewBacktestRun(runId = '', payload: AnyRecord = {}) {
  const run = backtestRuns.find((item) => item.id === runId);
  if (!run) return { ok: false, message: 'backtest run not found' };
  run.status = payload.status || 'reviewed';
  run.reviewedAt = now();
  return { ok: true, run };
}

export function evaluateBacktestRun(runId = '') {
  const run = backtestRuns.find((item) => item.id === runId);
  if (!run) return { ok: false, message: 'backtest run not found' };
  return { ok: true, evaluation: { runId, verdict: 'watch', createdAt: now() } };
}

export function listExecutionPlans() {
  return executionPlans;
}

export function findExecutionPlanByRequestId(requestScope: string, requestId: string) {
  return (
    executionPlans.find(
      (plan) => plan.metadata.requestScope === requestScope && plan.metadata.requestId === requestId
    ) || null
  );
}

export function materializeExecutionPlan(handoff: AnyRecord) {
  const createdAt = now();
  const plan: ExecutionPlanRecord = {
    id: `${String(handoff.id).replace(/^handoff-/, 'plan-')}-${randomUUID().slice(0, 8)}`,
    workflowRunId: '',
    handoffId: String(handoff.id),
    executionRunId: '',
    strategyId: String(handoff.strategyId),
    strategyName: String(handoff.strategyName),
    mode: handoff.mode === 'live' ? 'live' : 'paper',
    status: 'ready',
    lifecycleStatus: 'awaiting_approval',
    approvalState: 'required',
    riskStatus: handoff.riskStatus === 'pass' ? 'approved' : 'blocked',
    summary: String(handoff.summary || 'Execution plan'),
    capital: Number(handoff.capital),
    orderCount: Array.isArray(handoff.orders) ? handoff.orders.length : 0,
    orders: Array.isArray(handoff.orders)
      ? handoff.orders.map((order: AnyRecord) => ({
          symbol: String(order.symbol).toUpperCase(),
          side: String(order.side).toUpperCase() === 'SELL' ? ('SELL' as const) : ('BUY' as const),
          qty: Number(order.qty),
          weight: Number(order.weight ?? 1),
          rationale: String(order.rationale || 'Server materialized execution order.'),
          orderType: ['limit', 'stop'].includes(String(order.orderType))
            ? (order.orderType as 'limit' | 'stop')
            : 'market',
          ...(['limit', 'stop'].includes(String(order.orderType))
            ? { price: Number(order.price) }
            : {}),
          clientOrderId: `qp-${randomUUID()}`,
        }))
      : [],
    metadata: {
      source:
        typeof handoff.metadata?.source === 'string' ? handoff.metadata.source : 'trading-handoff',
      ...(typeof handoff.metadata?.requestId === 'string'
        ? { requestId: handoff.metadata.requestId }
        : {}),
      ...(typeof handoff.metadata?.requestScope === 'string'
        ? { requestScope: handoff.metadata.requestScope }
        : {}),
      ...(typeof handoff.metadata?.requestFingerprint === 'string'
        ? { requestFingerprint: handoff.metadata.requestFingerprint }
        : {}),
      ...(typeof handoff.metadata?.riskMessage === 'string'
        ? { riskMessage: handoff.metadata.riskMessage }
        : {}),
    },
    createdAt,
    updatedAt: createdAt,
  };
  executionPlans.unshift(plan);
  handoff.handoffStatus = 'converted';
  return plan;
}

export function getExecutionPlan(planId: string) {
  const plan = executionPlans.find((item) => item.id === planId);
  if (!plan) return null;
  return {
    plan,
    brokerEvents: brokerEvents.filter((item) => item.executionPlanId === planId),
    runtimeEvents: runtimeEvents.filter((item) => item.executionPlanId === planId),
  };
}

export function getExecutionWorkbench() {
  return {
    ok: true,
    plans: executionPlans,
    runtimeEvents,
    brokerEvents,
    accountSnapshots,
  };
}

function executionState(plan: ExecutionPlanRecord): ExecutionStateSnapshot {
  return {
    status: plan.status,
    approvalState: plan.approvalState,
    lifecycleStatus: plan.lifecycleStatus,
  };
}

function updateExecutionPlan(planId: string, patch: ExecutionPlanPatch) {
  const plan = executionPlans.find((item) => item.id === planId);
  if (!plan) return { ok: false as const, message: 'execution plan not found' };
  Object.assign(plan, patch, { updatedAt: now() });
  return { ok: true as const, plan };
}

export function isExecutionAction(action: string): action is ExecutionAction {
  return Object.hasOwn(executionTransitions, action);
}

export function applyExecutionAction(
  planId: string,
  action: ExecutionAction,
  metadata: Record<string, unknown> = {}
) {
  const current = executionPlans.find((item) => item.id === planId);
  if (!current) return { ok: false as const, message: 'execution plan not found' };

  const before = executionState(current);
  const result = updateExecutionPlan(planId, {
    ...executionTransitions[action],
    metadata: {
      ...current.metadata,
      ...metadata,
      ...(typeof current.metadata.requestId === 'string'
        ? { requestId: current.metadata.requestId }
        : {}),
      ...(typeof current.metadata.requestScope === 'string'
        ? { requestScope: current.metadata.requestScope }
        : {}),
      ...(typeof current.metadata.requestFingerprint === 'string'
        ? { requestFingerprint: current.metadata.requestFingerprint }
        : {}),
    },
  });
  if (!result.ok) return result;

  const createdAt = now();
  runtimeEvents.unshift({
    id: `runtime-${Date.now()}`,
    executionPlanId: planId,
    type: action,
    before,
    after: executionState(result.plan),
    createdAt,
  });
  return result;
}

export function validateExecutionPlanApproval(planId: string) {
  const plan = executionPlans.find((item) => item.id === planId);
  if (!plan) return { ok: false as const, status: 404, message: 'execution plan not found' };
  if (plan.riskStatus !== 'approved') {
    return {
      ok: false as const,
      status: 409,
      code: 'EXECUTION_RISK_APPROVAL_REQUIRED',
      message: 'Execution plan has not passed server risk approval.',
      plan,
    };
  }
  if (plan.status !== 'ready' || plan.lifecycleStatus !== 'awaiting_approval') {
    return {
      ok: false as const,
      status: 409,
      code: 'EXECUTION_PLAN_NOT_ACTIONABLE',
      message: 'Execution plan is not awaiting operator approval.',
      plan,
    };
  }
  return { ok: true as const, plan };
}

export function reserveExecutionPlanApproval(planId: string) {
  const approval = validateExecutionPlanApproval(planId);
  if (!approval.ok) return approval;
  approval.plan.lifecycleStatus = 'routing';
  approval.plan.updatedAt = now();
  return approval;
}

export function recordExecutionApprovalResult(
  planId: string,
  adapter: string,
  result: BrokerSubmissionResult,
  metadata: Record<string, unknown> = {}
) {
  const plan = executionPlans.find((item) => item.id === planId);
  if (!plan) return { ok: false as const, message: 'execution plan not found' };
  const before = {
    ...executionState(plan),
    lifecycleStatus:
      plan.lifecycleStatus === 'routing' ? ('awaiting_approval' as const) : plan.lifecycleStatus,
  };
  if (result.ok) {
    Object.assign(plan, {
      status: 'ready',
      approvalState: 'not_required',
      lifecycleStatus: 'submitted',
      metadata: { ...plan.metadata, ...metadata },
      updatedAt: now(),
    });
  } else if (result.orders.length > 0 || result.uncertain) {
    Object.assign(plan, {
      status: 'blocked',
      approvalState: 'required',
      lifecycleStatus: 'failed',
      metadata: { ...plan.metadata, ...metadata },
      updatedAt: now(),
    });
  } else {
    Object.assign(plan, {
      status: 'ready',
      approvalState: 'required',
      lifecycleStatus: 'awaiting_approval',
      metadata: { ...plan.metadata, ...metadata },
      updatedAt: now(),
    });
  }
  const createdAt = now();
  const runtimeEvent = {
    id: `runtime-${randomUUID()}`,
    executionPlanId: plan.id,
    type: result.ok ? 'approve' : 'broker_submission_failed',
    brokerAdapter: adapter,
    before,
    after: executionState(plan),
    submittedOrderCount: result.orders.length,
    rejectedOrderCount: result.rejectedOrders.length,
    message: result.message,
    createdAt,
  };
  runtimeEvents.unshift(runtimeEvent);
  for (const order of [...result.orders, ...result.rejectedOrders]) {
    brokerEvents.unshift({
      id: `broker-event-${randomUUID()}`,
      executionPlanId: plan.id,
      executionRunId: plan.executionRunId,
      brokerOrderId: order.id || '',
      symbol: order.symbol,
      eventType: result.orders.includes(order) ? 'acknowledged' : 'rejected',
      status: order.status || (result.ok ? 'acknowledged' : 'rejected'),
      filledQty: order.filledQty || 0,
      avgFillPrice: order.filledAvgPrice || null,
      source: order.source || adapter,
      actor: 'operator',
      headline: result.ok ? 'Broker acknowledged order' : 'Broker rejected order',
      message: order.tag || result.message,
      metadata: { clientOrderId: order.clientOrderId || '' },
      createdAt,
    });
  }
  const snapshot: BrokerAccountSnapshotRecord = {
    id: `snapshot-${randomUUID()}`,
    cycleId: '',
    cycle: runtimeEvents.length,
    executionPlanId: plan.id,
    executionRunId: plan.executionRunId,
    provider: adapter,
    connected: result.snapshot.connected,
    account: result.snapshot.account,
    positions: result.snapshot.positions,
    orders: result.snapshot.orders,
    message: result.snapshot.message,
    createdAt,
  };
  accountSnapshots.unshift(snapshot);
  return {
    ok: result.ok,
    plan,
    brokerResult: {
      adapter,
      status: result.status,
      code: result.code,
      uncertain: Boolean(result.uncertain),
      connected: result.snapshot.connected,
      message: result.message,
      submittedOrderCount: result.orders.length,
      rejectedOrderCount: result.rejectedOrders.length,
      orders: result.orders,
      rejectedOrders: result.rejectedOrders,
    },
    runtimeEvent,
    snapshot,
  };
}

export function bulkUpdateExecutionPlans(payload: AnyRecord = {}) {
  const requestedAction = typeof payload.action === 'string' ? payload.action : '';
  if (!isExecutionAction(requestedAction)) {
    return {
      ok: false as const,
      code: 'INVALID_EXECUTION_ACTION' as const,
      message: 'execution action is not supported',
    };
  }

  const requestedIds = Array.isArray(payload.planIds)
    ? payload.planIds
    : Array.isArray(payload.ids)
      ? payload.ids
      : executionPlans.map((item) => item.id);
  const planIds = requestedIds.filter((id: unknown): id is string => typeof id === 'string');
  const metadata = typeof payload.actor === 'string' ? { actor: payload.actor } : {};
  const results = planIds.map((planId) => {
    const result = applyExecutionAction(planId, requestedAction, metadata);
    return result.ok
      ? {
          planId,
          ok: true as const,
          action: requestedAction,
          lifecycleStatus: result.plan.lifecycleStatus,
          compensationStatus: '',
          incidentId: '',
        }
      : {
          planId,
          ok: false as const,
          action: requestedAction,
          lifecycleStatus: '',
          compensationStatus: '',
          incidentId: '',
          error: result.message,
        };
  });
  const updatedIds = results.filter((result) => result.ok).map((result) => result.planId);
  return {
    ok: results.every((result) => result.ok),
    action: requestedAction,
    updatedIds,
    results,
  };
}

export function listExecutionRuntimeEvents(limit = 60) {
  return runtimeEvents.slice(0, limit);
}

export function listBrokerAccountSnapshots(limit = 20) {
  return accountSnapshots.slice(0, limit);
}

export function listBrokerExecutionEvents(limit = 40) {
  return brokerEvents.slice(0, limit);
}

export function listExecutionLedger(): ExecutionLedgerEntry[] {
  return executionPlans.map((plan) => ({
    plan,
    executionRun: null,
    orderStates: [],
    workflow: null,
    latestRuntime: null,
    latestSnapshot: null,
    brokerEvents: [],
    reconciliation: null,
    compensation: null,
    exceptionPolicy: null,
    recovery: null,
    linkedIncidents: [],
  }));
}

export function appendExecutionHandoff(payload: AnyRecord) {
  executionHandoffs.unshift(payload);
  return payload;
}

export function listExecutionHandoffs() {
  return { ok: true, handoffs: executionHandoffs };
}

export function queueExecutionHandoff(handoffId: string) {
  const handoff = executionHandoffs.find((item) => item.id === handoffId);
  if (!handoff) return { ok: false, message: 'execution handoff not found' };
  handoff.handoffStatus = 'queued';
  return { ok: true, handoff };
}

export function createExecutionHandoff(strategyId: string, payload: AnyRecord = {}) {
  const strategy = strategies.find((item) => item.id === strategyId);
  if (!strategy) return { ok: false, message: 'strategy not found' };
  const handoff = appendExecutionHandoff({
    id: `handoff-${Date.now()}`,
    strategyId,
    strategyName: strategy.name,
    mode: payload.mode || 'paper',
    capital: Number(payload.capital || 10000),
    orders: payload.orders || [],
    summary: payload.summary || `Execution candidate for ${strategy.name}`,
    riskStatus: 'pass',
    approvalState: 'required',
    handoffStatus: 'draft',
    createdAt: now(),
  });
  return { ok: true, handoff };
}

export function listRiskEvents() {
  return riskEvents;
}

export function getRiskEvent(eventId: string) {
  return riskEvents.find((item) => item.id === eventId) || null;
}

const BROKER_SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;

export function deriveRiskPosture({
  killSwitch,
  brokerSnapshot,
  approvalRequired,
  blockedExecutions,
  openRiskEvents,
  referenceTime = Date.now(),
}: {
  killSwitch: ReturnType<typeof getKillSwitch>;
  brokerSnapshot: BrokerAccountSnapshotRecord | null;
  approvalRequired: number;
  blockedExecutions: number;
  openRiskEvents: number;
  referenceTime?: number;
}): RiskWorkbenchResponse['posture'] {
  if (killSwitch.active) {
    return {
      status: 'blocked',
      title: 'Trading blocked',
      detail: killSwitch.reason || 'The execution kill switch is active.',
    };
  }
  const snapshotTime = brokerSnapshot ? new Date(brokerSnapshot.createdAt).getTime() : Number.NaN;
  const brokerSnapshotFresh =
    Boolean(brokerSnapshot?.connected) &&
    Number.isFinite(snapshotTime) &&
    referenceTime - snapshotTime <= BROKER_SNAPSHOT_MAX_AGE_MS;
  if (!brokerSnapshotFresh) {
    return {
      status: 'unknown',
      title: 'Broker state unavailable',
      detail: brokerSnapshot?.message || 'No recent authoritative broker snapshot is available.',
    };
  }
  if (blockedExecutions > 0) {
    return {
      status: 'blocked',
      title: 'Execution blocked',
      detail: `${blockedExecutions} execution plan(s) are blocked.`,
    };
  }
  if (approvalRequired > 0 || openRiskEvents > 0) {
    return {
      status: 'warn',
      title: 'Review required',
      detail: `${approvalRequired} execution approval(s) and ${openRiskEvents} risk event(s) require review.`,
    };
  }
  return {
    status: 'healthy',
    title: 'Risk posture clear',
    detail: 'Broker state is connected and no risk blockers require review.',
  };
}

export function getRiskWorkbench(): RiskWorkbenchResponse {
  const brokerSnapshot = accountSnapshots[0] || null;
  const killSwitch = getKillSwitch();
  const observablePlanIds = new Set([
    ...runtimeEvents.map((event) => String(event.executionPlanId || '')),
    ...accountSnapshots.map((snapshot) => String(snapshot.executionPlanId || '')),
  ]);
  const approvalRequired = executionPlans.filter(
    (plan) => observablePlanIds.has(plan.id) && plan.approvalState === 'required'
  ).length;
  const blockedExecutions = executionPlans.filter(
    (plan) => observablePlanIds.has(plan.id) && plan.lifecycleStatus === 'blocked'
  ).length;
  const activeRiskEvents = riskEvents.filter(
    (event) => !['closed', 'resolved'].includes(event.status.toLowerCase())
  );
  const posture = deriveRiskPosture({
    killSwitch,
    brokerSnapshot,
    approvalRequired,
    blockedExecutions,
    openRiskEvents: activeRiskEvents.length,
  });

  return {
    ok: true,
    generatedAt: now(),
    posture,
    summary: {
      openRiskEvents: activeRiskEvents.length,
      approvalRequired,
      blockedExecutions,
      brokerConnected: posture.status !== 'unknown' && Boolean(brokerSnapshot?.connected),
    },
    parameters: getRiskParameters(),
    killSwitch,
    events: riskEvents.slice(),
  };
}

export function assessExecutionCandidate(candidate: AnyRecord): ExecutionCandidateAssessment {
  const killSwitchState = getKillSwitch();
  if (killSwitchState.active) {
    return {
      riskStatus: 'blocked',
      approvalState: 'required',
      code: 'KILL_SWITCH_ACTIVE',
      summary: 'Execution is blocked while the kill switch is active.',
    };
  }

  const notional = Number(candidate.capital);
  if (!Number.isFinite(notional) || notional < 0) {
    return {
      riskStatus: 'blocked',
      approvalState: 'required',
      code: 'INVALID_ORDER_NOTIONAL',
      summary: 'Execution notional must be a finite non-negative number.',
    };
  }

  const { requireApprovalAboveNotional } = getRiskParameters();
  const approvalState =
    !Number.isFinite(requireApprovalAboveNotional) || notional > requireApprovalAboveNotional
      ? 'required'
      : 'not_required';
  return {
    riskStatus: 'pass',
    approvalState,
    summary:
      approvalState === 'required'
        ? 'Approval required by notional threshold.'
        : 'Risk check passed.',
  };
}

export function getMarketProviderStatus() {
  return {
    provider: 'simulated',
    status: 'healthy',
    updatedAt: now(),
  };
}
