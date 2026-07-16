# QuantPilot Core Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不扩展产品边界的前提下，修复交易安全、资金与回测正确性、前后端契约、页面真实性、响应式、可访问性和部署门禁问题。

**Architecture:** 先把所有 broker mutation 收敛到统一服务端安全策略，再修复 engine 与 API 数据正确性；随后用现有核心接口替换缺失的 research/account 能力并收敛八个页面；最后统一 shell、交互语义、部署文档和回归测试。每个阶段必须独立可运行，安全修复不得和视觉重构混在同一提交。

**Tech Stack:** TypeScript ES2022, Node.js ESM, React 18, Vite 8, Vanilla Extract, Vitest, Testing Library, `node --test`, npm workspaces.

---

## Delivery Map

| Phase | Outcome | Depends on | Suggested PR |
|---|---|---|---|
| 1 | 所有下单/撤单经过统一门禁，模拟资金和回测估值正确 | 无 | `fix/execution-safety` |
| 2 | 风险、审批、回测、状态循环和研究数据形成真实闭环 | Phase 1 | `fix/core-data-contracts` |
| 3 | 八个页面只展示已有能力，删除虚假/空置平台面 | Phase 2 | `refactor/core-console-scope` |
| 4 | 平板/移动导航可用，键盘、表单、语言和视觉状态统一 | Phase 3 | `fix/responsive-accessibility` |
| 5 | 部署边界、文档与 CI 回归门禁和真实代码一致 | Phase 4 | `chore/delivery-gates` |

## File Boundary

### New focused modules

- `apps/api/src/modules/risk/risk-state.ts`: 唯一 kill switch 与风险参数状态、解析和读取接口。
- `apps/api/src/modules/risk/execution-policy.ts`: broker mutation 的统一服务端门禁。
- `apps/api/test/execution-safety.test.ts`: live gate、权限、kill switch 和 raw Alpaca mutation 回归。
- `apps/api/test/core-contracts.test.ts`: 风险、审批、回测和 research 核心契约回归。
- `apps/web/src/components/common/AsyncState.tsx`: loading/error/empty/unavailable/stale 的统一语义组件。
- `apps/web/src/components/common/AsyncState.css.ts`: 对应视觉样式。
- `apps/web/src/components/layout/MobileMoreMenu.tsx`: 移动端非核心入口菜单。
- `apps/web/src/components/layout/ConsoleChrome.test.tsx`: 响应式入口、焦点恢复和可访问名称测试。

### Modules to retire after consumers are removed

- `apps/web/src/modules/research/useResearchHub.ts`
- `apps/web/src/modules/research/ResearchActionBar.tsx`
- `apps/web/src/modules/research/ResearchAuditFeedRow.tsx`
- `apps/web/src/modules/research/ResearchEventInspectionPanel.tsx`
- `apps/web/src/modules/research/ResearchTimelineEventRow.tsx`
- `apps/web/src/modules/research/ResearchVersionSnapshotRow.tsx`
- `apps/web/src/modules/research/ResearchWorkflowStepRow.tsx`
- `apps/web/src/modules/research/researchEventInspection.tsx`
- `apps/web/src/modules/research/researchInspectionConfigs.ts`
- `apps/web/src/modules/research/researchTerminalConfigs.tsx`
- `apps/web/src/modules/research/useBacktestDetailPanels.ts`
- `apps/web/src/modules/research/useStrategyDetailPanels.ts`

只在 `rg` 确认零引用后删除这些文件。保留 `research.service.ts`、`useResearchWorkspaceData.ts`、`useStrategyDetail.ts`、`useBacktestRunDetail.ts`，但把它们改为调用当前核心 API。

---

## Phase 1 — Execution Safety and Financial Correctness

### Task 1: Add a single server-side execution policy

**Files:**

- Create: `apps/api/src/modules/risk/execution-policy.ts`
- Create: `apps/api/test/execution-safety.test.ts`
- Modify: `apps/api/src/gateways/alpaca.ts`
- Modify: `apps/api/src/gateways/alpaca-client.ts`
- Modify: `apps/web/src/app/providers/broker.ts`
- Modify: `docs/integrations.md`

- [ ] **Step 1: Write failing tests for live bypass and raw Alpaca mutation routes**

Add tests that construct a handler with `tradingMode: 'simulated'`, `alpacaUsePaper: false`, valid credentials, and no acknowledgement. Stub `globalThis.fetch` and assert:

```ts
test('rejects a live broker mutation outside acknowledged live mode', async () => {
  const handler = createGatewayHandler({
    tradingMode: 'simulated',
    alpacaUsePaper: false,
    alpacaKeyId: 'key',
    alpacaSecretKey: 'secret',
    liveTradingAck: '',
  });

  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/broker/orders',
    body: { orders: [{ symbol: 'SPY', side: 'BUY', qty: 1, type: 'market' }] },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json.code, 'LIVE_TRADING_DISABLED');
});

test('does not expose raw Alpaca order mutation routes', async () => {
  const response = await invokeGatewayRoute(createGatewayHandler(), {
    method: 'POST',
    path: '/api/v1/alpaca/broker/orders',
    body: { orders: [{ symbol: 'SPY', side: 'BUY', qty: 1, type: 'market' }] },
  });

  assert.equal(response.statusCode, 404);
});
```

- [ ] **Step 2: Run the focused API test and confirm it fails**

Run: `node --import tsx/esm --test apps/api/test/execution-safety.test.ts`

Expected: the simulated/live-base request reaches the existing handler instead of returning 409, and the raw Alpaca mutation route is still available.

- [ ] **Step 3: Implement a pure execution-policy decision**

Use a discriminated result so the HTTP layer does not duplicate policy logic:

```ts
import type { GatewayConfig } from '../../gateways/alpaca-config.js';
import type { KillSwitchState } from './risk-state.js';

export type ExecutionPolicyDecision =
  | { allowed: true }
  | { allowed: false; status: 403 | 409; code: string; message: string };

export function evaluateBrokerMutation(input: {
  config: GatewayConfig;
  permissions: string[];
  killSwitch: KillSwitchState;
}): ExecutionPolicyDecision {
  if (!input.permissions.includes('execution:approve')) {
    return { allowed: false, status: 403, code: 'FORBIDDEN', message: 'Execution approval permission is required.' };
  }
  if (input.killSwitch.active) {
    return { allowed: false, status: 409, code: 'KILL_SWITCH_ACTIVE', message: 'Execution is blocked by the kill switch.' };
  }
  if (!input.config.alpacaUsePaper && !input.config.liveTradingEnabled) {
    return { allowed: false, status: 409, code: 'LIVE_TRADING_DISABLED', message: 'Live trading is not fully acknowledged.' };
  }
  if (input.config.tradingMode !== 'live' && !input.config.alpacaUsePaper) {
    return { allowed: false, status: 409, code: 'MODE_ENDPOINT_MISMATCH', message: 'A non-live mode cannot use the live broker endpoint.' };
  }
  return { allowed: true };
}
```

Apply this decision before both unified submit and cancel. Remove mutation branches for `/api/alpaca/broker/orders`; retain Alpaca market-data routes. Change `alpacaBroker()` to use `${API_PREFIX}/broker`, so the browser has one broker mutation path.

- [ ] **Step 4: Make simulated adapter selection explicit**

In `alpaca-client.ts`, replace the fallback-to-Alpaca behavior with exhaustive HTTP handling. The browser-owned simulated broker must never fall through to Alpaca:

```ts
if (config.brokerAdapter === 'simulated') {
  writeJson(res, 409, {
    code: 'SIMULATED_BROKER_LOCAL_ONLY',
    message: 'The simulated broker executes inside the local web runtime.',
  });
  return;
}
if (config.brokerAdapter === 'custom-http') {
  await handleCustomBrokerSubmit(config, req, res);
  return;
}
if (config.brokerAdapter === 'alpaca') {
  await handleSubmitOrders(config, req, res);
  return;
}
writeJson(res, 400, {
  code: 'UNSUPPORTED_BROKER_ADAPTER',
  message: 'Unsupported broker adapter.',
});
```

- [ ] **Step 5: Run tests and commit**

Run:

```bash
npm run test:api
npm run test:web
npm run typecheck
```

Expected: all tests pass; raw Alpaca mutations return 404; live-base mutations return 409 unless every gate is satisfied.

Commit:

```bash
git add apps/api/src/modules/risk/execution-policy.ts apps/api/test/execution-safety.test.ts apps/api/src/gateways/alpaca.ts apps/api/src/gateways/alpaca-client.ts apps/web/src/app/providers/broker.ts docs/integrations.md
git commit -m "fix: enforce broker execution safety gates"
```

### Task 2: Make kill switch and risk parameters authoritative

**Files:**

- Create: `apps/api/src/modules/risk/risk-state.ts`
- Modify: `packages/shared-types/src/trading.ts`
- Modify: `apps/api/src/app/routes/core-data.ts`
- Modify: `apps/api/src/app/routes/routers/risk-router.ts`
- Modify: `apps/api/src/app/routes/routers/trading-router.ts`
- Modify: `apps/api/test/execution-safety.test.ts`
- Create: `apps/api/test/core-contracts.test.ts`

- [ ] **Step 1: Add failing tests for kill-switch enforcement and invalid risk values**

```ts
test('kill switch blocks terminal and broker mutations', async () => {
  await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/kill-switch',
    body: { active: true, reason: 'operator stop' },
  });

  const terminal = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/trading/orders',
    body: { symbol: 'SPY', side: 'BUY', orderType: 'market', qty: 1 },
  });
  assert.equal(terminal.statusCode, 409);
  assert.equal(terminal.json.code, 'KILL_SWITCH_ACTIVE');
});

test('rejects non-numeric approval thresholds', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/risk/parameters',
    body: { requireApprovalAboveNotional: 'disabled' },
  });
  assert.equal(response.statusCode, 400);
});
```

- [ ] **Step 2: Define the shared contract and explicit parser**

Add to `packages/shared-types/src/trading.ts`:

```ts
export type RiskParameters = {
  maxPositionWeightPct: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  requireApprovalAboveNotional: number;
};

export type KillSwitchState = {
  active: boolean;
  activatedAt: string | null;
  activatedBy: string | null;
  reason: string | null;
};
```

Implement parsing without implicit coercion:

```ts
function finiteNumber(value: unknown, key: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RiskParameterError(`${key} must be between ${min} and ${max}.`);
  }
  return value;
}
```

Allowed ranges: position 1–100%, daily loss 0.1–100%, drawdown 0.1–100%, approval notional 0–1,000,000,000.

- [ ] **Step 3: Use one state from every consumer**

Expose `getKillSwitch()`, `setKillSwitch()`, `getRiskParameters()`, `updateRiskParameters()` and `resetRiskParameters()` from `risk-state.ts`. Remove the route-local kill switch and `core-data.ts` risk object. `getRiskWorkbench()` must return `getKillSwitch()`; `assessExecutionCandidate()` must immediately return `blocked` when active.

- [ ] **Step 4: Return stable HTTP errors**

Catch `RiskParameterError` in `risk-router.ts` and return:

```ts
writeJson(res, 400, {
  ok: false,
  code: 'INVALID_RISK_PARAMETERS',
  message: error.message,
});
```

- [ ] **Step 5: Verify and commit**

Run: `npm run test:api && npm run typecheck`

Commit:

```bash
git add packages/shared-types/src/trading.ts apps/api/src/modules/risk/risk-state.ts apps/api/src/app/routes/core-data.ts apps/api/src/app/routes/routers/risk-router.ts apps/api/src/app/routes/routers/trading-router.ts apps/api/test
git commit -m "fix: make risk controls authoritative"
```

### Task 3: Fix simulated broker oversell and batch idempotency

**Files:**

- Modify: `packages/trading-engine/src/execution/simulated-broker-adapter.ts`
- Modify: `packages/trading-engine/test/broker-adapter.test.ts`
- Modify: `apps/api/src/gateways/alpaca-client.ts`
- Modify: `apps/api/test/execution-safety.test.ts`

