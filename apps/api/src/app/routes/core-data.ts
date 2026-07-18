import { randomUUID } from 'node:crypto';
import type {
  BacktestResultRecord,
  BacktestRunItem,
  BacktestRunRequest,
  BacktestWindowLabel,
  BrokerAccountSnapshotRecord,
  ExecutionLedgerEntry,
  ExecutionPlanRecord,
  RiskWorkbenchResponse,
  StrategyCatalogItem,
} from '../../../../../packages/shared-types/src/trading.ts';
import { runBacktestEngine } from '../../../../../packages/trading-engine/src/backtest/engine.js';
import {
  DEFAULT_ENGINE_CONFIG,
  STOCK_UNIVERSE,
} from '../../../../../packages/trading-engine/src/core/constants.js';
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
const riskEvents: AnyRecord[] = [];

const accountSnapshots: BrokerAccountSnapshotRecord[] = [
  {
    id: 'snapshot-paper',
    cycleId: 'cycle-paper',
    cycle: 1,
    executionPlanId: 'plan-momentum-core',
    executionRunId: '',
    provider: 'simulated',
    connected: true,
    account: {
      equity: 100000,
      cash: 62000,
      buyingPower: 124000,
    },
    positions: [],
    orders: [],
    message: 'Simulated paper account is online.',
    createdAt: now(),
  },
];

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
    metadata,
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

export function appendRiskEvent(payload: AnyRecord = {}) {
  const event = {
    id: `risk-${Date.now()}`,
    severity: payload.severity || 'info',
    status: payload.status || 'open',
    summary: payload.summary || 'Risk action recorded.',
    createdAt: now(),
  };
  riskEvents.unshift(event);
  return event;
}

export function getRiskWorkbench(): RiskWorkbenchResponse {
  const brokerSnapshot = accountSnapshots[0] || null;

  return {
    ok: true,
    generatedAt: now(),
    posture: {
      status: 'healthy',
      title: 'Risk posture clear',
      detail: 'No active risk events in the lightweight control plane.',
    },
    summary: {
      openRiskEvents: riskEvents.length,
      riskOffEvents: 0,
      approvalRequired: executionPlans.filter((plan) => plan.approvalState === 'required').length,
      blockedExecutions: executionPlans.filter((plan) => plan.lifecycleStatus === 'blocked').length,
      reviewBacktests: 0,
      openRiskIncidents: 0,
      liveExposurePct: 0,
      liveEquity: Number(brokerSnapshot?.account?.equity || 0),
      brokerConnected: Boolean(brokerSnapshot?.connected),
      concentrationPct: 0,
      drawdownAlerts: 0,
      complianceAlerts: 0,
      emergencyActions: 0,
      schedulerAttention: 0,
    },
    lanes: [
      {
        key: 'risk-events',
        title: 'Risk events',
        status: 'healthy',
        detail: 'No open risk events.',
        primaryCount: riskEvents.length,
        secondaryCount: 0,
        updatedAt: now(),
      },
      {
        key: 'execution-review',
        title: 'Execution review',
        status: 'warn',
        detail: 'One paper execution plan is awaiting approval.',
        primaryCount: executionPlans.filter((plan) => plan.approvalState === 'required').length,
        secondaryCount: executionPlans.length,
        updatedAt: now(),
      },
      {
        key: 'broker',
        title: 'Broker',
        status: brokerSnapshot?.connected ? 'healthy' : 'warn',
        detail: brokerSnapshot?.message || 'Broker snapshot unavailable.',
        primaryCount: brokerSnapshot?.connected ? 1 : 0,
        secondaryCount: accountSnapshots.length,
        updatedAt: now(),
      },
    ],
    runbook: [],
    policies: [],
    assessments: [],
    killSwitch: getKillSwitch(),
    reviewQueue: {
      riskEvents: [],
      executionPlans: executionPlans.filter((plan) => plan.approvalState === 'required'),
      backtestRuns: [],
      incidents: [],
      schedulerTicks: [],
    },
    recent: {
      riskEvents: [],
      executionPlans,
      backtestRuns: [],
      incidents: [],
      brokerSnapshot,
      schedulerTicks: [],
    },
    linkage: {
      posture: {
        status: 'healthy',
        title: 'Scheduler linkage clear',
        detail: 'No linked scheduler or notification risk items.',
      },
      summary: {
        linkedRiskEvents: 0,
        linkedSchedulerTicks: 0,
        linkedIncidents: 0,
        linkedNotifications: 0,
        cycleAttention: 0,
        currentPhaseAttention: 0,
        riskOffLinked: 0,
        complianceLinked: 0,
        activePhase: '',
      },
      lanes: [],
      runbook: [],
      queue: {
        riskEvents: [],
        schedulerTicks: [],
        incidents: [],
        notifications: [],
        cycleRecords: [],
      },
    },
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
