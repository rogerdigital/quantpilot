import {
  ApprovalQueueTable,
  OrdersTable,
  PositionsTable,
} from '../../../components/business/ConsoleTables.tsx';
import { AsyncState } from '../../../components/common/index.ts';
import { SectionHeader } from '../../../components/layout/ConsoleChrome.tsx';
import { useLocale } from '../../../modules/console/console.i18n.tsx';
import {
  fmtDateTime,
  formatAsyncError,
  translateProviderLabel,
  translateRuntimeText,
} from '../../../modules/console/console.utils.ts';
import { useExecutionConsoleData } from '../../../modules/console/useExecutionConsoleData.ts';
import { formatActionGuardNotice } from '../../../modules/permissions/permissionCopy.ts';
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';

export function ExecutionPage() {
  const { state, approveLiveIntent, rejectLiveIntent, hasPermission, actionGuardNotice } =
    useTradingSystem();
  const { locale } = useLocale();
  const { runtimeEvents, loading, error, retry } = useExecutionConsoleData(
    state.controlPlane.lastSyncAt
  );
  const canApproveExecution = hasPermission('execution:approve');

  return (
    <>
      <SectionHeader routeKey="execution" />
      <section className="metric-grid metric-grid-4">
        <article className="metric-card">
          <span>{locale === 'zh' ? '待审批' : 'Pending Approvals'}</span>
          <strong>{state.approvalQueue.length}</strong>
        </article>
        <article className="metric-card">
          <span>{locale === 'zh' ? '订单' : 'Orders'}</span>
          <strong>{state.accounts.paper.orders.length + state.accounts.live.orders.length}</strong>
        </article>
        <article className="metric-card">
          <span>{locale === 'zh' ? '持仓' : 'Positions'}</span>
          <strong>
            {Object.keys(state.accounts.paper.holdings).length +
              Object.keys(state.accounts.live.holdings).length}
          </strong>
        </article>
        <article className="metric-card">
          <span>{locale === 'zh' ? '执行事件' : 'Execution Events'}</span>
          <strong>{runtimeEvents.length}</strong>
        </article>
      </section>

      <section className="panel-grid">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                {locale === 'zh' ? '待审批订单' : 'Pending Approvals'}
              </div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '仅显示需要人工确认的实盘意图。'
                  : 'Live intents that require an explicit operator decision.'}
              </div>
            </div>
            <div className="panel-badge badge-warn">{state.approvalQueue.length}</div>
          </div>
          <ApprovalQueueTable
            onApprove={approveLiveIntent}
            onReject={rejectLiveIntent}
            canReview={canApproveExecution}
          />
          {actionGuardNotice?.permission === 'execution:approve' ? (
            <div className="status-copy">{formatActionGuardNotice(locale, actionGuardNotice)}</div>
          ) : null}
        </article>
      </section>

      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '模拟订单' : 'Paper Orders'}</div>
            </div>
          </div>
          <OrdersTable accountKey="paper" />
        </article>
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '实盘订单' : 'Live Orders'}</div>
            </div>
          </div>
          <OrdersTable accountKey="live" />
        </article>
      </section>

      <section className="panel-grid panel-grid-wide">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '模拟持仓' : 'Paper Positions'}</div>
            </div>
          </div>
          <PositionsTable accountKey="paper" />
        </article>
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '实盘持仓' : 'Live Positions'}</div>
            </div>
          </div>
          <PositionsTable accountKey="live" />
        </article>
      </section>

      <section className="panel-grid">
        <article className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{locale === 'zh' ? '执行事件' : 'Execution Events'}</div>
              <div className="panel-copy">
                {locale === 'zh'
                  ? '服务端最近执行周期的只读记录。'
                  : 'Read-only records from recent server execution cycles.'}
              </div>
            </div>
            <div className="panel-badge badge-muted">{runtimeEvents.length}</div>
          </div>
          {loading ? (
            <AsyncState
              kind="loading"
              message={locale === 'zh' ? '正在同步执行事件。' : 'Loading execution events.'}
              locale={locale}
              compact
            />
          ) : error ? (
            <AsyncState
              kind="error"
              message={formatAsyncError(
                locale,
                error,
                '执行事件暂不可用。',
                'Execution events are unavailable.'
              )}
              locale={locale}
              onRetry={retry}
              compact
            />
          ) : !runtimeEvents.length ? (
            <AsyncState
              kind="empty"
              message={locale === 'zh' ? '当前没有执行事件。' : 'No execution events are recorded.'}
              locale={locale}
              compact
            />
          ) : (
            <div className="status-stack">
              {runtimeEvents.map((event) => (
                <div className="status-row" key={event.id}>
                  <span>
                    {translateRuntimeText(locale, event.message) ||
                      `${locale === 'zh' ? '周期' : 'Cycle'} ${event.cycle}`}
                  </span>
                  <strong>
                    {translateProviderLabel(locale, event.brokerAdapter)} ·{' '}
                    {fmtDateTime(event.createdAt, locale)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>
    </>
  );
}
