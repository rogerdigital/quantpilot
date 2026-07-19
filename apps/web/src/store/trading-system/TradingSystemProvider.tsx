import type {
  OperatorSession,
  TradingState,
  TradingSystemContextValue,
} from '@shared-types/trading.ts';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  approveExecutionPlan,
  fetchExecutionPlanDetail,
  fetchOperatorSession,
  reportOperatorAction,
} from '../../app/api/controlPlane.ts';
import { runtimeConfig } from '../../app/config/runtime.ts';
import { createBrokerProvider } from '../../app/providers/broker.ts';
import { createMarketDataProvider } from '../../app/providers/marketData.ts';
import { submitTerminalOrder } from '../../modules/console/trading.service.ts';
import {
  APP_CONFIG,
  advanceState,
  applyBrokerSnapshot,
  cloneState,
  computeAccount,
  createInitialState,
  logEvent,
  markCycleFailed,
} from './core.ts';

const TradingSystemContext = createContext<TradingSystemContextValue | null>(null);

export function TradingSystemProvider({ children }: { children: React.ReactNode }) {
  const providersRef = useRef({
    marketData: createMarketDataProvider(runtimeConfig),
    broker: createBrokerProvider(runtimeConfig),
  });
  const [state, setState] = useState(() => createInitialState(providersRef.current));
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [actionGuardNotice, setActionGuardNotice] = useState<{
    permission: string;
    action: string;
  } | null>(null);
  const [liveIntentApprovalError, setLiveIntentApprovalError] = useState('');
  const [liveIntentApprovalBusyId, setLiveIntentApprovalBusyId] = useState('');
  const [resolvedLiveIntentRequestIds, setResolvedLiveIntentRequestIds] = useState<string[]>([]);
  const stateRef = useRef(state);
  const busyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const liveIntentPlanIdsRef = useRef(new Map<string, string>());
  const liveIntentRequestIdsRef = useRef(new Map<string, string>());
  const liveIntentApprovalBusyRef = useRef(new Set<string>());

  const refreshSession = async () => {
    try {
      const next = await fetchOperatorSession();
      setSession(next);
      return next;
    } catch {
      setSession(null);
      return null;
    }
  };

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    refreshSession().catch(() => null);
  }, []);

  // Core state cycle runner (polling path)
  const runCycle = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const nextState = await advanceState(stateRef.current, providersRef.current);
      stateRef.current = nextState;
      setState(nextState);
    } catch (error) {
      setState((current) => {
        const failed = markCycleFailed(current, error);
        stateRef.current = failed;
        return failed;
      });
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const pollCycle = async () => {
      if (cancelled) return;
      await runCycle();
    };

    // Initial fetch
    pollCycle();

    // Poll at APP_CONFIG.refreshMs.
    const scheduleNext = () => {
      if (cancelled) return;
      timerRef.current = window.setTimeout(async () => {
        await pollCycle();
        scheduleNext();
      }, APP_CONFIG.refreshMs);
    };
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [runCycle]);

  const hasPermission = (permission: string) =>
    Boolean(session?.user.permissions.includes(permission));
  const emitPermissionNotice = (permission: string, action: string) => {
    setActionGuardNotice({ permission, action });
  };
  const togglePermissionMap: Record<keyof TradingState['toggles'], string> = {
    autoTrade: 'strategy:write',
    liveTrade: 'execution:approve',
    riskGuard: 'risk:review',
    manualApproval: 'execution:approve',
  };

  const setMode = (mode: TradingState['mode']) => {
    if (!hasPermission('strategy:write')) {
      emitPermissionNotice('strategy:write', 'set-mode');
      return;
    }
    setActionGuardNotice(null);
    setState((current) => {
      const next = {
        ...current,
        mode,
        engineStatus: mode === 'manual' ? 'MANUAL READY' : 'LIVE EXECUTION',
      };
      stateRef.current = next;
      return next;
    });
  };

  const updateToggle = (key: keyof TradingState['toggles'], value: boolean) => {
    if (!hasPermission(togglePermissionMap[key])) {
      emitPermissionNotice(togglePermissionMap[key], `toggle:${key}`);
      return;
    }
    setActionGuardNotice(null);
    setState((current) => {
      const next = {
        ...current,
        toggles: { ...current.toggles, [key]: value },
      };
      stateRef.current = next;
      return next;
    });
  };

  const cancelLiveOrder = async (orderId: string) => {
    if (!hasPermission('execution:approve')) {
      emitPermissionNotice('execution:approve', 'cancel-live-order');
      return;
    }
    if (!providersRef.current.broker.supportsRemoteExecution || !orderId || busyRef.current) return;
    setActionGuardNotice(null);
    busyRef.current = true;
    try {
      const cancelSnapshot = await providersRef.current.broker.cancelOrder(orderId);
      const synced = await providersRef.current.broker.syncState({ state: stateRef.current });
      const nextState = cloneState(stateRef.current);
      nextState.integrationStatus.broker = {
        provider: providersRef.current.broker.id,
        label: providersRef.current.broker.label,
        connected: synced.connected,
        message: `${cancelSnapshot.message} ${synced.message}`.trim(),
      };
      logEvent(nextState, 'info', `Cancel request ${orderId}`, cancelSnapshot.message);
      reportOperatorAction({
        type: 'cancel-order',
        title: `Cancel request ${orderId}`,
        detail: cancelSnapshot.message,
      }).catch(() => null);
      applyBrokerSnapshot(nextState, synced);
      computeAccount(nextState.accounts.paper, nextState.stockStates);
      computeAccount(nextState.accounts.live, nextState.stockStates);
      stateRef.current = nextState;
      setState(nextState);
    } finally {
      busyRef.current = false;
    }
  };

  const finalizeLiveIntent = ({
    clientOrderId,
    order,
    planId,
    requestId,
    requiresReview = false,
  }: {
    clientOrderId: string;
    order: TradingState['approvalQueue'][number];
    planId: string;
    requestId: string;
    requiresReview?: boolean;
  }) => {
    liveIntentRequestIdsRef.current.delete(clientOrderId);
    setResolvedLiveIntentRequestIds((current) =>
      current.includes(requestId) ? current : [...current, requestId]
    );
    setState((current) => {
      const next = cloneState(current);
      next.approvalQueue = next.approvalQueue.filter(
        (item) => item.clientOrderId !== clientOrderId
      );
      next.pendingLiveIntents = next.pendingLiveIntents.filter(
        (item) => item.clientOrderId !== clientOrderId
      );
      next.controlPlane.lastSyncAt = new Date().toISOString();
      const title = requiresReview
        ? `Execution requires reconciliation ${order.symbol}`
        : `Execution submitted ${order.symbol}`;
      const detail = requiresReview
        ? `${order.side} ${order.qty} shares moved to server plan ${planId} for reconciliation.`
        : `${order.side} ${order.qty} shares approved through server plan ${planId}.`;
      logEvent(next, requiresReview ? 'warn' : 'info', title, detail);
      reportOperatorAction({
        type: requiresReview ? 'execution-reconciliation-required' : 'approve-intent',
        title,
        detail,
        symbol: order.symbol,
        ...(requiresReview ? { level: 'warn' } : {}),
      }).catch(() => null);
      stateRef.current = next;
      return next;
    });
  };

  const approveLiveIntent = async (clientOrderId: string) => {
    if (!hasPermission('execution:approve')) {
      emitPermissionNotice('execution:approve', 'approve-live-intent');
      return;
    }
    if (!clientOrderId || liveIntentApprovalBusyRef.current.has(clientOrderId)) return;
    const order = stateRef.current.approvalQueue.find(
      (item) => item.clientOrderId === clientOrderId
    );
    if (!order) return;
    const requestId =
      order.requestId ||
      liveIntentRequestIdsRef.current.get(clientOrderId) ||
      `intent-${globalThis.crypto.randomUUID()}`;
    liveIntentRequestIdsRef.current.set(clientOrderId, requestId);
    setActionGuardNotice(null);
    setLiveIntentApprovalError('');
    setLiveIntentApprovalBusyId(clientOrderId);
    liveIntentApprovalBusyRef.current.add(clientOrderId);
    try {
      let planId = liveIntentPlanIdsRef.current.get(clientOrderId);
      if (!planId) {
        const orderType =
          order.orderType ||
          (Number.isFinite(order.price) && Number(order.price) > 0 ? 'limit' : 'market');
        const result = await submitTerminalOrder({
          symbol: order.symbol,
          side: order.side.toUpperCase() === 'SELL' ? 'sell' : 'buy',
          orderType,
          qty: order.qty,
          ...(orderType !== 'market' && order.price ? { price: order.price } : {}),
          source: 'live-intent',
          mode: 'live',
          requestId,
        });
        if (!result.ok) {
          throw new Error(result.message || 'Execution plan creation failed.');
        }
        if (!result.planId) {
          throw new Error('Execution plan creation did not return a planId.');
        }
        planId = result.planId;
        liveIntentPlanIdsRef.current.set(clientOrderId, planId);
      }
      await approveExecutionPlan(planId, {
        actor: stateRef.current.controlPlane.operator || 'control-plane',
        reason: 'local_intent_approved',
      });
      liveIntentPlanIdsRef.current.delete(clientOrderId);
      finalizeLiveIntent({ clientOrderId, order, planId, requestId });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      const planId = liveIntentPlanIdsRef.current.get(clientOrderId);
      if (planId) {
        try {
          const detail = await fetchExecutionPlanDetail(planId);
          if (!detail.plan) throw new Error('Execution plan state is unavailable.');
          const lifecycleStatus = detail.plan.lifecycleStatus;
          if (
            ['submitted', 'acknowledged', 'partial_fill', 'filled', 'cancelled'].includes(
              lifecycleStatus
            )
          ) {
            liveIntentPlanIdsRef.current.delete(clientOrderId);
            finalizeLiveIntent({ clientOrderId, order, planId, requestId });
            setLiveIntentApprovalError('');
            return;
          }
          if (['failed', 'blocked', 'mismatch'].includes(lifecycleStatus)) {
            liveIntentPlanIdsRef.current.delete(clientOrderId);
            finalizeLiveIntent({
              clientOrderId,
              order,
              planId,
              requestId,
              requiresReview: true,
            });
            setLiveIntentApprovalError('');
            return;
          }
        } catch {
          // Preserve the local intent when the server state cannot be confirmed.
        }
      }
      setLiveIntentApprovalError(message);
    } finally {
      liveIntentApprovalBusyRef.current.delete(clientOrderId);
      setLiveIntentApprovalBusyId('');
    }
  };

  const rejectLiveIntent = async (clientOrderId: string) => {
    if (!hasPermission('execution:approve')) {
      emitPermissionNotice('execution:approve', 'reject-live-intent');
      return;
    }
    if (!clientOrderId || liveIntentApprovalBusyRef.current.has(clientOrderId)) return;
    setActionGuardNotice(null);
    setLiveIntentApprovalError('');
    setLiveIntentApprovalBusyId(clientOrderId);
    liveIntentApprovalBusyRef.current.add(clientOrderId);
    try {
      const planId = liveIntentPlanIdsRef.current.get(clientOrderId);
      if (planId) {
        throw new Error(
          'This intent already has a server execution plan. Retry approval or review its execution state.'
        );
      }
      setState((current) => {
        const next = cloneState(current);
        const order = next.approvalQueue.find((item) => item.clientOrderId === clientOrderId);
        if (!order) return current;
        next.approvalQueue = next.approvalQueue.filter(
          (item) => item.clientOrderId !== clientOrderId
        );
        logEvent(
          next,
          'info',
          `Approval rejected ${order.symbol}`,
          `${order.side} ${order.qty} shares were rejected before broker submission.`
        );
        reportOperatorAction({
          type: 'reject-intent',
          title: `Approval rejected ${order.symbol}`,
          detail: `${order.side} ${order.qty} shares were rejected before broker submission.`,
          symbol: order.symbol,
          level: 'warn',
        }).catch(() => null);
        stateRef.current = next;
        liveIntentRequestIdsRef.current.delete(clientOrderId);
        return next;
      });
    } catch (error) {
      setLiveIntentApprovalError(error instanceof Error ? error.message : 'unknown error');
    } finally {
      liveIntentApprovalBusyRef.current.delete(clientOrderId);
      setLiveIntentApprovalBusyId('');
    }
  };

  return (
    <TradingSystemContext.Provider
      value={{
        state,
        session,
        hasPermission,
        refreshSession,
        refreshData: runCycle,
        actionGuardNotice,
        liveIntentApprovalError,
        liveIntentApprovalBusyId,
        resolvedLiveIntentRequestIds,
        clearActionGuardNotice: () => setActionGuardNotice(null),
        setMode,
        updateToggle,
        cancelLiveOrder,
        approveLiveIntent,
        rejectLiveIntent,
      }}
    >
      {children}
    </TradingSystemContext.Provider>
  );
}

export function useTradingSystem() {
  const context = useContext(TradingSystemContext);
  if (!context) throw new Error('useTradingSystem must be used inside TradingSystemProvider');
  return context;
}
