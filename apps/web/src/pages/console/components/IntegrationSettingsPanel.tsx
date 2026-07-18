import type { AppLocale, TradingState } from '@shared-types/trading.ts';
import { copy } from '../../../modules/console/console.i18n.tsx';
import {
  connectionLabel,
  fmtDateTime,
  translateProviderLabel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';

type IntegrationSettingsPanelProps = {
  locale: AppLocale;
  state: TradingState;
};

export function IntegrationSettingsPanel({ locale, state }: IntegrationSettingsPanelProps) {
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
  const marketProviderLabel = translateProviderLabel(
    locale,
    cycleReady
      ? state.integrationStatus.marketData.label || state.integrationStatus.marketData.provider
      : unavailableLabel
  );
  const marketConnected = cycleReady && state.integrationStatus.marketData.connected;
  const marketMessage = cycleReady ? state.integrationStatus.marketData.message : unavailableLabel;

  return (
    <article className="panel" id="integrations">
      <div className="panel-head">
        <div>
          <div className="panel-title">{copy[locale].labels.integrations}</div>
          <div className="panel-copy">{copy[locale].terms.marketConnectivity}</div>
        </div>
        <div className="panel-badge badge-info">INTEGRATION</div>
      </div>
      <div className="policy-card policy-card-inline">
        <div className="policy-row">
          <span>{copy[locale].labels.marketData}</span>
          <strong>{marketProviderLabel}</strong>
        </div>
        <div className="policy-row">
          <span>{copy[locale].labels.marketState}</span>
          <strong>
            {cycleReady ? connectionLabel(locale, marketConnected, false) : unavailableLabel}
          </strong>
        </div>
        <div className="policy-row">
          <span>{locale === 'zh' ? '最近同步' : 'Last Sync'}</span>
          <strong>{cycleReady ? fmtDateTime(state.controlPlane.lastSyncAt, locale) : '--'}</strong>
        </div>
        <div className="policy-row">
          <span>{copy[locale].labels.broker}</span>
          <strong>
            {translateProviderLabel(
              locale,
              state.integrationStatus.broker.label || state.integrationStatus.broker.provider
            )}
          </strong>
        </div>
        <div className="policy-row">
          <span>{copy[locale].labels.brokerState}</span>
          <strong>
            {cycleReady && state.integrationStatus.broker.connected
              ? copy[locale].labels.connected
              : cycleReady
                ? copy[locale].labels.localOnly
                : unavailableLabel}
          </strong>
        </div>
        <div className="status-copy">{translateRuntimeText(locale, marketMessage)}</div>
        <div className="status-copy">
          {translateRuntimeText(locale, state.integrationStatus.broker.message)}
        </div>
      </div>
    </article>
  );
}
