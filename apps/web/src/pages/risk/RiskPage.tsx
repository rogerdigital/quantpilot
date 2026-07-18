import type { AppLocale, RiskParameters } from '@shared-types/trading.ts';
import { AsyncState } from '../../components/common/index.ts';
import { SectionHeader } from '../../components/layout/ConsoleChrome.tsx';
import { copy, useLocale } from '../../modules/console/console.i18n.tsx';
import {
  fmtDateTime,
  translateMonitoringStatus,
  translateRuntimeText,
} from '../../modules/console/console.utils.ts';
import { KillSwitchPanel } from '../../modules/risk/KillSwitchPanel.tsx';
import { useRiskWorkbench } from '../../modules/risk/useRiskWorkbench.ts';
import { useTradingSystem } from '../../store/trading-system/TradingSystemProvider.tsx';
import {
  riskCommandKpi,
  riskCommandPrimary,
  riskCommandPrimaryDanger,
  riskCommandPrimaryWarn,
  riskCommandSummary,
} from './RiskPage.css.ts';

export type RiskCommandSummaryProps = {
  locale: AppLocale;
  postureStatus: string;
  postureTitle: string;
  postureDetail: string;
  killSwitchActive: boolean;
  approvalRequired: number;
  blockedExecutions: number;
  openRiskEvents: number;
  brokerConnected: boolean;
};

export function RiskCommandSummary({
  locale,
  postureStatus,
  postureTitle,
  postureDetail,
  killSwitchActive,
  approvalRequired,
  blockedExecutions,
  openRiskEvents,
  brokerConnected,
}: RiskCommandSummaryProps) {
  const normalizedStatus = postureStatus.toLowerCase();
  const blocked = killSwitchActive || normalizedStatus === 'blocked';
  const allowed = normalizedStatus === 'healthy' && brokerConnected && !blocked;
  const attentionCount = approvalRequired + blockedExecutions + openRiskEvents;
  const primaryClass = `${riskCommandPrimary}${
    blocked ? ` ${riskCommandPrimaryDanger}` : !allowed ? ` ${riskCommandPrimaryWarn}` : ''
  }`;
  const stateLabel = blocked
    ? locale === 'zh'
      ? '暂停交易'
      : 'Trading Paused'
    : allowed
      ? locale === 'zh'
        ? '当前可交易'
        : 'Trading Allowed'
      : locale === 'zh'
        ? '状态待确认'
        : 'State Unconfirmed';
  const postureLabel =
    normalizedStatus === 'healthy'
      ? locale === 'zh'
        ? '正常'
        : 'Healthy'
      : normalizedStatus === 'warn'
        ? approvalRequired > 0
          ? copy[locale].states.approvalRequired
          : locale === 'zh'
            ? '需要关注'
            : 'Needs Attention'
        : normalizedStatus === 'blocked'
          ? copy[locale].states.blocked
          : copy[locale].states.unknown;

  return (
    <section className={riskCommandSummary} data-risk-command-summary="true">
      <article className={primaryClass}>
        <span>{locale === 'zh' ? '交易状态' : 'Trading State'}</span>
        <strong>{stateLabel}</strong>
        <p>{postureDetail || postureTitle}</p>
      </article>
      <article className={riskCommandKpi}>
        <span>{locale === 'zh' ? '待处理' : 'Attention'}</span>
        <strong>{attentionCount}</strong>
        <p>{locale === 'zh' ? '审批、阻断和风险事件' : 'Approvals, blocks, and risk events'}</p>
      </article>
      <article className={riskCommandKpi}>
        <span>{locale === 'zh' ? 'Broker 状态' : 'Broker State'}</span>
        <strong>
          {brokerConnected
            ? locale === 'zh'
              ? '已连接'
              : 'Connected'
            : locale === 'zh'
              ? '未知'
              : 'Unknown'}
        </strong>
        <p>{locale === 'zh' ? '来自服务端风险快照' : 'From the server risk snapshot'}</p>
      </article>
      <article className={riskCommandKpi}>
        <span>{locale === 'zh' ? '风险结论' : 'Risk Posture'}</span>
        <strong>{postureLabel}</strong>
        <p>{postureTitle}</p>
      </article>
    </section>
  );
}

const parameterLabels: Array<{
  key: keyof RiskParameters;
  zh: string;
  en: string;
  suffix: string;
}> = [
  { key: 'maxPositionWeightPct', zh: '最大持仓权重', en: 'Max Position Weight', suffix: '%' },
  { key: 'maxDailyLossPct', zh: '最大单日亏损', en: 'Max Daily Loss', suffix: '%' },
  { key: 'maxDrawdownPct', zh: '最大回撤', en: 'Max Drawdown', suffix: '%' },
  {
    key: 'requireApprovalAboveNotional',
    zh: '审批名义金额阈值',
    en: 'Approval Notional',
    suffix: '',
  },
];

