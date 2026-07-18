import type { StrategyCatalogItem } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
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
import { saveStrategyCatalogItem } from '../../modules/research/research.service.ts';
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

export type StrategyForm = {
  name: string;
  family: string;
  timeframe: string;
  universe: string;
  status: StrategyCatalogItem['status'];
  score: string;
  expectedReturnPct: string;
  maxDrawdownPct: string;
  sharpe: string;
  summary: string;
};

type NumericStrategyField = 'score' | 'expectedReturnPct' | 'maxDrawdownPct' | 'sharpe';

const strategyNumberRanges: Record<NumericStrategyField, { min: number; max: number }> = {
  score: { min: 0, max: 100 },
  expectedReturnPct: { min: -100, max: 1000 },
  maxDrawdownPct: { min: 0, max: 100 },
  sharpe: { min: -20, max: 20 },
};

function hasNumericError(form: StrategyForm, field: NumericStrategyField) {
  const value = form[field];
  if (!value.trim() || !Number.isFinite(Number(value))) return true;
  const parsed = Number(value);
  const range = strategyNumberRanges[field];
  return parsed < range.min || parsed > range.max;
}

const emptyForm: StrategyForm = {
  name: '',
  family: '',
  timeframe: '',
  universe: '',
  status: 'draft',
  score: '',
  expectedReturnPct: '',
  maxDrawdownPct: '',
  sharpe: '',
  summary: '',
};

function toForm(strategy: StrategyCatalogItem | null): StrategyForm {
  if (!strategy) return emptyForm;
  return {
    name: strategy.name,
    family: strategy.family,
    timeframe: strategy.timeframe,
    universe: strategy.universe,
    status: strategy.status,
    score: String(strategy.score),
    expectedReturnPct: String(strategy.expectedReturnPct),
    maxDrawdownPct: String(strategy.maxDrawdownPct),
    sharpe: String(strategy.sharpe),
    summary: strategy.summary,
  };
}

export function parseStrategyForm(form: StrategyForm) {
  const requiredText = [form.name, form.family, form.timeframe, form.universe, form.summary];
  if (requiredText.some((value) => !value.trim())) return null;
  const numericText = [form.score, form.expectedReturnPct, form.maxDrawdownPct, form.sharpe];
  if (numericText.some((value) => !value.trim())) return null;
  const score = Number(form.score);
  const expectedReturnPct = Number(form.expectedReturnPct);
  const maxDrawdownPct = Number(form.maxDrawdownPct);
  const sharpe = Number(form.sharpe);
  if (![score, expectedReturnPct, maxDrawdownPct, sharpe].every(Number.isFinite)) return null;
  if (
    hasNumericError(form, 'score') ||
    hasNumericError(form, 'expectedReturnPct') ||
    hasNumericError(form, 'maxDrawdownPct') ||
    hasNumericError(form, 'sharpe')
  ) {
    return null;
  }
  return {
    name: form.name.trim(),
    family: form.family.trim(),
    timeframe: form.timeframe.trim(),
    universe: form.universe.trim(),
    status: form.status,
    score,
    expectedReturnPct,
    maxDrawdownPct,
    sharpe,
    summary: form.summary.trim(),
  };
}

