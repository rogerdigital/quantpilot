import type { BrokerProvider, MarketDataProvider, TradingState } from '@shared-types/trading.ts';
import { advanceLocalState as sharedAdvanceLocalState } from '../../../../../../packages/trading-engine/src/runtime.js';
import { applyBrokerSnapshot } from './execution.ts';
import { cloneState, logEvent } from './shared.ts';

export async function advanceState(
  previousState: TradingState,
  providers: { marketData: MarketDataProvider; broker: BrokerProvider }
): Promise<TradingState> {
  const marketSnapshot = await providers.marketData.getQuotePatch(previousState.stockStates);
  const nextState = sharedAdvanceLocalState(previousState, {
    marketSnapshot: {
      label: providers.marketData.label,
      connected: marketSnapshot.connected,
      message: marketSnapshot.message,
      quotes: marketSnapshot.quotes || [],
    },
    brokerSupportsRemoteExecution: providers.broker.supportsRemoteExecution,
  });
  const brokerSnapshot = await providers.broker.syncState({ state: nextState });
  nextState.integrationStatus.broker = {
    provider: providers.broker.id,
    label: providers.broker.label,
    connected: brokerSnapshot.connected,
    message: brokerSnapshot.message,
  };
  const runtimeReady = marketSnapshot.connected && brokerSnapshot.connected;
  nextState.controlPlane = {
    ...nextState.controlPlane,
    lastCycleId: `local-${nextState.cycle}`,
    lastStatus: runtimeReady ? 'SUCCESS' : 'DEGRADED',
    lastSyncAt: runtimeReady ? new Date().toISOString() : nextState.controlPlane.lastSyncAt,
    routeHint: brokerSnapshot.message || marketSnapshot.message,
  };
  if (!runtimeReady) nextState.engineStatus = 'DEGRADED';
  applyBrokerSnapshot(nextState, brokerSnapshot);
  if (previousState.cycle === 0 && marketSnapshot.connected && brokerSnapshot.connected) {
    logEvent(
      nextState,
      'info',
      'System Ready',
      'The first market and broker synchronization completed successfully.'
    );
  }
  return nextState;
}

export function markCycleFailed(previousState: TradingState, error: unknown): TradingState {
  const nextState = cloneState(previousState);
  const message = error instanceof Error ? error.message : 'unknown cycle failure';
  nextState.engineStatus = 'DEGRADED';
  nextState.integrationStatus.marketData.connected = false;
  nextState.integrationStatus.broker.connected = false;
  nextState.controlPlane.lastStatus = 'FAILED';
  nextState.controlPlane.routeHint = message;
  logEvent(nextState, 'error', 'State Cycle Failed', message);
  return nextState;
}