function localizeRiskPosture(
  locale: AppLocale,
  status: 'healthy' | 'warn' | 'blocked' | 'unknown',
  summary: {
    approvalRequired: number;
    blockedExecutions: number;
    openRiskEvents: number;
  },
  killSwitchActive: boolean
) {
  if (status === 'healthy') {
    return {
      title: locale === 'zh' ? '风险状态正常' : 'Risk posture clear',
      detail:
        locale === 'zh'
          ? 'Broker 已连接，当前没有需要复核的风险阻断。'
          : 'The broker is connected and no risk blockers require review.',
    };
  }
  if (status === 'warn') {
    return {
      title: locale === 'zh' ? '需要复核' : 'Review required',
      detail:
        locale === 'zh'
          ? `${summary.approvalRequired} 项执行审批和 ${summary.openRiskEvents} 项风险事件需要处理。`
          : `${summary.approvalRequired} execution approvals and ${summary.openRiskEvents} risk events require review.`,
    };
  }
  if (status === 'blocked') {
    return {
      title: locale === 'zh' ? '交易已阻断' : 'Trading blocked',
      detail: killSwitchActive
        ? locale === 'zh'
          ? '执行熔断已激活。'
          : 'The execution kill switch is active.'
        : locale === 'zh'
          ? `${summary.blockedExecutions} 项执行计划已阻断。`
          : `${summary.blockedExecutions} execution plans are blocked.`,
    };
  }
  return {
    title: locale === 'zh' ? 'Broker 状态不可用' : 'Broker state unavailable',
    detail:
      locale === 'zh'
        ? '当前没有可信的近期 Broker 快照。'
        : 'No recent authoritative broker snapshot is available.',
  };
}

export default function RiskPage() {
  const { state } = useTradingSystem();
  const { locale } = useLocale();
  const {
    data: workbench,
    loading,
    error,
    retry,
  } = useRiskWorkbench(state.controlPlane.lastSyncAt);
  const localizedPosture = workbench
    ? localizeRiskPosture(
        locale,
        workbench.posture.status,
        workbench.summary,
        workbench.killSwitch.active
      )
    : null;

  return (
    <>
      <SectionHeader routeKey="risk" />
      {loading ? (
        <AsyncState
          kind="loading"
          message={locale === 'zh' ? '正在读取服务端风险状态。' : 'Loading server risk state.'}
          locale={locale}
        />
      ) : error ? (
        <AsyncState
          kind="error"
          message={
            locale === 'zh'
              ? '风险状态不可用，当前状态保持未知。'
              : 'Risk state is unavailable and remains unknown.'
          }
          locale={locale}
          onRetry={retry}
        />
      ) : workbench ? (
        <>
          <RiskCommandSummary
            locale={locale}
            postureStatus={workbench.posture.status}
            postureTitle={localizedPosture?.title ?? ''}
            postureDetail={localizedPosture?.detail ?? ''}
            killSwitchActive={workbench.killSwitch.active}
            approvalRequired={workbench.summary.approvalRequired}
            blockedExecutions={workbench.summary.blockedExecutions}
            openRiskEvents={workbench.summary.openRiskEvents}
            brokerConnected={workbench.summary.brokerConnected}
          />

          <section className="panel-grid panel-grid-wide">
            <article className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">
                    {locale === 'zh' ? '当前风险参数' : 'Current Risk Parameters'}
                  </div>
                  <div className="panel-copy">
                    {locale === 'zh'
                      ? '服务端当前生效值；编辑入口位于设置页。'
                      : 'Authoritative server values; edit them from Settings.'}
                  </div>
                </div>
                <div className="panel-badge badge-info">SERVER</div>
              </div>
              <div className="status-stack">
                {parameterLabels.map(({ key, zh, en, suffix }) => (
                  <div className="status-row" key={key}>
                    <span>{locale === 'zh' ? zh : en}</span>
                    <strong>
                      {workbench.parameters[key]}
                      {suffix}
                    </strong>
                  </div>
                ))}
              </div>
            </article>
            <article className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">
                    {locale === 'zh' ? '执行熔断' : 'Execution Kill Switch'}
                  </div>
                  <div className="panel-copy">
                    {locale === 'zh'
                      ? '直接显示服务端当前状态。'
                      : 'Current server-authoritative state.'}
                  </div>
                </div>
              </div>
              <KillSwitchPanel state={workbench.killSwitch} locale={locale} />
            </article>
          </section>

          <section className="panel-grid">
            <article className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{locale === 'zh' ? '风险事件' : 'Risk Events'}</div>
                  <div className="panel-copy">
                    {locale === 'zh'
                      ? '服务端记录的最近风险事件。'
                      : 'Recent risk events recorded by the server.'}
                  </div>
                </div>
                <div className="panel-badge badge-muted">{workbench.events.length}</div>
              </div>
              {workbench.events.length ? (
                <div className="status-stack">
                  {workbench.events.map((event) => (
                    <div className="status-row" key={event.id}>
                      <span>{translateRuntimeText(locale, event.summary)}</span>
                      <strong>
                        {translateMonitoringStatus(locale, event.status)} ·{' '}
                        {fmtDateTime(event.createdAt, locale)}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : (
                <AsyncState
                  kind="empty"
                  message={locale === 'zh' ? '当前没有风险事件。' : 'No risk events are recorded.'}
                  locale={locale}
                  compact
                />
              )}
            </article>
          </section>
        </>
      ) : (
        <AsyncState
          kind="unavailable"
          message={locale === 'zh' ? '风险状态没有可用数据。' : 'No risk state is available.'}
          locale={locale}
        />
      )}
    </>
  );
}
