import type { RiskParameters, RuntimeHealthSnapshot } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
import {
  fetchRiskParameters,
  fetchRuntimeHealth,
  resetRiskParametersToDefaults,
  saveRiskParameters,
} from '../../../app/api/controlPlane.ts';
import { AsyncState } from '../../../components/common/index.ts';
import { SectionHeader } from '../../../components/layout/ConsoleChrome.tsx';
import { useThemeContext } from '../../../hooks/ThemeProvider.tsx';
import { copy, useLocale } from '../../../modules/console/console.i18n.tsx';
import {
  translateProviderLabel,
  translateRuntimeText,
  translateTradingMode,
} from '../../../modules/console/console.utils.ts';
import {
  formatPermissionDisabled,
  formatPermissionError,
} from '../../../modules/permissions/permissionCopy.ts';
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';
import { IntegrationSettingsPanel } from '../components/IntegrationSettingsPanel.tsx';
import { SystemModePanel } from '../components/SystemModePanel.tsx';

type RiskField = keyof RiskParameters;

const riskFieldRanges: Record<RiskField, { min: number; max: number; step: number }> = {
  maxPositionWeightPct: { min: 1, max: 100, step: 1 },
  maxDailyLossPct: { min: 0.1, max: 100, step: 0.1 },
  maxDrawdownPct: { min: 0.1, max: 100, step: 0.1 },
  requireApprovalAboveNotional: { min: 0, max: 1_000_000_000, step: 1000 },
};

function validRiskParameters(parameters: RiskParameters | null) {
  if (!parameters) return false;
  return (Object.keys(riskFieldRanges) as RiskField[]).every((field) => {
    const value = parameters[field];
    const range = riskFieldRanges[field];
    return Number.isFinite(value) && value >= range.min && value <= range.max;
  });
}