- [ ] **Step 1: Add failing oversell and partial-batch tests**

```ts
test('rejects a sell larger than the simulated long position', async () => {
  const broker = createSimulatedBrokerAdapter({ seed: 1 });
  await broker.submitOrder({ clientOrderId: 'buy-1', symbol: 'SPY', side: 'BUY', qty: 1, price: 100 });
  const result = await broker.submitOrder({ clientOrderId: 'sell-1', symbol: 'SPY', side: 'SELL', qty: 10, price: 100 });
  const account = await broker.fetchAccount();
  const positions = await broker.fetchPositions();

  assert.equal(result.status, 'rejected');
  assert.equal(result.rejectReason, 'Insufficient simulated position.');
  assert.equal(account.cash, 999_900);
  assert.equal(positions[0].qty, 1);
});
```

For the API batch test, make the first upstream request return 200 and the second throw. Assert the response contains one accepted and one rejected result and does not return a generic 500.

- [ ] **Step 2: Reject oversell before mutating state**

```ts
if (request.side === 'SELL' && (!existing || request.qty > existing.qty)) {
  const rejected: BrokerOrderStatus = {
    clientOrderId: request.clientOrderId,
    brokerId: nextId(),
    status: 'rejected',
    filledQty: 0,
    avgFillPrice: 0,
    submittedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    rejectReason: 'Insufficient simulated position.',
  };
  orders.set(request.clientOrderId, rejected);
  return rejected;
}
```

- [ ] **Step 3: Make each batch item deterministic and isolated**

Require or derive a stable ID from immutable request fields:

```ts
function stableClientOrderId(order: BrokerOrder, index: number) {
  return order.clientOrderId || `qp-${order.account || 'default'}-${order.symbol}-${order.side}-${order.qty}-${index}`;
}
```

Wrap every upstream request independently and return HTTP 207 when accepted and rejected orders are both present; return 502 only when every order failed before acknowledgement.

- [ ] **Step 4: Verify**

Run: `npm run test:engine && npm run test:api`

- [ ] **Step 5: Commit**

```bash
git add packages/trading-engine/src/execution/simulated-broker-adapter.ts packages/trading-engine/test/broker-adapter.test.ts apps/api/src/gateways/alpaca-client.ts apps/api/test/execution-safety.test.ts
git commit -m "fix: preserve broker order invariants"
```

### Task 4: Fix missing-bar valuation in the backtest engine

**Files:**

- Modify: `packages/trading-engine/src/backtest/engine.ts`
- Modify: `packages/trading-engine/test/backtest-engine.test.ts`

- [ ] **Step 1: Add a failing constant-price missing-bar regression**

```ts
test('uses the last known close to value a holding on a missing-bar date', () => {
  const result = runBacktestEngine(buildConfigWithConstantBarsAndOneGap());
  assert.equal(result.metrics.maxDrawdownPct, 0);
  assert.ok(result.equityCurve.every((point) => point.equity > 99_000));
});
```

- [ ] **Step 2: Confirm the test reports the current false drawdown**

Run: `node --import tsx/esm --test packages/trading-engine/test/backtest-engine.test.ts`

Expected: max drawdown is approximately 24% on the missing date.

- [ ] **Step 3: Separate valuation prices from tradable bars**

Track last closes while iterating dates:

```ts
const lastCloseBySymbol = new Map<string, number>();

for (const date of dates) {
  for (const state of symbolStates) {
    const bar = state.bars.get(date);
    if (bar) lastCloseBySymbol.set(state.symbol, bar.close);
  }

  const prices = new Map(lastCloseBySymbol);
  const portfolioValue = calculatePortfolioValue(cash, holdings, prices);

  for (const state of symbolStates) {
    const bar = state.bars.get(date);
    if (!bar) continue;
    evaluateSignalAndTrade(state, bar, portfolioValue);
  }
}
```

Missing bars may be used for valuation only; they must not emit signals or fills.

- [ ] **Step 4: Run the complete engine suite**

Run: `npm run test:engine`

- [ ] **Step 5: Commit**

```bash
git add packages/trading-engine/src/backtest/engine.ts packages/trading-engine/test/backtest-engine.test.ts
git commit -m "fix: value holdings across missing bars"
```

---

## Phase 2 — Core Runtime and Data Contracts

### Task 5: Make execution actions explicit state transitions

**Files:**

- Modify: `apps/api/src/app/routes/core-data.ts`
- Modify: `apps/api/src/app/routes/routers/execution-router.ts`
- Modify: `apps/api/test/core-contracts.test.ts`

- [ ] **Step 1: Add failing approve/cancel/reconcile transition tests**

```ts
test('approve moves a plan out of awaiting approval', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/execution/plans/plan-momentum-core/approve',
    body: {},
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json.plan.status, 'ready');
  assert.equal(response.json.plan.approvalState, 'not_required');
  assert.equal(response.json.plan.lifecycleStatus, 'routing');
});
```

- [ ] **Step 2: Replace URL-to-status assignment with an action map**

```ts
const executionTransitions = {
  approve: { status: 'ready', approvalState: 'not_required', lifecycleStatus: 'routing' },
  cancel: { status: 'blocked', lifecycleStatus: 'cancelled' },
  reconcile: { status: 'ready', lifecycleStatus: 'reconciled' },
} as const;
```

Reject unknown actions with 400 `INVALID_EXECUTION_ACTION`. Keep `updateExecutionPlan()` internal and typed; routes call `applyExecutionAction(planId, action, metadata)`.

- [ ] **Step 3: Make runtime events use the action name, not status**

Record `type: action`, `before`, `after`, and `createdAt` so approval history remains understandable.

- [ ] **Step 4: Run API tests and typecheck**

Run: `npm run test:api && npm run typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/routes/core-data.ts apps/api/src/app/routes/routers/execution-router.ts apps/api/test/core-contracts.test.ts
git commit -m "fix: enforce execution plan transitions"
```

### Task 6: Connect the backtest API to the existing engine

**Files:**

