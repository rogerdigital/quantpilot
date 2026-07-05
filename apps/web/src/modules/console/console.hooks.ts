import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTradingSystem } from '../../store/trading-system/TradingSystemProvider.tsx';
import { rowsForPositions } from './console.utils.ts';

export type SettingsSection = 'system-mode' | 'switches' | 'policy' | 'integrations';

export function useSettingsNavigation() {
  const navigate = useNavigate();
  return (section: SettingsSection) => navigate(`/settings#${section}`);
}

export function onShortcutKeyDown(event: ReactKeyboardEvent<HTMLElement>, action: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

export function useSummary() {
  const { state } = useTradingSystem();
  const paper = state.accounts.paper;
  const live = state.accounts.live;
  const totalNav = paper.nav + live.nav;
  // Aggregate the per-account pnlPct (which the engine computes against
  // initialCapital) weighted by each account's NAV. Previously this rebuilt the
  // percentage from equitySeries[0], which drifts once the 36-point series is
  // trimmed — the same bug fixed in the engine but missed here.
  const totalPnlPct =
    totalNav > 0 ? (paper.pnlPct * paper.nav + live.pnlPct * live.nav) / totalNav : 0;
  const positionCount =
    rowsForPositions(paper, state.stockStates).length +
    rowsForPositions(live, state.stockStates).length;
  return { paper, live, totalNav, totalPnlPct, positionCount };
}