export function RiskParametersPanel({
  locale,
  canReviewRisk,
}: {
  locale: 'zh' | 'en';
  canReviewRisk: boolean;
}) {
  const [parameters, setParameters] = useState<RiskParameters | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [mutationError, setMutationError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setParameters(null);
    setLoadFailed(false);
    fetchRiskParameters()
      .then((response) => {
        if (!active) return;
        setParameters(response.parameters);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!active) return;
        setParameters(null);
        setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  function updateParameter(field: RiskField, rawValue: string) {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) return;
    setParameters((current) => (current ? { ...current, [field]: value } : current));
  }

  async function handleSave() {
    if (!parameters || !canReviewRisk || !validRiskParameters(parameters)) return;
    setSaving(true);
    setNotice('');
    setMutationError('');
    try {
      const response = await saveRiskParameters(parameters);
      setParameters(response.parameters);
      setNotice(locale === 'zh' ? '风险参数已保存。' : 'Risk parameters saved.');
    } catch (requestError) {
      setMutationError(
        formatPermissionError(
          locale,
          requestError,
          '风险参数保存失败。',
          'Failed to save risk parameters.',
          '风险参数保存',
          'Risk parameter save'
        )
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    if (!canReviewRisk) return;
    setSaving(true);
    setNotice('');
    setMutationError('');
    try {
      const response = await resetRiskParametersToDefaults();
      setParameters(response.parameters);
      setNotice(locale === 'zh' ? '已恢复服务端默认值。' : 'Server defaults restored.');
    } catch (requestError) {
      setMutationError(
        formatPermissionError(
          locale,
          requestError,
          '风险参数重置失败。',
          'Failed to reset risk parameters.',
          '风险参数重置',
          'Risk parameter reset'
        )
      );
    } finally {
      setSaving(false);
    }
  }

  const fields: Array<{ field: RiskField; label: string; hint: string }> = [
    {
      field: 'maxPositionWeightPct',
      label: locale === 'zh' ? '最大持仓权重 (%)' : 'Max Position Weight (%)',
      hint: locale === 'zh' ? '百分比，直接传给服务端。' : 'Percentage, sent unchanged.',
    },
    {
      field: 'maxDailyLossPct',
      label: locale === 'zh' ? '最大单日亏损 (%)' : 'Max Daily Loss (%)',
      hint: locale === 'zh' ? '触发单日损失硬限制。' : 'Hard daily loss limit.',
    },
    {
      field: 'maxDrawdownPct',
      label: locale === 'zh' ? '最大回撤 (%)' : 'Max Drawdown (%)',
      hint: locale === 'zh' ? '触发组合回撤硬限制。' : 'Hard portfolio drawdown limit.',
    },
    {
      field: 'requireApprovalAboveNotional',
      label: locale === 'zh' ? '审批名义金额阈值' : 'Approval Threshold',
      hint: locale === 'zh' ? '货币名义金额，不是百分比。' : 'Currency notional, not a percentage.',
    },
  ];

  return (
    <article className="panel" id="risk-parameters-settings">
      <div className="panel-head">
        <div>
          <div className="panel-title">{locale === 'zh' ? '风险参数' : 'Risk Parameters'}</div>
          <div className="panel-copy">
            {locale === 'zh'
              ? '直接读取并更新服务端当前生效的四项风险参数。'
              : 'Read and update the four authoritative server-side risk parameters.'}
          </div>
        </div>
        <div className="panel-badge badge-info">SERVER</div>
      </div>
      {!parameters && !loadFailed ? (
        <AsyncState
          kind="loading"
          message={locale === 'zh' ? '正在加载风险参数。' : 'Loading risk parameters.'}
          locale={locale}
          compact
        />
      ) : null}
      {loadFailed && !parameters ? (
        <AsyncState
          kind="error"
          message={locale === 'zh' ? '风险参数加载失败。' : 'Failed to load risk parameters.'}
          locale={locale}
          onRetry={() => setRefreshKey((current) => current + 1)}
          compact
        />
      ) : null}
      {parameters ? (
        <>
          <div className="settings-form-grid">
            {fields.map(({ field, label, hint }) => {
              const range = riskFieldRanges[field];
              const value = parameters[field];
              const invalid = !Number.isFinite(value) || value < range.min || value > range.max;
              return (
                <label className="settings-field" key={field}>
                  <span>{label}</span>
                  <input
                    type="number"
                    aria-label={label}
                    value={value}
                    min={range.min}
                    max={range.max}
                    step={range.step}
                    aria-invalid={invalid}
                    disabled={!canReviewRisk || saving}
                    onChange={(event) => updateParameter(field, event.target.value)}
                  />
                  <div className="status-copy">{hint}</div>
                </label>
              );
            })}
          </div>
          <div className="settings-actions">
            <button
              type="button"
              className="settings-button"
              disabled={!canReviewRisk || saving || !validRiskParameters(parameters)}
              onClick={handleSave}
            >
              {saving
                ? locale === 'zh'
                  ? '保存中…'
                  : 'Saving…'
                : locale === 'zh'
                  ? '保存风险参数'
                  : 'Save Risk Parameters'}
            </button>
            <button
              type="button"
              className="inline-action"
              disabled={!canReviewRisk || saving}
              onClick={handleReset}
            >
              {locale === 'zh' ? '恢复默认' : 'Reset Defaults'}
            </button>
            {notice ? <div className="status-copy">{notice}</div> : null}
            {mutationError ? (
              <AsyncState kind="error" message={mutationError} locale={locale} compact />
            ) : null}
          </div>
          {!canReviewRisk ? (
            <div className="status-copy">
              {formatPermissionDisabled(
                locale,
                'risk:review',
                '修改风险参数',
                'edit risk parameters'
              )}
            </div>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

export function SettingsPage() {
  const { locale, setLocale } = useLocale();
  const theme = useThemeContext();
  const { state, hasPermission, actionGuardNotice, setMode, updateToggle } = useTradingSystem();
  const [runtimeHealth, setRuntimeHealth] = useState<RuntimeHealthSnapshot | null>(null);
  const [runtimeHealthFailed, setRuntimeHealthFailed] = useState(false);
  const [runtimeHealthRefreshKey, setRuntimeHealthRefreshKey] = useState(0);
  const canWriteStrategy = hasPermission('strategy:write');
  const canReviewRisk = hasPermission('risk:review');
  const canApproveExecution = hasPermission('execution:approve');

  useEffect(() => {
    let active = true;
    setRuntimeHealth(null);
    setRuntimeHealthFailed(false);
    fetchRuntimeHealth()
      .then((health) => {
        if (!active) return;
        setRuntimeHealth(health);
        setRuntimeHealthFailed(false);
      })
      .catch(() => {
        if (!active) return;
        setRuntimeHealth(null);
        setRuntimeHealthFailed(true);
      });
    return () => {
      active = false;
    };
  }, [runtimeHealthRefreshKey]);

  useEffect(() => {
    if (
      runtimeHealth &&
      runtimeHealth.liveTradingEnabled !== true &&
      state.toggles.liveTrade &&
      canApproveExecution
    ) {
      updateToggle('liveTrade', false);
    }
  }, [canApproveExecution, runtimeHealth, state.toggles.liveTrade, updateToggle]);

  const liveTradingEnabled = runtimeHealth?.liveTradingEnabled === true;
  const runtimeHealthError = runtimeHealthFailed
    ? locale === 'zh'
      ? '无法确认服务端实盘能力，实盘控制保持关闭。'
      : 'Server live capability is unavailable. Live controls remain disabled.'
    : '';
  const liveTradingDisabledReason = liveTradingEnabled
    ? ''
    : runtimeHealth?.liveTradingDisabledReason ||
      runtimeHealthError ||
      (locale === 'zh' ? '正在确认服务端实盘能力。' : 'Checking server live capability.');

  return (
    <>
      <SectionHeader routeKey="settings" />
      <section className="hero-grid two-up">
        <div className="hero-card hero-card-primary">
          <div className="card-eyebrow">{copy[locale].nav.settings}</div>
          <div className="mini-metric">{copy[locale].product}</div>
          <div className="mini-copy">{copy[locale].settingsIntro}</div>
        </div>
        <div className="hero-card">
          <div className="card-eyebrow">{copy[locale].labels.routing}</div>
          <div className="mini-metric">{translateRuntimeText(locale, state.routeCopy)}</div>
          {runtimeHealth ? (
            <div className="mini-copy">
              {translateProviderLabel(locale, runtimeHealth.brokerAdapter)} ·{' '}
              {translateTradingMode(locale, runtimeHealth.tradingMode)}
            </div>
          ) : runtimeHealthFailed ? (
            <AsyncState
              kind="error"
              message={runtimeHealthError}
              locale={locale}
              onRetry={() => setRuntimeHealthRefreshKey((current) => current + 1)}
              compact
            />
          ) : (
            <AsyncState
              kind="loading"
              message={
                locale === 'zh' ? '正在确认服务端运行能力。' : 'Checking server capabilities.'
              }
              locale={locale}
              compact
            />
          )}
        </div>
      </section>

      <SystemModePanel
        locale={locale}
        mode={state.mode}
        toggles={state.toggles}
        canWriteStrategy={canWriteStrategy}
        canReviewRisk={canReviewRisk}
        canApproveExecution={canApproveExecution}
        liveTradingEnabled={liveTradingEnabled}
        liveTradingDisabledReason={liveTradingDisabledReason}
        actionGuardNotice={actionGuardNotice}
        setMode={setMode}
        updateToggle={updateToggle}
      />

      <section className="panel-grid panel-grid-wide">
        <RiskParametersPanel locale={locale} canReviewRisk={canReviewRisk} />
        <IntegrationSettingsPanel locale={locale} state={state} />
        <article className="panel" id="appearance">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                {locale === 'zh' ? '界面偏好' : 'Appearance Preferences'}
              </div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '偏好仅保存在当前浏览器，不伪装成服务端账户设置。'
                  : 'Preferences are stored in this browser and are not presented as server account settings.'}
              </div>
            </div>
            <div className="panel-badge badge-muted">LOCAL</div>
          </div>
          <div className="settings-form-grid">
            <label className="settings-field">
              <span>{locale === 'zh' ? '语言' : 'Locale'}</span>
              <select
                value={locale}
                onChange={(event) => setLocale(event.target.value as 'zh' | 'en')}
              >
                <option value="zh">中文</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="settings-field">
              <span>{locale === 'zh' ? '主题' : 'Theme'}</span>
              <select
                value={theme.mode}
                onChange={(event) =>
                  theme.setTheme(event.target.value as 'dark' | 'light' | 'system')
                }
              >
                <option value="system">{locale === 'zh' ? '跟随系统' : 'System'}</option>
                <option value="light">{locale === 'zh' ? '浅色' : 'Light'}</option>
                <option value="dark">{locale === 'zh' ? '深色' : 'Dark'}</option>
              </select>
            </label>
          </div>
        </article>
      </section>
    </>
  );
}
