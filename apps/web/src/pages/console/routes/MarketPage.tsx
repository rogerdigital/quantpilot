import { UniverseTable } from '../../../components/business/ConsoleTables.tsx';
import { AsyncState } from '../../../components/common/index.ts';
import { ChartCanvas, SectionHeader } from '../../../components/layout/ConsoleChrome.tsx';
import { copy, useLocale } from '../../../modules/console/console.i18n.tsx';
import {
  connectionLabel,
  controlPlaneStateMessage,
  controlPlaneViewState,
  fmtDateTime,
  translateProviderLabel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';

export function MarketPage() {
  const { state, refreshData } = useTradingSystem();
  const { locale } = useLocale();
  const viewState = controlPlaneViewState(state);
  const market = state.integrationStatus.marketData;
  const providerLabel = translateProviderLabel(locale, market.label || market.provider);

  if (viewState !== 'content') {
    return (
      <>
        <SectionHeader routeKey="market" />
        <AsyncState
          kind={viewState}
          message={controlPlaneStateMessage(locale, viewState)}
          locale={locale}
          onRetry={viewState === 'loading' ? undefined : refreshData}
        />
      </>
    );
  }

  return (
    <>
      <SectionHeader routeKey="market" />
      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{copy[locale].terms.marketPulse}</div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '显示最近成功周期中的价格与信号。'
                  : 'Prices and signals from the latest successful cycle.'}
              </div>
            </div>
            <div className="panel-badge badge-info">MARKET</div>
          </div>
          {state.stockStates.length ? (
            <ChartCanvas kind="signal" />
          ) : (
            <AsyncState
              kind="empty"
              message={
                locale === 'zh'
                  ? '当前股票池没有行情数据。'
                  : 'No market data in the current universe.'
              }
              locale={locale}
              compact
            />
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
            <div className={`panel-badge ${market.connected ? 'badge-info' : 'badge-muted'}`}>
              {market.connected ? copy[locale].states.connected : copy[locale].states.disconnected}
            </div>
          </div>
          <div className="status-stack">
            <div className="status-row">
              <span>Provider</span>
              <strong>{providerLabel}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '连接状态' : 'Connectivity'}</span>
              <strong>{connectionLabel(locale, market.connected)}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '最近同步' : 'Last Sync'}</span>
              <strong>{fmtDateTime(state.controlPlane.lastSyncAt, locale)}</strong>
            </div>
            <div className="status-copy">{translateRuntimeText(locale, market.message)}</div>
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
            <div className="panel-badge badge-muted">{state.stockStates.length}</div>
          </div>
          {state.stockStates.length ? (
            <UniverseTable />
          ) : (
            <AsyncState
              kind="empty"
              message={locale === 'zh' ? '当前股票池为空。' : 'The current universe is empty.'}
              locale={locale}
              compact
            />
          )}
        </article>
      </section>
    </>
  );
}
