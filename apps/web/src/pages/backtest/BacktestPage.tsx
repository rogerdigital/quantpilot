import type { BacktestRunItem, BacktestWindowLabel } from '@shared-types/trading.ts';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AsyncState } from '../../components/common/index.ts';
import { SectionHeader, TopMeta } from '../../components/layout/ConsoleChrome.tsx';
import { useLocale } from '../../modules/console/console.i18n.tsx';
import { formatAsyncError, translateResearchStatus } from '../../modules/console/console.utils.ts';
import { useSyncedQuerySelection } from '../../modules/console/useSyncedQuerySelection.ts';
import {
  formatPermissionDisabled,
  formatPermissionError,
} from '../../modules/permissions/permissionCopy.ts';
import { queueBacktestRun } from '../../modules/research/research.service.ts';
import { useResearchPollingPolicy } from '../../modules/research/useResearchPollingPolicy.ts';
import { useResearchWorkspaceData } from '../../modules/research/useResearchWorkspaceData.ts';
import { useTradingSystem } from '../../store/trading-system/TradingSystemProvider.tsx';
import {
  InspectionEmpty,
  InspectionListPanel,
  InspectionMetricsRow,
  InspectionPanel,
  InspectionSelectableRow,
  InspectionStatus,
} from '../console/components/InspectionPanels.tsx';

const WINDOW_PRESETS: BacktestWindowLabel[] = ['30D', '90D', '1Y'];

export function orderRunsForStrategy(runs: BacktestRunItem[], strategyId: string) {
  return [
    ...runs.filter((run) => run.strategyId === strategyId),
    ...runs.filter((run) => run.strategyId !== strategyId),
  ];
}

function formatDateTime(value: string | undefined, locale: 'zh' | 'en') {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US');
}