- Modify: `apps/api/src/app/routes/core-data.ts`
- Modify: `apps/api/src/app/routes/routers/backtest-router.ts`
- Modify: `packages/shared-types/src/trading.ts`
- Modify: `apps/api/test/core-contracts.test.ts`
- Modify: `apps/web/src/modules/research/research.service.ts`
- Modify: `apps/web/src/pages/backtest/BacktestPage.tsx`

- [ ] **Step 1: Add failing tests that reject forged metrics and unknown strategies**

```ts
test('runs the engine instead of accepting client metrics', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/backtest/runs',
    body: { strategyId: 'momentum-core', windowLabel: '30D', metrics: { sharpe: 999 } },
  });
  assert.equal(response.statusCode, 200);
  assert.notEqual(response.json.result.metrics.sharpe, 999);
  assert.equal(response.json.run.strategyId, 'momentum-core');
});

test('rejects a backtest for an unknown strategy', async () => {
  const response = await invokeGatewayRoute(handler, {
    method: 'POST',
    path: '/api/v1/backtest/runs',
    body: { strategyId: 'missing', windowLabel: '30D' },
  });
  assert.equal(response.statusCode, 404);
});
```

- [ ] **Step 2: Define the accepted request contract**

```ts
export type BacktestRunRequest = {
  strategyId: string;
  windowLabel: '30D' | '90D' | '1Y';
  initialCapital?: number;
  universe?: string[];
};
```

Ignore no unknown fields silently: reject `metrics`, invalid dates, empty universe, non-positive capital, and more than 50 symbols.

- [ ] **Step 3: Build a server-owned BacktestConfig and call the engine**

Map windows to deterministic date ranges ending at the current UTC date. Derive thresholds from the selected strategy and defaults, call `runBacktestEngine()`, then map only engine output into `backtestRuns` and `backtestResults`.

```ts
const engineResult = runBacktestEngine({
  strategyId: strategy.id,
  runId,
  startDate,
  endDate,
  initialCapital,
  universe,
  buyThreshold: 74,
  sellThreshold: 38,
  maxPositionWeight: getRiskParameters().maxPositionWeightPct / 100,
  slippagePct: 0.001,
  commissionPct: 0.001,
});
```

- [ ] **Step 4: Make the UI send only supported parameters**

Use the existing window selector. Remove governance/evaluate wording from the run action; show engine result, error and retry states.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:engine && npm run test:api && npm run test:web && npm run typecheck`

Commit:

```bash
git add apps/api/src/app/routes packages/shared-types/src/trading.ts apps/api/test/core-contracts.test.ts apps/web/src/modules/research/research.service.ts apps/web/src/pages/backtest/BacktestPage.tsx
git commit -m "fix: run backtests through the trading engine"
```

### Task 7: Restore the real frontend state cycle and safe defaults

**Files:**

- Modify: `apps/web/src/store/trading-system/TradingSystemProvider.tsx`
- Modify: `apps/web/src/store/trading-system/core/state.ts`
- Modify: `apps/web/src/store/trading-system/core/lifecycle.ts`
- Modify: `apps/web/src/app/api/controlPlane.ts`
- Modify: `apps/web/src/store/trading-system/TradingSystemProvider.test.tsx`

- [ ] **Step 1: Replace mock-only tests with a rendered cycle test**

Render the provider with deterministic market and broker providers. Assert the first cycle increments `cycle`, fills `marketClock`, changes `engineStatus` from BOOTING, and updates connection state only after provider success.

```ts
expect(screen.getByTestId('cycle').textContent).toBe('1');
expect(screen.getByTestId('engine').textContent).not.toBe('BOOTING');
expect(screen.getByTestId('clock').textContent).not.toBe('');
```

- [ ] **Step 2: Confirm the current identity cycle fails the test**

Run: `npx vitest run --config apps/web/vite.config.ts apps/web/src/store/trading-system/TradingSystemProvider.test.tsx --environment jsdom`

- [ ] **Step 3: Call `advanceState` with the provider ref**

```ts
const runCycle = useCallback(async () => {
  if (busyRef.current) return;
  busyRef.current = true;
  try {
    const nextState = await advanceState(stateRef.current, providersRef.current);
    stateRef.current = nextState;
    setState(nextState);
  } catch (error) {
    setState((current) => markCycleFailed(current, error));
  } finally {
    busyRef.current = false;
  }
}, []);
```

Remove `runStateCycle()` and the unused `runCycle()` shim from `controlPlane.ts`.

- [ ] **Step 4: Make initial state honest**

Set `liveTrade: false`, provider `connected: false`, empty live holdings, and `engineStatus: 'BOOTING'`. Do not log “finished initialization” until the first successful cycle.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck`

Commit:

```bash
git add apps/web/src/store/trading-system apps/web/src/app/api/controlPlane.ts
git commit -m "fix: restore the local trading state cycle"
```

### Task 8: Replace missing research hub with core API aggregation

**Files:**

- Modify: `packages/shared-types/src/trading.ts`
- Modify: `apps/web/src/modules/research/research.service.ts`
- Modify: `apps/web/src/modules/research/useResearchWorkspaceData.ts`
- Delete: `apps/web/src/modules/research/useResearchHub.ts`
- Modify: `apps/web/src/pages/research-pages.test.tsx`
- Modify: `apps/api/test/core-contracts.test.ts`

- [ ] **Step 1: Add contract tests for the three existing endpoints**

Assert `/strategy/catalog`, `/backtest/runs`, and `/backtest/results` all return arrays and that `/research/hub` remains 404. The plan deliberately removes the frontend dependency instead of adding another backend aggregate route.

- [ ] **Step 2: Define a narrow frontend snapshot**

```ts
export type ResearchCoreSnapshot = {
  strategies: StrategyCatalogRecord[];
  runs: BacktestRunRecord[];
  results: BacktestResultRecord[];
  loading: boolean;
  error: string;
};
```

- [ ] **Step 3: Fetch the existing endpoints in one hook**

```ts
const [catalog, runs, results] = await Promise.all([
  fetchStrategyCatalog(),
  fetchBacktestRuns(),
  fetchBacktestResults(),
]);

return {
  strategies: catalog.strategies,
  runs: runs.runs,
  results: results.results,
};
```

