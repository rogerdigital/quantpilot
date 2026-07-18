import { UniverseTable } from '../../../components/business/ConsoleTables.tsx';
import { ChartCanvas, SectionHeader } from '../../../components/layout/ConsoleChrome.tsx';
import { copy, useLocale } from '../../../modules/console/console.i18n.tsx';
import {
  connectionLabel,
  fmtDateTime,
  translateProviderLabel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';

export function MarketPage() {
  const { state } = useTradingSystem();
  const { locale } = useLocale();
  const cycleReady =
    state.cycle > 0 &&
    state.controlPlane.lastStatus === 'SUCCESS' &&
    Boolean(state.controlPlane.lastSyncAt) &&
    state.integrationStatus.marketData.connected &&
    state.integrationStatus.broker.connected;
  const waitingLabel = locale === 'zh' ? '等待首次同步' : 'Waiting for first sync';
  const unavailableLabel =
    state.cycle > 0
      ? locale === 'zh'
        ? '当前周期不可用'
        : 'Current cycle unavailable'
      : waitingLabel;
  const market = state.integrationStatus.marketData;
  const providerLabel = cycleReady
    ? translateProviderLabel(locale, market.label || market.provider)
    : unavailableLabel;

  return (
    <>
      <SectionHeader routeKey="market" />
      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{copy[locale].terms.marketPulse}</div>
              <div className="panel-copy">
                {cycleReady
                  ? locale === 'zh'
                    ? '显示最近成功周期中的价格与信号。'
                    : 'Prices and signals from the latest successful cycle.'
                  : unavailableLabel}
              </div>
            </div>
            <div className={`panel-badge ${cycleReady ? 'badge-info' : 'badge-muted'}`}>
              {cycleReady ? 'MARKET' : 'UNKNOWN'}
            </div>
          </div>
          {cycleReady ? (
            <ChartCanvas kind="signal" />
          ) : (
            <div className="status-copy">{unavailableLabel}</div>
          )}
        </article>
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                {locale === 'zh' ? '行情接入状态' : 'Market Provider Status'}
              </div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '状态来自最近一次完整本地运行周期。'
                  : 'State from the latest complete local runtime cycle.'}
              </div>
            </div>
            <div
              className={`panel-badge ${cycleReady && market.connected ? 'badge-info' : 'badge-muted'}`}
            >
              {cycleReady ? (market.connected ? 'ONLINE' : 'OFFLINE') : 'UNKNOWN'}
            </div>
          </div>
          <div className="status-stack">
            <div className="status-row">
              <span>Provider</span>
              <strong>{providerLabel}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '连接状态' : 'Connectivity'}</span>
              <strong>
                {cycleReady ? connectionLabel(locale, market.connected, false) : unavailableLabel}
              </strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '最近同步' : 'Last Sync'}</span>
              <strong>
                {cycleReady ? fmtDateTime(state.controlPlane.lastSyncAt, locale) : '--'}
              </strong>
            </div>
            <div className="status-copy">
              {cycleReady ? translateRuntimeText(locale, market.message) : unavailableLabel}
            </div>
          </div>
        </article>
      </section>

      <section className="panel-grid">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{copy[locale].terms.universeMonitor}</div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '价格、评分和当前决策方向。'
                  : 'Prices, scores, and current decision posture.'}
              </div>
            </div>
            <div className="panel-badge badge-muted">
              {cycleReady ? state.stockStates.length : 0}
            </div>
          </div>
          {cycleReady ? <UniverseTable /> : <div className="status-copy">{unavailableLabel}</div>}
        </article>
      </section>
    </>
  );
}
