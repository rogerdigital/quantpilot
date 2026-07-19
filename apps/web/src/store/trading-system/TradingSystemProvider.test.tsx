// @vitest-environment jsdom

import type { BrokerOrder, OperatorSession } from '@shared-types/trading.ts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { markCycleFailed } from './core/lifecycle.ts';
import { createInitialState } from './core/state.ts';
import { TradingSystemProvider, useTradingSystem } from './TradingSystemProvider.tsx';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockFetchOperatorSession = vi.fn();
const mockReportOperatorAction = vi.fn();
const mockApproveExecutionPlan = vi.fn();
const mockFetchExecutionPlanDetail = vi.fn();
const mockSubmitTerminalOrder = vi.fn();
const mockGetQuotePatch = vi.fn();
const mockSyncState = vi.fn();
const mockProviderState = vi.hoisted(() => ({
  initialApprovalQueue: [] as BrokerOrder[],
}));

vi.mock('../../app/api/controlPlane.ts', () => ({
  approveExecutionPlan: (...args: unknown[]) => mockApproveExecutionPlan(...args),
  fetchExecutionPlanDetail: (...args: unknown[]) => mockFetchExecutionPlanDetail(...args),
  fetchOperatorSession: (...args: unknown[]) => mockFetchOperatorSession(...args),
  reportOperatorAction: (...args: unknown[]) => mockReportOperatorAction(...args),
}));

vi.mock('../../modules/console/trading.service.ts', () => ({
  submitTerminalOrder: (...args: unknown[]) => mockSubmitTerminalOrder(...args),
}));

vi.mock('./core.ts', async () => {
  const actual = await vi.importActual<typeof import('./core.ts')>('./core.ts');
  return {
    ...actual,
    createInitialState: (...args: Parameters<typeof actual.createInitialState>) => {
      const state = actual.createInitialState(...args);
      state.approvalQueue = mockProviderState.initialApprovalQueue.map((order) => ({ ...order }));
      return state;
    },
  };
});

vi.mock('../../app/config/runtime.ts', () => ({
  runtimeConfig: {
    refreshMs: 5000,
    tradingMode: 'simulated',
    marketDataProvider: 'simulated',
    marketDataHttpUrl: '',
    brokerProvider: 'simulated',
    alpacaProxyBase: '/api/v1/alpaca',
  },
}));

vi.mock('../../app/providers/broker.ts', () => ({
  createBrokerProvider: () => ({
    id: 'simulated',
    label: 'Test Broker',
    supportsRemoteExecution: false,
    submitOrders: vi.fn(),
    syncState: (...args: unknown[]) => mockSyncState(...args),
    cancelOrder: vi.fn(),
  }),
}));