Do not request workflows, governance actions, audit feeds or workbench snapshots.

- [ ] **Step 4: Update page tests to use the narrow snapshot**

Tests must cover successful data, empty arrays and one failed request. The failed state must render an error with a retry action; it must not render fake strategy cards.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:api && npm run test:web && npm run typecheck`

Commit:

```bash
git add packages/shared-types/src/trading.ts apps/web/src/modules/research apps/web/src/pages/research-pages.test.tsx apps/api/test/core-contracts.test.ts
git commit -m "fix: use core research data contracts"
```

---

## Phase 3 — Product-Surface Reduction and Truthful States

### Task 9: Reduce Strategies and Backtest to their core loops

**Files:**

- Modify: `apps/web/src/pages/strategies/StrategiesPage.tsx`
- Modify: `apps/web/src/pages/backtest/BacktestPage.tsx`
- Modify: `apps/web/src/pages/research-pages.test.tsx`
- Modify: `apps/web/src/modules/research/research.service.ts`
- Delete: the retired research modules listed in “File Boundary” after zero-reference verification

- [ ] **Step 1: Write page-structure tests before removing panels**

Strategies must render catalog, selected strategy, edit form and Backtest CTA; Backtest must render parameters, run queue, selected result and return-to-strategy CTA. Assert absent text for governance, workflow, scheduler, incident, report and Stage 2 panels.

- [ ] **Step 2: Validate strategy numeric inputs before submit**

```ts
function parseStrategyNumber(value: string, label: string, min: number, max: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return { ok: false as const, message: `${label} must be between ${min} and ${max}.` };
  }
  return { ok: true as const, value: parsed };
}
```

Use `type="number"`, `min`, `max`, `step`, field-level errors, and disable save until all values are valid.

- [ ] **Step 3: Replace both long pages with four-section composition**

Strategies: `StrategyCatalog`, `StrategyDetail`, `StrategyEditor`, `BacktestHandoff`.

Backtest: `BacktestForm`, `BacktestRunList`, `BacktestResult`, `StrategyReturnLink`.

Reuse current panels and tokens; do not create routes or new workflow concepts.

- [ ] **Step 4: Remove zero-reference research modules and stale shared types**

Run:

```bash
rg -n "ResearchActionBar|ResearchAuditFeedRow|ResearchWorkflowStepRow|useResearchHub|useBacktestDetailPanels|useStrategyDetailPanels" apps/web/src packages/shared-types/src
```

Expected before deletion: references exist only in the files being removed. Expected after deletion: no matches.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck && npm run build`

Commit:

```bash
git add apps/web/src/pages/strategies apps/web/src/pages/backtest apps/web/src/modules/research apps/web/src/pages/research-pages.test.tsx packages/shared-types/src/trading.ts
git commit -m "refactor: focus research pages on core workflows"
```

### Task 10: Reduce Settings to supported configuration

**Files:**

- Modify: `apps/web/src/pages/console/routes/SettingsPage.tsx`
- Modify: `apps/web/src/app/api/controlPlane.ts`
- Modify: `apps/web/src/pages/settings-page.test.tsx`
- Delete: `apps/web/src/pages/console/components/AccountProfilePanel.tsx`
- Delete: `apps/web/src/pages/console/components/AccessPolicyPanel.tsx`
- Delete: `apps/web/src/pages/console/components/BrokerBindingsPanel.tsx`
- Modify: `packages/shared-types/src/trading.ts`

- [ ] **Step 1: Add tests for the supported Settings surface**

Assert Settings contains runtime mode/provider status, four backend risk fields, locale and theme. Assert it does not render invented account names, organization/workspace permissions or broker-binding forms.

- [ ] **Step 2: Use the shared backend risk type directly**

Delete the frontend-only `RiskParameters` declaration and import the shared type. Inputs must preserve backend units: percentages are displayed as percentages and sent unchanged; approval threshold is currency notional.

- [ ] **Step 3: Remove absent `/user-account*` calls and fallback data**

Delete fetch/update helpers and all effects that catch 404 into `account=null`. Session identity may be shown read-only from `/auth/session`; it must not become an editable account-management feature.

- [ ] **Step 4: Keep live controls off unless the server reports capability**

Render live mode disabled when broker health reports `liveTradingEnabled: false`; include the server reason. Do not infer readiness from local storage or credential-looking form values.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck`

Commit:

```bash
git add apps/web/src/pages/console/routes/SettingsPage.tsx apps/web/src/pages/console/components apps/web/src/app/api/controlPlane.ts apps/web/src/pages/settings-page.test.tsx packages/shared-types/src/trading.ts
git commit -m "refactor: limit settings to supported controls"
```

### Task 11: Make Market, Dashboard, Risk and Execution truthful and concise

**Files:**

- Modify: `apps/web/src/pages/console/routes/OverviewPage.tsx`
- Modify: `apps/web/src/pages/console/routes/MarketPage.tsx`
- Modify: `apps/web/src/pages/risk/RiskPage.tsx`
- Modify: `apps/web/src/pages/console/routes/ExecutionPage.tsx`
- Modify: `apps/web/src/pages/ui-workflow-polish.test.tsx`
- Modify: `apps/web/src/modules/risk/risk-workbench.test.tsx`
- Delete: `apps/web/src/modules/risk/RiskPolicyEditor.tsx`
- Modify: `apps/web/src/app/api/controlPlane.ts`
- Modify: `apps/api/src/app/routes/routers/risk-router.ts`
- Modify: `packages/shared-types/src/trading.ts`
- Modify: `apps/api/test/core-contracts.test.ts`

- [ ] **Step 1: Add absence and state-truth tests**

Assert:

- Dashboard does not display connected/running before a successful cycle.
- Market never labels derived values as Level 2 or real-time order book.
- Risk shows blocked when kill switch is active and does not show “当前可交易”.
- Execution only renders approval queue, orders, positions and execution events.
- No page renders worker, scheduler, incident recovery or notification-center text.
- `/api/v1/risk/policies` returns 404 because the core console uses one explicit risk-parameter set, not a multi-policy editor.

- [ ] **Step 2: Remove simulated Level 2 claims**

Keep price/history/provider freshness. If derived spread remains useful, label it `Simulated estimate`/`模拟估算`, place it behind an explicit badge, and never call it order-book data.

- [ ] **Step 3: Drive all posture copy from actual state**

Use kill switch, provider connection, last sync and approval queue as inputs. Unknown state must display unknown/stale, never healthy or tradable by default.

- [ ] **Step 4: Remove non-core panels and dead hooks**

Risk keeps posture, parameters, kill switch and events. Delete `RiskPolicyEditor`, policy mutation routes, `runRiskPolicyAction()` and their shared response types so multiple active policies cannot exist. Execution keeps plans/approvals, orders, positions and events. Remove `/notifications` navigation; incident actions select the relevant local risk/execution item instead.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck && npm run build`