function StrategiesPage() {
  const { locale } = useLocale();
  const { hasPermission } = useTradingSystem();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [form, setForm] = useState<StrategyForm>(emptyForm);
  const { data, loading, error, retry } = useResearchWorkspaceData({ refreshKey });
  const strategies = data?.strategies ?? [];
  const { selectedId, setSelectedId } = useSyncedQuerySelection({
    itemIds: strategies.map((strategy) => strategy.id),
    queryKey: 'strategy',
    requestedId: searchParams.get('strategy') ?? '',
    searchParams,
    setSearchParams,
  });
  const selectedStrategy =
    strategies.find((strategy) => strategy.id === selectedId) ?? strategies[0] ?? null;
  const selectedRuns = data?.runs.filter((run) => run.strategyId === selectedStrategy?.id) ?? [];
  const canWrite = hasPermission('strategy:write');
  const parsedForm = parseStrategyForm(form);

  useEffect(() => {
    setForm(toForm(selectedStrategy));
    setMessage('');
  }, [selectedStrategy]);

  function updateForm<Key extends keyof StrategyForm>(key: Key, value: StrategyForm[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function handleSave() {
    if (!selectedStrategy || !canWrite || saving) return;
    const payload = parseStrategyForm(form);
    if (!payload) {
      setMessage(
        locale === 'zh'
          ? '请填写完整字段；评分和最大回撤需在 0–100 之间，所有数值必须有效。'
          : 'Complete every field. Score and drawdown must be 0–100 and all numbers must be valid.'
      );
      return;
    }
    setSaving(true);
    setMessage('');
    try {
      await saveStrategyCatalogItem({ id: selectedStrategy.id, ...payload });
      setMessage(locale === 'zh' ? '策略已保存。' : 'Strategy saved.');
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setMessage(
        formatPermissionError(
          locale,
          requestError,
          '策略保存失败。',
          'Failed to save the strategy.',
          '策略保存',
          'Strategy save'
        )
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading || error) {
    return (
      <>
        <SectionHeader routeKey="strategies" />
        <AsyncState
          kind={loading ? 'loading' : 'error'}
          message={
            loading
              ? locale === 'zh'
                ? '正在加载策略研究数据。'
                : 'Loading strategy research data.'
              : formatAsyncError(
                  locale,
                  error,
                  '策略研究数据暂不可用。',
                  'Strategy research data is unavailable.'
                )
          }
          locale={locale}
          onRetry={error ? retry : undefined}
        />
      </>
    );
  }

  if (!strategies.length) {
    return (
      <>
        <SectionHeader routeKey="strategies" />
        <AsyncState
          kind="empty"
          message={locale === 'zh' ? '暂无策略。' : 'No strategies available.'}
          locale={locale}
        />
      </>
    );
  }

  return (
    <>
      <SectionHeader routeKey="strategies" />
      <TopMeta
        items={[
          { label: locale === 'zh' ? '策略总数' : 'Strategies', value: String(strategies.length) },
          {
            label: locale === 'zh' ? '候选策略' : 'Candidates',
            value: String(strategies.filter((item) => item.status === 'candidate').length),
          },
          {
            label: locale === 'zh' ? '回测记录' : 'Backtest Runs',
            value: String(data?.runs.length ?? 0),
            accent: true,
          },
        ]}
      />

      <section className="panel-grid panel-grid-wide">
        <InspectionListPanel
          title={locale === 'zh' ? '策略目录' : 'Strategy Catalog'}
          copy={
            locale === 'zh'
              ? '选择策略以查看研究指标、编辑元数据或发起回测。'
              : 'Select a strategy to inspect metrics, edit metadata, or start a backtest.'
          }
          badge={String(strategies.length)}
          terminal
        >
          {strategies.map((strategy) => (
            <InspectionSelectableRow
              key={strategy.id}
              leadTitle={strategy.name}
              leadCopy={`${strategy.family} · ${strategy.timeframe} · ${strategy.universe}`}
              metrics={[
                {
                  label: locale === 'zh' ? '状态' : 'Status',
                  value: translateResearchStatus(locale, strategy.status),
                },
                { label: locale === 'zh' ? '评分' : 'Score', value: strategy.score.toFixed(0) },
                { label: 'Sharpe', value: strategy.sharpe.toFixed(2) },
              ]}
              actions={
                <button
                  type="button"
                  className="inline-action"
                  disabled={strategy.id === selectedStrategy?.id}
                  onClick={() => setSelectedId(strategy.id)}
                >
                  {strategy.id === selectedStrategy?.id
                    ? locale === 'zh'
                      ? '已选择'
                      : 'Selected'
                    : locale === 'zh'
                      ? '查看'
                      : 'View'}
                </button>
              }
            />
          ))}
        </InspectionListPanel>

        <InspectionPanel
          title={locale === 'zh' ? '已选策略' : 'Selected Strategy'}
          copy={
            locale === 'zh'
              ? '集中查看策略定位和当前研究指标。'
              : 'Review the strategy definition and current research metrics.'
          }
          badge={translateResearchStatus(locale, selectedStrategy?.status)}
        >
          {!selectedStrategy ? (
            <InspectionEmpty>
              {locale === 'zh' ? '请先选择策略。' : 'Select a strategy first.'}
            </InspectionEmpty>
          ) : (
            <div className="focus-list">
              <InspectionMetricsRow
                leadTitle={selectedStrategy.name}
                leadCopy={selectedStrategy.summary}
                metrics={[
                  {
                    label: locale === 'zh' ? '预期收益' : 'Expected Return',
                    value: `${selectedStrategy.expectedReturnPct.toFixed(1)}%`,
                  },
                  {
                    label: locale === 'zh' ? '最大回撤' : 'Max Drawdown',
                    value: `${selectedStrategy.maxDrawdownPct.toFixed(1)}%`,
                  },
                  { label: 'Sharpe', value: selectedStrategy.sharpe.toFixed(2) },
                  { label: locale === 'zh' ? '回测次数' : 'Runs', value: selectedRuns.length },
                ]}
              />
            </div>
          )}
        </InspectionPanel>
      </section>

      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '编辑策略' : 'Edit Strategy'}</div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '修改已选策略的核心研究元数据。'
                  : 'Update the selected strategy’s core research metadata.'}
              </div>
            </div>
            <div className="panel-badge badge-info">{canWrite ? 'WRITE' : 'READ ONLY'}</div>
          </div>
          {!selectedStrategy ? (
            <InspectionEmpty>
              {locale === 'zh' ? '请先选择策略。' : 'Select a strategy first.'}
            </InspectionEmpty>
          ) : (
            <>
              <div className="settings-form-grid">
                <label className="settings-field">
                  <span>{locale === 'zh' ? '名称' : 'Name'}</span>
                  <input
                    disabled={!canWrite || saving}
                    value={form.name}
                    onChange={(event) => updateForm('name', event.target.value)}
                  />
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '策略族' : 'Family'}</span>
                  <input
                    disabled={!canWrite || saving}
                    value={form.family}
                    onChange={(event) => updateForm('family', event.target.value)}
                  />
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '周期' : 'Timeframe'}</span>
                  <input
                    disabled={!canWrite || saving}
                    value={form.timeframe}
                    onChange={(event) => updateForm('timeframe', event.target.value)}
                  />
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '标的池' : 'Universe'}</span>
                  <input
                    disabled={!canWrite || saving}
                    value={form.universe}
                    onChange={(event) => updateForm('universe', event.target.value)}
                  />
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '状态' : 'Status'}</span>
                  <select
                    disabled={!canWrite || saving}
                    value={form.status}
                    onChange={(event) =>
                      updateForm('status', event.target.value as StrategyForm['status'])
                    }
                  >
                    {['draft', 'researching', 'candidate', 'paper', 'live', 'archived'].map(
                      (status) => (
                        <option key={status} value={status}>
                          {translateResearchStatus(locale, status)}
                        </option>
                      )
                    )}
                  </select>
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '评分' : 'Score'}</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    aria-invalid={hasNumericError(form, 'score')}
                    disabled={!canWrite || saving}
                    value={form.score}
                    onChange={(event) => updateForm('score', event.target.value)}
                  />
                  {hasNumericError(form, 'score') ? (
                    <div className="status-copy">
                      {locale === 'zh'
                        ? '请输入 0–100 之间的评分。'
                        : 'Enter a score from 0 to 100.'}
                    </div>
                  ) : null}
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '预期收益 %' : 'Expected Return %'}</span>
                  <input
                    type="number"
                    min="-100"
                    max="1000"
                    step="0.1"
                    aria-invalid={hasNumericError(form, 'expectedReturnPct')}
                    disabled={!canWrite || saving}
                    value={form.expectedReturnPct}
                    onChange={(event) => updateForm('expectedReturnPct', event.target.value)}
                  />
                  {hasNumericError(form, 'expectedReturnPct') ? (
                    <div className="status-copy">
                      {locale === 'zh'
                        ? '请输入 -100–1000 之间的预期收益。'
                        : 'Enter an expected return from -100 to 1000.'}
                    </div>
                  ) : null}
                </label>
                <label className="settings-field">
                  <span>{locale === 'zh' ? '最大回撤 %' : 'Max Drawdown %'}</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    aria-invalid={hasNumericError(form, 'maxDrawdownPct')}
                    disabled={!canWrite || saving}
                    value={form.maxDrawdownPct}
                    onChange={(event) => updateForm('maxDrawdownPct', event.target.value)}
                  />
                  {hasNumericError(form, 'maxDrawdownPct') ? (
                    <div className="status-copy">
                      {locale === 'zh'
                        ? '请输入 0–100 之间的最大回撤。'
                        : 'Enter a maximum drawdown from 0 to 100.'}
                    </div>
                  ) : null}
                </label>
                <label className="settings-field">
                  <span>Sharpe</span>
                  <input
                    type="number"
                    min="-20"
                    max="20"
                    step="0.01"
                    aria-invalid={hasNumericError(form, 'sharpe')}
                    disabled={!canWrite || saving}
                    value={form.sharpe}
                    onChange={(event) => updateForm('sharpe', event.target.value)}
                  />
                  {hasNumericError(form, 'sharpe') ? (
                    <div className="status-copy">
                      {locale === 'zh'
                        ? '请输入 -20–20 之间的 Sharpe。'
                        : 'Enter a Sharpe ratio from -20 to 20.'}
                    </div>
                  ) : null}
                </label>
                <label className="settings-field settings-field-wide">
                  <span>{locale === 'zh' ? '摘要' : 'Summary'}</span>
                  <input
                    disabled={!canWrite || saving}
                    value={form.summary}
                    onChange={(event) => updateForm('summary', event.target.value)}
                  />
                </label>
              </div>
              <div className="settings-actions">
                <button
                  type="button"
                  className="settings-button"
                  disabled={!canWrite || saving || !parsedForm}
                  onClick={handleSave}
                >
                  {saving
                    ? locale === 'zh'
                      ? '保存中…'
                      : 'Saving…'
                    : locale === 'zh'
                      ? '保存策略'
                      : 'Save Strategy'}
                </button>
                {!canWrite ? (
                  <InspectionStatus>
                    {formatPermissionDisabled(
                      locale,
                      'strategy:write',
                      '修改策略',
                      'edit strategies'
                    )}
                  </InspectionStatus>
                ) : null}
                {message ? <InspectionStatus>{message}</InspectionStatus> : null}
              </div>
            </>
          )}
        </article>
        <InspectionPanel
          title={locale === 'zh' ? '回测入口' : 'Backtest Entry'}
          copy={
            locale === 'zh'
              ? '带着已选策略进入回测中心，继续核心研究闭环。'
              : 'Carry the selected strategy into the backtest center to continue the core research loop.'
          }
          badge={selectedStrategy ? 'READY' : '--'}
        >
          {!selectedStrategy ? (
            <InspectionEmpty>
              {locale === 'zh' ? '请先选择策略。' : 'Select a strategy first.'}
            </InspectionEmpty>
          ) : (
            <div className="focus-list">
              <InspectionStatus>{selectedStrategy.name}</InspectionStatus>
              <div className="settings-actions">
                <button
                  type="button"
                  className="inline-action inline-action-approve"
                  onClick={() =>
                    navigate(`/backtest?strategy=${encodeURIComponent(selectedStrategy.id)}`)
                  }
                >
                  {locale === 'zh' ? '打开回测' : 'Open Backtest'}
                </button>
              </div>
            </div>
          )}
        </InspectionPanel>
      </section>
    </>
  );
}

export default StrategiesPage;
