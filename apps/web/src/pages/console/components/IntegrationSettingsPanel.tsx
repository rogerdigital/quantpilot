import type { AppLocale, TradingState } from '@shared-types/trading.ts';
import { copy } from '../../../modules/console/console.i18n.tsx';
import {
  connectionLabel,
  controlPlaneStateMessage,
  controlPlaneViewState,
  fmtDateTime,
  translateProviderLabel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';

type IntegrationSettingsPanelProps = {
  locale: AppLocale;
  state: TradingState;
};

export function IntegrationSettingsPanel({ locale, state }: IntegrationSettingsPanelProps) {
  const viewState = controlPlaneViewState(state);
  const cycleReady = viewState === 'content';
  const unavailableLabel = controlPlaneStateMessage(locale, viewState);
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
              cycleReady
                ? state.integrationStatus.broker.label || state.integrationStatus.broker.provider
                : unavailableLabel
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
          {cycleReady
            ? translateRuntimeText(locale, state.integrationStatus.broker.message)
            : unavailableLabel}
        </div>
      </div>
    </article>
  );
}