Commit:

```bash
git add apps/web/src/pages apps/web/src/modules/risk/risk-workbench.test.tsx
git commit -m "refactor: align console pages with real capabilities"
```

---

## Phase 4 — Responsive, Accessibility, and Visual Consistency

### Task 12: Repair tablet and mobile navigation

**Files:**

- Modify: `apps/web/src/components/layout/ConsoleChrome.css.ts`
- Modify: `apps/web/src/components/layout/MobileBottomNav.tsx`
- Create: `apps/web/src/components/layout/MobileMoreMenu.tsx`
- Create: `apps/web/src/components/layout/ConsoleChrome.test.tsx`
- Modify: `apps/web/src/app/styles/layout.css.ts`
- Modify: `apps/web/src/pages/trading/TradingPage.tsx`
- Modify: `apps/web/src/pages/trading/TradingPage.css.ts`

- [ ] **Step 1: Add viewport-independent structure tests**

Test that mobile nav has five visible destinations: Dashboard, Market, Trading, Risk, More. More exposes Strategies, Backtest, Execution and Settings. Test every route remains reachable by accessible name.

- [ ] **Step 2: Use one breakpoint map**

Export constants from `ConsoleChrome.css.ts`:

```ts
export const shellBreakpoints = {
  mobile: 'screen and (max-width: 640px)',
  compact: 'screen and (max-width: 1024px)',
} as const;
```

At `compact`, hide sidebar and show bottom/compact navigation. Delete literal `.app-shell`, `.sidebar`, `.main-panel` shell rules from `layout.css.ts` so only Vanilla Extract controls the shell.

- [ ] **Step 3: Add a real More menu**

Use a button with `aria-haspopup="menu"`, `aria-expanded`, a menu container, four `role="menuitem"` links, Escape close and focus restoration. Ensure each bottom target is at least 44px tall.

- [ ] **Step 4: Preserve symbol selection below 1180px**

When the watchlist panel hides, render a labeled compact `<select>` above the chart using the same `selectedSymbol` state. The options come from `state.stockStates`; changing it updates chart and order form.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck && npm run build`

Commit:

```bash
git add apps/web/src/components/layout apps/web/src/app/styles/layout.css.ts apps/web/src/pages/trading
git commit -m "fix: restore navigation across compact layouts"
```

### Task 13: Complete keyboard, form and document-language semantics

**Files:**

- Modify: `apps/web/src/components/layout/ConsoleChrome.tsx`
- Modify: `apps/web/src/components/command-palette/CommandPalette.tsx`
- Modify: `apps/web/src/components/layout/ConsoleChrome.test.tsx`
- Modify: `apps/web/src/pages/trading/TradingPage.tsx`
- Modify: `packages/ui/src/components/Input.tsx`
- Modify: `packages/ui/src/components/Select.tsx`
- Modify: `packages/ui/src/components/Table.tsx`
- Modify: `apps/web/src/modules/console/console.i18n.tsx`
- Modify: `apps/web/index.html`

- [ ] **Step 1: Add interaction tests**

Use jsdom and Testing Library to assert:

- Command palette opening moves focus to search; Escape restores focus to trigger.
- Dialog has `aria-modal="true"` and Tab stays inside while open.
- Theme trigger has a bilingual accessible name.
- Trading quantity/price inputs are found by label.
- Watchlist items respond to Enter and Space.
- Locale change updates `document.documentElement.lang` to `zh-CN` or `en`.

- [ ] **Step 2: Capture and restore modal focus**

Store the opener in `ConsoleChrome`, pass it to `CommandPalette`, and restore it during cleanup:

```ts
useEffect(() => {
  inputRef.current?.focus();
  return () => opener?.focus();
}, [opener]);
```

Add `aria-modal="true"` and a small focus-trap handler for Tab/Shift+Tab.

- [ ] **Step 3: Repair form semantics**

Render real `<label htmlFor>` elements, unique input IDs, `aria-describedby` for help/errors, and `role="status" aria-live="polite"` for order feedback. Replace the current custom Select internals with a styled native `<select>` so keyboard, combobox and option behavior come from the platform.

- [ ] **Step 4: Repair interactive rows and tabs**

Clickable rows receive `tabIndex={0}`, button semantics and Enter/Space handling. Tabs receive `aria-controls`, roving tab index and ArrowLeft/ArrowRight behavior.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run typecheck`

Commit:

```bash
git add apps/web/src/components apps/web/src/pages/trading apps/web/src/modules/console/console.i18n.tsx apps/web/index.html packages/ui/src/components
git commit -m "fix: complete console interaction semantics"
```

### Task 14: Unify asynchronous states, copy and visual tokens

**Files:**

