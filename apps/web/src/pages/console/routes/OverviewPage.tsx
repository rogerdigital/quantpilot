import { AsyncState } from '../../../components/common/index.ts';
import { SectionHeader } from '../../../components/layout/ConsoleChrome.tsx';
import { useSummary } from '../../../modules/console/console.hooks.ts';
import { useLocale } from '../../../modules/console/console.i18n.tsx';
import {
  connectionLabel,
  controlPlaneStateMessage,
  controlPlaneViewState,
  fmtCurrency,
  fmtDateTime,
  fmtPct,
  translateEngineStatus,
  translateMode,
  translateRiskLevel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';
import {
  overviewResultsBanner,
  overviewResultsHero,
  overviewResultsKpi,
  overviewResultsSecondary,
} from './OverviewPage.css.ts';

export function OverviewPage() {
  const { state, refreshData } = useTradingSystem();
  const { locale } = useLocale();
  const { paper, live, totalNav, totalPnlPct, positionCount } = useSummary();
  const viewState = controlPlaneViewState(state);

  if (viewState !== 'content') {
    return (
      <>
        <SectionHeader routeKey="overview" />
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
      <SectionHeader routeKey="overview" />
      <section
        className={overviewResultsBanner}
        aria-label="Portfolio Summary"
        data-overview-primary-summary="true"
      >
        <div className={overviewResultsHero}>
          <span className="kpi-label">{locale === 'zh' ? '总资产' : 'Total NAV'}</span>
          <span className="kpi-value">{fmtCurrency(totalNav, locale)}</span>
          <span className="kpi-sub">
            {locale === 'zh' ? '最近组合估值' : 'Latest portfolio valuation'}
          </span>
        </div>
        <div className={overviewResultsSecondary}>
          <div className={overviewResultsKpi}>
            <span className="kpi-label">{locale === 'zh' ? '组合盈亏' : 'Portfolio P&L'}</span>
            <span className="kpi-value">{fmtPct(totalPnlPct)}</span>
          </div>
          <div className={overviewResultsKpi}>
            <span className="kpi-label">{locale === 'zh' ? '持仓' : 'Positions'}</span>
            <span className="kpi-value">{positionCount}</span>
            <span className="kpi-sub">
              {locale === 'zh' ? '模拟' : 'Paper'} {paper.exposure.toFixed(1)}% /{' '}
              {locale === 'zh' ? '实盘' : 'Live'} {live.exposure.toFixed(1)}%
            </span>
          </div>
          <div className={overviewResultsKpi}>
            <span className="kpi-label">{locale === 'zh' ? '待审批' : 'Pending Approvals'}</span>
            <span className="kpi-value">{state.approvalQueue.length}</span>
          </div>
        </div>
      </section>

      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                {locale === 'zh' ? '核心运行状态' : 'Core Runtime Status'}
              </div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '只有完整周期成功后才显示运行与连接状态。'
                  : 'Runtime and connectivity appear only after a complete successful cycle.'}
              </div>
            </div>
            <div className="panel-badge badge-info">
              {translateEngineStatus(locale, state.engineStatus)}
            </div>
          </div>
          <div className="status-stack">
            <div className="status-row">
              <span>{locale === 'zh' ? '周期' : 'Cycle'}</span>
              <strong>{state.cycle}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '最近同步' : 'Last Sync'}</span>
              <strong>{fmtDateTime(state.controlPlane.lastSyncAt, locale)}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '行情' : 'Market Data'}</span>
              <strong>
                {connectionLabel(locale, state.integrationStatus.marketData.connected)}
              </strong>
            </div>
            <div className="status-row">
              <span>Broker</span>
              <strong>{connectionLabel(locale, state.integrationStatus.broker.connected)}</strong>
            </div>
          </div>
        </article>
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '当前决策' : 'Current Decision'}</div>
              <div className="panel-copy">
                {translateRuntimeText(locale, state.decisionCopy || state.routeCopy)}
              </div>
            </div>
            <div className="panel-badge badge-muted">{translateMode(locale, state.mode)}</div>
          </div>
          <div className="status-stack">
            <div className="status-row">
              <span>{locale === 'zh' ? '结论' : 'Decision'}</span>
              <strong>{translateRuntimeText(locale, state.decisionSummary) || '--'}</strong>
            </div>
            <div className="status-row">
              <span>{locale === 'zh' ? '风险等级' : 'Risk Level'}</span>
              <strong>{translateRiskLevel(locale, state.riskLevel)}</strong>
            </div>
          </div>
        </article>
      </section>
    </>
  );
}