function BacktestPage() {
  const { locale } = useLocale();
  const { hasPermission } = useTradingSystem();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [windowLabel, setWindowLabel] = useState<BacktestWindowLabel>('30D');
  const [selectedStrategyId, setSelectedStrategyId] = useState(
    () => searchParams.get('strategy') ?? ''
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const { data, loading, error, retry } = useResearchWorkspaceData({ refreshKey });
  const strategies = data?.strategies ?? [];
  const runs = data?.runs ?? [];
  const results = data?.results ?? [];
  const effectiveStrategyId = strategies.some((strategy) => strategy.id === selectedStrategyId)
    ? selectedStrategyId
    : (strategies[0]?.id ?? '');
  const orderedRuns = orderRunsForStrategy(runs, effectiveStrategyId);
  const requestedRunId = searchParams.get('run') ?? '';
  const { selectedId: selectedRunId, setSelectedId: setSelectedRunId } = useSyncedQuerySelection({
    itemIds: orderedRuns.map((run) => run.id),
    queryKey: 'run',
    requestedId: requestedRunId,
    searchParams,
    setSearchParams,
  });
  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? orderedRuns[0] ?? null;
  const selectedResult =
    results.find((result) => result.runId === selectedRun?.id) ??
    results.find((result) => result.strategyId === selectedRun?.strategyId) ??
    null;
  const canQueue = hasPermission('strategy:write');
  const hasActiveRuns = runs.some((run) => run.status === 'queued' || run.status === 'running');
  const { requestRefresh } = useResearchPollingPolicy({
    enabled: true,
    active: hasActiveRuns,
    onRefresh: () => setRefreshKey((current) => current + 1),
  });

  async function handleQueue() {
    if (!effectiveStrategyId || !canQueue || submitting) return;
    setSubmitting(true);
    setMessage('');
    try {
      const response = await queueBacktestRun({ strategyId: effectiveStrategyId, windowLabel });
      setMessage(
        locale === 'zh' ? '回测已完成并写入结果。' : 'Backtest completed and result saved.'
      );
      setRefreshKey((current) => current + 1);
      if (response.run?.id) setSelectedRunId(response.run.id);
    } catch (requestError) {
      setMessage(
        formatPermissionError(
          locale,
          requestError,
          '回测发起失败。',
          'Failed to run the backtest.',
          '回测发起',
          'Backtest run'
        )
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || error) {
    return (
      <>
        <SectionHeader routeKey="backtest" />
        <AsyncState
          kind={loading ? 'loading' : 'error'}
          message={
            loading
              ? locale === 'zh'
                ? '正在加载回测研究数据。'
                : 'Loading backtest research data.'
              : formatAsyncError(
                  locale,
                  error,
                  '回测研究数据暂不可用。',
                  'Backtest research data is unavailable.'
                )
          }
          locale={locale}
          onRetry={error ? retry : undefined}
        />
      </>
    );
  }

  if (!strategies.length && !runs.length && !results.length) {
    return (
      <>
        <SectionHeader routeKey="backtest" />
        <AsyncState
          kind="empty"
          message={locale === 'zh' ? '暂无策略或回测记录。' : 'No strategies or backtest runs yet.'}
          locale={locale}
        />
      </>
    );
  }

  return (
    <>
      <SectionHeader routeKey="backtest" />
      <TopMeta
        items={[
          { label: locale === 'zh' ? '策略' : 'Strategies', value: String(strategies.length) },
          { label: locale === 'zh' ? '运行记录' : 'Runs', value: String(runs.length) },
          {
            label: locale === 'zh' ? '结果' : 'Results',
            value: String(results.length),
            accent: true,
          },
        ]}
      />

      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                {locale === 'zh' ? '回测参数' : 'Backtest Parameters'}
              </div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '选择策略和由服务端控制的固定时间窗口。'
                  : 'Choose a strategy and a server-owned fixed time window.'}
              </div>
            </div>
            <div className="panel-badge badge-info">CORE</div>
          </div>
          <div className="settings-form-grid">
            <label className="settings-field">
              <span>{locale === 'zh' ? '策略' : 'Strategy'}</span>
              <select
                disabled={!canQueue || submitting || !strategies.length}
                value={effectiveStrategyId}
                onChange={(event) => setSelectedStrategyId(event.target.value)}
              >
                {strategies.map((strategy) => (
                  <option key={strategy.id} value={strategy.id}>
                    {strategy.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="settings-field">
              <span>{locale === 'zh' ? '时间窗口' : 'Window'}</span>
              <select
                disabled={!canQueue || submitting}
                value={windowLabel}
                onChange={(event) => setWindowLabel(event.target.value as BacktestWindowLabel)}
              >
                {WINDOW_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="settings-actions">
            <button
              type="button"
              className="settings-button"
              disabled={!canQueue || submitting || !effectiveStrategyId}
              onClick={handleQueue}
            >
              {submitting
                ? locale === 'zh'
                  ? '运行中…'
                  : 'Running…'
                : locale === 'zh'
                  ? '运行回测'
                  : 'Run Backtest'}
            </button>
            <button type="button" className="inline-action" onClick={requestRefresh}>
              {locale === 'zh' ? '刷新' : 'Refresh'}
            </button>
            {!canQueue ? (
              <InspectionStatus>
                {formatPermissionDisabled(locale, 'strategy:write', '运行回测', 'run backtests')}
              </InspectionStatus>
            ) : null}
            {message ? <InspectionStatus>{message}</InspectionStatus> : null}
          </div>
        </article>
      </section>

      <section className="panel-grid panel-grid-wide">
        <InspectionListPanel
          title={locale === 'zh' ? '运行队列' : 'Run Queue'}
          copy={
            locale === 'zh'
              ? '查看每次核心引擎回测的状态和关键指标。'
              : 'Inspect status and key metrics for every core engine backtest.'
          }
          badge={String(runs.length)}
          terminal
        >
          {!runs.length ? (
            <AsyncState
              kind="empty"
              message={locale === 'zh' ? '当前没有回测记录。' : 'No backtest runs yet.'}
              locale={locale}
              compact
            />
          ) : (
            runs.map((run) => (
              <InspectionSelectableRow
                key={run.id}
                leadTitle={run.strategyName}
                leadCopy={`${run.windowLabel} · ${formatDateTime(run.completedAt ?? run.startedAt, locale)}`}
                metrics={[
                  {
                    label: locale === 'zh' ? '状态' : 'Status',
                    value: translateResearchStatus(locale, run.status),
                  },
                  {
                    label: locale === 'zh' ? '年化收益' : 'Annual Return',
                    value: `${run.annualizedReturnPct.toFixed(1)}%`,
                  },
                  { label: 'Sharpe', value: run.sharpe.toFixed(2) },
                ]}
                actions={
                  <button
                    type="button"
                    className="inline-action"
                    disabled={run.id === selectedRun?.id}
                    onClick={() => setSelectedRunId(run.id)}
                  >
                    {run.id === selectedRun?.id
                      ? locale === 'zh'
                        ? '已选择'
                        : 'Selected'
                      : locale === 'zh'
                        ? '查看'
                        : 'View'}
                  </button>
                }
              />
            ))
          )}
        </InspectionListPanel>

        <InspectionPanel
          title={locale === 'zh' ? '已选结果' : 'Selected Result'}
          copy={
            locale === 'zh'
              ? '结果完全来自交易引擎，不接受客户端伪造指标。'
              : 'Metrics come from the trading engine and cannot be supplied by the client.'
          }
          badge={translateResearchStatus(locale, selectedResult?.status ?? selectedRun?.status)}
        >
          {!selectedRun ? (
            <InspectionEmpty>
              {locale === 'zh' ? '请先选择回测记录。' : 'Select a run first.'}
            </InspectionEmpty>
          ) : (
            <div className="focus-list">
              <InspectionMetricsRow
                leadTitle={selectedRun.strategyName}
                leadCopy={selectedResult?.summary ?? selectedRun.summary}
                metrics={[
                  {
                    label: locale === 'zh' ? '年化收益' : 'Annual Return',
                    value: `${selectedRun.annualizedReturnPct.toFixed(2)}%`,
                  },
                  {
                    label: locale === 'zh' ? '最大回撤' : 'Max Drawdown',
                    value: `${selectedRun.maxDrawdownPct.toFixed(2)}%`,
                  },
                  { label: 'Sharpe', value: selectedRun.sharpe.toFixed(2) },
                  {
                    label: locale === 'zh' ? '胜率' : 'Win Rate',
                    value: `${selectedRun.winRatePct.toFixed(2)}%`,
                  },
                  {
                    label: locale === 'zh' ? '换手率' : 'Turnover',
                    value: `${selectedRun.turnoverPct.toFixed(2)}%`,
                  },
                  {
                    label: locale === 'zh' ? '基准收益' : 'Benchmark',
                    value:
                      selectedResult?.benchmarkReturnPct == null
                        ? '--'
                        : `${selectedResult.benchmarkReturnPct.toFixed(2)}%`,
                  },
                ]}
              />
            </div>
          )}
        </InspectionPanel>

        <InspectionPanel
          title={locale === 'zh' ? '返回策略' : 'Strategy Return'}
          copy={
            locale === 'zh'
              ? '返回本次回测对应的策略，继续调整研究参数。'
              : 'Return to the strategy behind this run to continue research adjustments.'
          }
          badge={selectedRun ? 'READY' : '--'}
        >
          {!selectedRun ? (
            <InspectionEmpty>
              {locale === 'zh' ? '请先选择回测记录。' : 'Select a run first.'}
            </InspectionEmpty>
          ) : (
            <div className="focus-list">
              <InspectionStatus>{selectedRun.strategyName}</InspectionStatus>
              <div className="settings-actions">
                <button
                  type="button"
                  className="inline-action inline-action-approve"
                  onClick={() =>
                    navigate(`/strategies?strategy=${encodeURIComponent(selectedRun.strategyId)}`)
                  }
                >
                  {locale === 'zh' ? '打开策略' : 'Open Strategy'}
                </button>
              </div>
            </div>
          )}
        </InspectionPanel>
      </section>
    </>
  );
}

export default BacktestPage;