- Create: `apps/web/src/components/common/AsyncState.tsx`
- Create: `apps/web/src/components/common/AsyncState.css.ts`
- Modify: `apps/web/src/components/common/index.ts`
- Modify: `apps/web/src/components/common/PanelHeader.tsx`
- Modify: `apps/web/src/app/styles/theme.css.ts`
- Modify: `packages/ui/src/theme.css.ts`
- Modify: `packages/ui/src/tokens/radii.css.ts`
- Modify: `packages/ui/src/tokens/spacing.css.ts`
- Modify: `packages/ui/src/tokens/colors.css.ts`
- Modify: `apps/web/src/pages/console/routes/OverviewPage.tsx`
- Modify: `apps/web/src/pages/console/routes/MarketPage.tsx`
- Modify: `apps/web/src/pages/trading/TradingPage.tsx`
- Modify: `apps/web/src/pages/strategies/StrategiesPage.tsx`
- Modify: `apps/web/src/pages/backtest/BacktestPage.tsx`
- Modify: `apps/web/src/pages/risk/RiskPage.tsx`
- Modify: `apps/web/src/pages/console/routes/ExecutionPage.tsx`
- Modify: `apps/web/src/pages/console/routes/SettingsPage.tsx`
- Modify: `apps/web/src/pages/ui-workflow-polish.test.tsx`

- [ ] **Step 1: Add rendering tests for all shared states**

```tsx
<AsyncState kind="loading" message="Loading market data" />
<AsyncState kind="error" message="Market data unavailable" onRetry={retry} />
<AsyncState kind="empty" message="No execution plans" />
<AsyncState kind="stale" message="Last sync is stale" />
<AsyncState kind="unavailable" message="This local runtime does not provide account management" />
```

Assert icon, heading, message, optional retry, and non-color text label are present.

- [ ] **Step 2: Replace local page states with the shared component**

Every async page query must select exactly one of loading, error, empty, stale or content. Remove optimistic fallback cards and mixed English backend placeholder text.

- [ ] **Step 3: Normalize copy and status formatting**

Add bilingual keys for simulated, paper, live, unknown, unavailable, stale, connected, disconnected, blocked and approval required. Format percentage signs once, removing output such as `++0.07%`.

- [ ] **Step 4: Align shared UI tokens to app tokens**

Map shared Card/Button/Input radii, spacing, surface, border and focus ring to the current terminal app variables. Replace onboarding emoji with icons from `AppIcons.tsx`. Keep the existing palette and typography direction; do not redesign it.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:web && npm run lint && npm run typecheck && npm run build`

Commit:

```bash
git add apps/web/src/components/common apps/web/src/app/styles apps/web/src/pages packages/ui/src apps/web/src/pages/ui-workflow-polish.test.tsx
git commit -m "refactor: unify console states and visual tokens"
```

---

## Phase 5 — Deployment, Documentation, and Regression Gates

### Task 15: Remove the inactive API stack and fix multi-origin CORS

**Files:**

- Delete: `apps/api/src/app/hono-app.ts`
- Delete: `apps/api/src/lib/env.ts`
- Delete: `apps/api/src/middleware/auth.ts`
- Delete: `apps/api/src/middleware/rate-limit.ts`
- Delete: `apps/api/src/middleware/request-id.ts`
- Modify: `apps/api/src/gateways/alpaca-client.ts`
- Modify: `apps/api/src/gateways/alpaca.ts`
- Modify: `apps/api/package.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `apps/api/test/gateway-smoke.test.ts`

- [ ] **Step 1: Add failing CORS tests to the gateway smoke suite**

Set `CORS_ORIGINS=https://one.example,https://two.example`. Send preflight requests from both origins and assert each response echoes the matching allowed origin, includes `Vary: Origin`, and allows `Authorization`, `Content-Type`, and `X-Request-Id`. Assert an unlisted origin receives no allow-origin header.

- [ ] **Step 2: Make CORS request-aware**

```ts
function applyCors(req: IncomingMessage, res: ServerResponse) {
  const allowed = (process.env.CORS_ORIGINS || 'http://localhost:8080')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
}
```

Call it once at the beginning of the actual native Node handler. Remove the static first-origin header from `writeJson()`.

- [ ] **Step 3: Delete the unused Hono/env path**

Delete the unreferenced Hono app, Hono middleware and Zod env module. Remove `@hono/node-server`, `hono`, and `zod` from `apps/api/package.json`, and remove the duplicate root `hono` dependency from `package.json`; run `npm install --package-lock-only` to update the lockfile. Keep the native `*-http.ts` middleware used by `alpaca.ts`.

- [ ] **Step 4: Prove there is one startup path**

Run:

```bash
rg -n "hono|USE_HONO|getEnv\(|middleware/auth\.js|middleware/rate-limit\.js|middleware/request-id\.js" apps/api/src apps/api/package.json
```