vi.mock('../../app/providers/marketData.ts', () => ({
  createMarketDataProvider: () => ({
    id: 'simulated',
    label: 'Test Market Data',
    getQuotePatch: (...args: unknown[]) => mockGetQuotePatch(...args),
  }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSession(overrides: Partial<OperatorSession> = {}): OperatorSession {
  return {
    ok: true,
    user: {
      id: 'user-1',
      name: 'Test User',
      email: 'test@example.com',
      role: 'operator',
      organization: 'test-org',
      tenantId: 'tenant-1',
      workspaceId: 'ws-1',
      permissions: ['strategy:write', 'execution:approve'],
      accessStatus: 'active',
    },
    tenant: null,
    workspace: null,
    preferences: {
      locale: 'en',
      timezone: 'UTC',
      theme: 'dark',
      defaultMode: 'autopilot',
      riskReviewRequired: false,
      notificationChannels: [],
    },
    brokerBinding: null,
    issuedAt: new Date().toISOString(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TradingSystemProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchOperatorSession.mockResolvedValue(null);
    mockReportOperatorAction.mockResolvedValue({ ok: true });
    mockApproveExecutionPlan.mockReset();
    mockFetchExecutionPlanDetail.mockReset();
    mockSubmitTerminalOrder.mockReset();
    mockProviderState.initialApprovalQueue = [];
    mockGetQuotePatch.mockResolvedValue({
      connected: true,
      fallback: false,
      message: 'market ready',
      quotes: [],
    });
    mockSyncState.mockResolvedValue({
      connected: true,
      message: 'broker ready',
      orders: [],
      account: null,
      positions: [],
    });
  });

  it('exports TradingSystemProvider as a function component', () => {
    expect(typeof TradingSystemProvider).toBe('function');
  });

  it('exports useTradingSystem as a function', () => {
    expect(typeof useTradingSystem).toBe('function');
  });

  it('useTradingSystem has correct arity (0 params)', () => {
    expect(useTradingSystem.length).toBe(0);
  });

  // -----------------------------------------------------------------------
  // Permission logic (tested via function signature, not DOM rendering)
  // -----------------------------------------------------------------------

  describe('provider cycle', () => {
    it('fetchOperatorSession mock is callable', async () => {
      const session = makeSession();
      mockFetchOperatorSession.mockResolvedValue(session);
      const result = await mockFetchOperatorSession();
      expect(result).toEqual(session);
    });

    it('advances the first cycle through the configured providers', async () => {
      function Probe() {
        const { state } = useTradingSystem();
        return (
          <div>
            <span data-testid="cycle">{state.cycle}</span>
            <span data-testid="engine">{state.engineStatus}</span>
            <span data-testid="clock">{state.marketClock}</span>
            <span data-testid="market-connected">
              {String(state.integrationStatus.marketData.connected)}
            </span>
            <span data-testid="broker-connected">
              {String(state.integrationStatus.broker.connected)}
            </span>
            <span data-testid="last-status">{state.controlPlane.lastStatus}</span>
            <span data-testid="last-sync">{state.controlPlane.lastSyncAt}</span>
          </div>
        );
      }

      render(
        <TradingSystemProvider>
          <Probe />
        </TradingSystemProvider>
      );

      await waitFor(() => expect(screen.getByTestId('cycle').textContent).toBe('1'));
      expect(screen.getByTestId('engine').textContent).not.toBe('BOOTING');
      expect(screen.getByTestId('clock').textContent).not.toBe('');
      expect(screen.getByTestId('market-connected').textContent).toBe('true');
      expect(screen.getByTestId('broker-connected').textContent).toBe('true');
      expect(screen.getByTestId('last-status').textContent).toBe('SUCCESS');
      expect(screen.getByTestId('last-sync').textContent).not.toBe('');
      expect(mockGetQuotePatch).toHaveBeenCalledTimes(1);
      expect(mockSyncState).toHaveBeenCalledTimes(1);
    });

    it('marks a completed but disconnected cycle as degraded', async () => {
      mockGetQuotePatch.mockResolvedValueOnce({
        connected: false,
        fallback: true,
        message: 'market unavailable',
        quotes: [],
      });

      function Probe() {
        const { state } = useTradingSystem();
        return (
          <div>
            <span data-testid="degraded-cycle">{state.cycle}</span>
            <span data-testid="degraded-engine">{state.engineStatus}</span>
            <span data-testid="degraded-status">{state.controlPlane.lastStatus}</span>
            <span data-testid="degraded-sync">{state.controlPlane.lastSyncAt}</span>
          </div>
        );
      }

      render(
        <TradingSystemProvider>
          <Probe />
        </TradingSystemProvider>
      );

      await waitFor(() => expect(screen.getByTestId('degraded-cycle').textContent).toBe('1'));
      expect(screen.getByTestId('degraded-engine').textContent).toBe('DEGRADED');
      expect(screen.getByTestId('degraded-status').textContent).toBe('DEGRADED');
      expect(screen.getByTestId('degraded-sync').textContent).toBe('');
    });

    it('invalidates current connectivity when a later cycle fails', () => {
      const state = createInitialState({
        marketData: { label: 'Test Market' } as never,
        broker: { label: 'Test Broker' } as never,
      });
      state.cycle = 1;
      state.controlPlane.lastStatus = 'SUCCESS';
      state.controlPlane.lastSyncAt = '2026-06-14T10:00:00.000Z';
      state.integrationStatus.marketData.connected = true;
      state.integrationStatus.broker.connected = true;

      const failed = markCycleFailed(state, new Error('refresh failed'));

      expect(failed.controlPlane.lastStatus).toBe('FAILED');
      expect(failed.controlPlane.lastSyncAt).toBe('2026-06-14T10:00:00.000Z');
      expect(failed.integrationStatus.marketData.connected).toBe(false);
      expect(failed.integrationStatus.broker.connected).toBe(false);
    });

    it('starts disconnected with live trading and holdings disabled', () => {
      mockGetQuotePatch.mockReturnValue(new Promise(() => undefined));

      function InitialProbe() {
        const { state } = useTradingSystem();
        return (
          <div>
            <span data-testid="initial-engine">{state.engineStatus}</span>
            <span data-testid="initial-live-trade">{String(state.toggles.liveTrade)}</span>
            <span data-testid="initial-market">
              {String(state.integrationStatus.marketData.connected)}
            </span>
            <span data-testid="initial-broker">
              {String(state.integrationStatus.broker.connected)}
            </span>
            <span data-testid="initial-live-holdings">
              {Object.keys(state.accounts.live.holdings).length}
            </span>
          </div>
        );
      }

      render(
        <TradingSystemProvider>
          <InitialProbe />
        </TradingSystemProvider>
      );

      expect(screen.getByTestId('initial-engine').textContent).toBe('BOOTING');
      expect(screen.getByTestId('initial-live-trade').textContent).toBe('false');
      expect(screen.getByTestId('initial-market').textContent).toBe('false');
      expect(screen.getByTestId('initial-broker').textContent).toBe('false');
      expect(screen.getByTestId('initial-live-holdings').textContent).toBe('0');
    });

    it('surfaces provider failures without claiming a connection', async () => {
      mockGetQuotePatch.mockRejectedValue(new Error('market unavailable'));

      function FailureProbe() {
        const { state } = useTradingSystem();
        return (
          <div>
            <span data-testid="failure-engine">{state.engineStatus}</span>
            <span data-testid="failure-market">
              {String(state.integrationStatus.marketData.connected)}
            </span>
            <span data-testid="failure-broker">
              {String(state.integrationStatus.broker.connected)}
            </span>
          </div>
        );
      }

      render(
        <TradingSystemProvider>
          <FailureProbe />
        </TradingSystemProvider>
      );

      await waitFor(() =>
        expect(screen.getByTestId('failure-engine').textContent).toBe('DEGRADED')
      );
      expect(screen.getByTestId('failure-market').textContent).toBe('false');
      expect(screen.getByTestId('failure-broker').textContent).toBe('false');
      expect(mockSyncState).not.toHaveBeenCalled();
    });
  });

  describe('session helpers', () => {
    it('makeSession returns valid session with default permissions', () => {
      const session = makeSession();
      expect(session.ok).toBe(true);
      expect(session.user.permissions).toContain('strategy:write');
      expect(session.user.permissions).toContain('execution:approve');
    });

    it('makeSession applies overrides', () => {
      const session = makeSession({
        user: {
          ...makeSession().user,
          permissions: ['strategy:write'],
        },
      });
      expect(session.user.permissions).toEqual(['strategy:write']);
    });
  });

  describe('live intent approval', () => {
    function ApprovalProbe() {
      const {
        state,
        hasPermission,
        approveLiveIntent,
        rejectLiveIntent,
        liveIntentApprovalError,
        resolvedLiveIntentRequestIds,
      } = useTradingSystem();
      const order = state.approvalQueue[0];
      return (
        <div>
          <span data-testid="approval-permission">
            {String(hasPermission('execution:approve'))}
          </span>
          <span data-testid="approval-count">{state.approvalQueue.length}</span>
          <span data-testid="pending-count">{state.pendingLiveIntents.length}</span>
          <span data-testid="resolved-ids">{resolvedLiveIntentRequestIds.join(',')}</span>
          <span role="alert">{liveIntentApprovalError}</span>
          <button type="button" onClick={() => approveLiveIntent(order?.clientOrderId || '')}>
            Approve intent
          </button>
          <button type="button" onClick={() => rejectLiveIntent(order?.clientOrderId || '')}>
            Reject intent
          </button>
        </div>
      );
    }

    function seedApprovalQueue() {
      mockProviderState.initialApprovalQueue = [
        {
          id: 'intent-1',
          clientOrderId: 'local-intent-1',
          requestId: 'intent-11111111-1111-4111-8111-111111111111',
          symbol: 'AAPL',
          side: 'BUY',
          qty: 10,
          price: 210,
          status: 'pending_submit',
          source: 'intent',
        },
      ];
    }

    it('creates and approves a server plan before removing a local intent', async () => {
      seedApprovalQueue();
      mockFetchOperatorSession.mockResolvedValue(makeSession());
      mockSubmitTerminalOrder.mockResolvedValue({
        ok: true,
        handoffId: 'handoff-1',
        planId: 'plan-1',
      });
      mockApproveExecutionPlan.mockResolvedValue({ ok: true });

      render(
        <TradingSystemProvider>
          <ApprovalProbe />
        </TradingSystemProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('approval-permission')).toHaveTextContent('true')
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));

      await waitFor(() => expect(screen.getByTestId('approval-count')).toHaveTextContent('0'));
      expect(screen.getByTestId('pending-count')).toHaveTextContent('0');
      expect(screen.getByTestId('resolved-ids')).toHaveTextContent(
        'intent-11111111-1111-4111-8111-111111111111'
      );
      expect(mockSubmitTerminalOrder).toHaveBeenCalledWith({
        symbol: 'AAPL',
        side: 'buy',
        orderType: 'limit',
        qty: 10,
        price: 210,
        source: 'live-intent',
        mode: 'live',
        requestId: 'intent-11111111-1111-4111-8111-111111111111',
      });
      expect(mockApproveExecutionPlan).toHaveBeenCalledWith('plan-1', {
        actor: 'control-plane',
        reason: 'local_intent_approved',
      });
    });

    it('keeps a failed local intent and retries the existing server plan', async () => {
      seedApprovalQueue();
      mockFetchOperatorSession.mockResolvedValue(makeSession());
      mockSubmitTerminalOrder.mockResolvedValue({
        ok: true,
        handoffId: 'handoff-1',
        planId: 'plan-1',
      });
      mockApproveExecutionPlan.mockRejectedValueOnce(new Error('Broker unavailable'));
      mockFetchExecutionPlanDetail.mockResolvedValue({
        plan: { id: 'plan-1', lifecycleStatus: 'awaiting_approval' },
      });

      render(
        <TradingSystemProvider>
          <ApprovalProbe />
        </TradingSystemProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('approval-permission')).toHaveTextContent('true')
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Broker unavailable');
      expect(screen.getByTestId('approval-count')).toHaveTextContent('1');
      expect(screen.getByTestId('pending-count')).toHaveTextContent('0');

      mockApproveExecutionPlan.mockResolvedValueOnce({ ok: true });
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));

      await waitFor(() => expect(screen.getByTestId('approval-count')).toHaveTextContent('0'));
      expect(mockSubmitTerminalOrder).toHaveBeenCalledTimes(1);
      expect(mockApproveExecutionPlan).toHaveBeenCalledTimes(2);
      expect(mockFetchExecutionPlanDetail).toHaveBeenCalledWith('plan-1');
    });

    it('does not pretend to reject an intent after its server plan exists', async () => {
      seedApprovalQueue();
      mockFetchOperatorSession.mockResolvedValue(makeSession());
      mockSubmitTerminalOrder.mockResolvedValue({
        ok: true,
        handoffId: 'handoff-1',
        planId: 'plan-1',
      });
      mockApproveExecutionPlan.mockRejectedValueOnce(new Error('Broker unavailable'));
      mockFetchExecutionPlanDetail.mockResolvedValue({
        plan: { id: 'plan-1', lifecycleStatus: 'awaiting_approval' },
      });

      render(
        <TradingSystemProvider>
          <ApprovalProbe />
        </TradingSystemProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('approval-permission')).toHaveTextContent('true')
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Broker unavailable');

      fireEvent.click(screen.getByRole('button', { name: 'Reject intent' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('server execution plan');
      expect(screen.getByTestId('approval-count')).toHaveTextContent('1');
    });

    it('clears a local intent when a lost approval response already submitted the plan', async () => {
      seedApprovalQueue();
      mockFetchOperatorSession.mockResolvedValue(makeSession());
      mockSubmitTerminalOrder.mockResolvedValue({ ok: true, planId: 'plan-1' });
      mockApproveExecutionPlan.mockRejectedValueOnce(new Error('Response lost'));
      mockFetchExecutionPlanDetail.mockResolvedValue({
        plan: { id: 'plan-1', lifecycleStatus: 'submitted' },
      });

      render(
        <TradingSystemProvider>
          <ApprovalProbe />
        </TradingSystemProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('approval-permission')).toHaveTextContent('true')
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));

      await waitFor(() => expect(screen.getByTestId('approval-count')).toHaveTextContent('0'));
      expect(screen.getByRole('alert')).toHaveTextContent('');
    });

    it('moves an uncertain failed plan out of the local drawer for execution review', async () => {
      seedApprovalQueue();
      mockFetchOperatorSession.mockResolvedValue(makeSession());
      mockSubmitTerminalOrder.mockResolvedValue({ ok: true, planId: 'plan-1' });
      mockApproveExecutionPlan.mockRejectedValueOnce(new Error('Submission uncertain'));
      mockFetchExecutionPlanDetail.mockResolvedValue({
        plan: { id: 'plan-1', lifecycleStatus: 'failed' },
      });

      render(
        <TradingSystemProvider>
          <ApprovalProbe />
        </TradingSystemProvider>
      );
      await waitFor(() =>
        expect(screen.getByTestId('approval-permission')).toHaveTextContent('true')
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve intent' }));

      await waitFor(() => expect(screen.getByTestId('approval-count')).toHaveTextContent('0'));
    });
  });
});