Expected: no matches. `apps/api/src/main.ts` starts `createGatewayServer()` through the native handler only.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:api && npm run typecheck && npm audit --omit=dev --audit-level=high`

Commit:

```bash
git add apps/api/src apps/api/test/gateway-smoke.test.ts apps/api/package.json package.json package-lock.json
git commit -m "refactor: keep one gateway runtime path"
```

### Task 16: Align runtime validation and deployment boundary

**Files:**

- Modify: `scripts/check-runtime-env.ts`
- Create: `scripts/check-runtime-env.test.ts`
- Modify: `vercel.json`
- Modify: `apps/web/src/app/api/http.ts`
- Modify: `.env.example`
- Modify: `docs/deployment.md`
- Modify: `README.md`

- [ ] **Step 1: Add runtime matrix tests**

Cover these valid combinations:

- simulated + simulated market + simulated broker
- paper + alpaca market + alpaca paper broker
- live + alpaca market + alpaca live broker + exact live acknowledgement
- paper/custom-http with required HTTP URLs

Cover invalid combinations: simulated with Alpaca live endpoint, live without acknowledgement, custom-http without URL, mismatched frontend/backend mode.

- [ ] **Step 2: Make validation match runtime types**

Allowed values must come from the same literal sets used by shared runtime config: mode `simulated|paper|live`; provider `simulated|custom-http|alpaca`. Enforce acknowledgement only for live and require `ALPACA_USE_PAPER=false` only for live.

- [ ] **Step 3: Make SPA/API deployment explicit**

Keep Vercel as SPA hosting with `outputDirectory: "apps/web/dist"`. Configure SPA rewrites so only non-API routes reach `index.html`; `/api/v1/*` must not return HTML. Require `VITE_API_BASE_URL` for hosted builds that use an external gateway.

- [ ] **Step 4: Reject HTML masquerading as JSON**

In `fetchJson`, inspect `content-type`; if it is not JSON, throw `ApiResponseError('API returned a non-JSON response.')`. Add a unit test using an HTML 200 response.

- [ ] **Step 5: Verify and commit**

Run: `node --import tsx/esm --test scripts/check-runtime-env.test.ts && npm run check:runtime-env && npm run test:web && npm run build`

Commit:

```bash
git add scripts/check-runtime-env.ts scripts/check-runtime-env.test.ts vercel.json apps/web/src/app/api/http.ts .env.example docs/deployment.md README.md
git commit -m "fix: align runtime and deployment configuration"
```

### Task 17: Add real gateway and browser regression gates

**Files:**

- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.github/workflows/ci.yml`
- Modify: `apps/api/test/gateway-smoke.test.ts`
- Modify: `apps/web/src/components/layout/ConsoleChrome.test.tsx`
- Delete: `e2e/smoke.spec.ts`
- Create: `e2e/core-console.spec.ts`
- Create: `playwright.config.ts`
- Modify: `CONTRIBUTING.md`
- Modify: `docs/integrations.md`
- Modify: `docs/operations-handbook.md`

- [ ] **Step 1: Extend the gateway smoke suite**

Start `createGatewayServer()` on an ephemeral port and assert `/api/v1/health`, `/auth/session`, `/strategy/catalog`, `/backtest/runs`, `/risk/workbench`, and `/execution/ledger` return JSON. Assert `/research/hub`, `/user-account`, `/notifications` and raw Alpaca mutations return 404.

- [ ] **Step 2: Add a browser-level responsive smoke runner**

Add `@playwright/test` as a dev dependency and a `test:e2e` script. Replace the unexecuted smoke file with `e2e/core-console.spec.ts`. The suite must fail on HTML API responses, absent navigation at 768px, clipped Settings/More at 390px, and missing symbol selection at 900px.

Configure the two existing development processes in `playwright.config.ts`:

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://127.0.0.1:8080' },
  webServer: [
    { command: 'npm run gateway', port: 8787, reuseExistingServer: !process.env.CI },
    { command: 'npm run dev', port: 8080, reuseExistingServer: !process.env.CI },
  ],
});
```

```ts
import { expect, test } from '@playwright/test';

test('keeps every core route reachable at compact widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: /more|更多/i }).click();
  await expect(page.getByRole('menuitem', { name: /settings|设置/i })).toBeVisible();

  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/trading');
  await expect(page.getByRole('combobox', { name: /symbol|标的/i })).toBeVisible();
});
```

- [ ] **Step 3: Make CI run every gate used by local verify**

Add `npm run check:no-root-artifacts`, runtime-env unit tests, gateway smoke, `npm run test:e2e`, and responsive component tests. CI installs Chromium with `npx playwright install --with-deps chromium`. Bundle size over 1500KB must exit 1 instead of only emitting a warning.

- [ ] **Step 4: Rewrite stale contributor and integration docs**

Remove worker, control-plane-runtime, scheduler and `.mjs` references. Document actual commands, `/api/v1` proxy path, unified broker mutation endpoint, deployment split and the four live gates.

- [ ] **Step 5: Run final verification and commit**

Run:

```bash
npm run verify
npm audit --omit=dev --audit-level=high
git status --short
```

Expected: all tests, typecheck and build pass; audit reports zero high-severity production vulnerabilities; `git status --short` only lists the intended Phase 5 files before commit.

Commit:

```bash
git add package.json package-lock.json .github/workflows/ci.yml apps/api/test apps/web/src/components/layout e2e CONTRIBUTING.md docs
git commit -m "test: enforce core console delivery gates"
```

---

## Final Acceptance Checklist

### Safety and correctness

- [ ] No browser or API path can submit/cancel an order without the unified execution policy.
- [ ] Simulated/paper modes cannot target the Alpaca live base URL.
- [ ] Live mode requires exact acknowledgement, live endpoint, permission, risk pass, approval and inactive kill switch.
- [ ] Kill switch blocks terminal, unified broker submit and cancel, and is reflected in Risk/workbench.
- [ ] Simulated broker cannot create cash by overselling.
- [ ] Batch partial success is explicit and retry IDs are stable.
- [ ] Missing bars do not create false portfolio drawdowns.
- [ ] Backtest metrics are generated by the engine, not accepted from the client.

### Product depth and truthfulness

- [ ] Dashboard leaves BOOTING after a real cycle and never defaults to connected/live.
- [ ] Strategies and Backtest work without `/research/hub`.
- [ ] Settings contains no fake account, access-policy or broker-binding forms.
- [ ] Market does not claim simulated estimates are Level 2 data.
- [ ] Risk and Execution contain only their core decision/action loops.
- [ ] No empty worker, scheduler, governance, incident, notification or institutional-report panels remain.

### UI and interaction

- [ ] All eight routes are reachable at 390px, 768px, 1024px and desktop widths.
- [ ] Trading symbol selection remains available below 1180px.
- [ ] Command palette restores focus and traps focus while open.
- [ ] Forms have labels, errors are associated, feedback uses live regions, and rows/tabs support keyboard input.
- [ ] Locale switching updates the document language.
- [ ] Loading, error, empty, stale, unavailable and simulated states share one visual and copy system.

### Delivery

- [ ] `npm run verify` passes.
- [ ] `npm audit --omit=dev --audit-level=high` passes.
- [ ] CI runs the same critical checks as local verify.
- [ ] Hosted SPA never returns `index.html` for `/api/v1/*`.
- [ ] README, deployment, integration, operations and contribution docs describe only current code.

## Review Checkpoints

After each phase, stop and review:

1. `git diff --stat` contains only that phase's scope.
2. Focused tests fail before implementation and pass afterward.
3. `npm run typecheck` passes.
4. The running UI is captured at desktop, 768px and 390px for any visual phase.
5. No new route, product role, workflow or data source was introduced.

Do not begin Phase 3 visual/scope work while any Phase 1 or Phase 2 correctness test is failing.
