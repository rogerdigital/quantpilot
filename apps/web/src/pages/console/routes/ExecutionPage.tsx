import { useState } from 'react';
import { approveExecutionPlan } from '../../../app/api/controlPlane.ts';
import { OrdersTable, PositionsTable } from '../../../components/business/ConsoleTables.tsx';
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
import { useTradingSystem } from '../../../store/trading-system/TradingSystemProvider.tsx';

export function ExecutionPage() {
  const { state, hasPermission, resolvedLiveIntentRequestIds = [] } = useTradingSystem();
  const { locale } = useLocale();
  const {
    plans = [],
    runtimeEvents,
    loading,
    refreshing,
    error,
    retry,
  } = useExecutionConsoleData(state.controlPlane.lastSyncAt);
  const [approvalBusyId, setApprovalBusyId] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const canApproveExecution = hasPermission('execution:approve');
  const localIntentRequestIds = new Set(
    state.approvalQueue.flatMap((order) => (order.requestId ? [order.requestId] : []))
  );
  const resolvedIntentIds = new Set(resolvedLiveIntentRequestIds);
  const awaitingApprovalPlans = plans.filter(
    (plan) =>
      plan.lifecycleStatus === 'awaiting_approval' &&
      !(
        plan.metadata?.source === 'live-intent' &&
        typeof plan.metadata.requestId === 'string' &&
        (localIntentRequestIds.has(plan.metadata.requestId) ||
          resolvedIntentIds.has(plan.metadata.requestId))
      )
  );
  const reconciliationPlans = plans.filter((plan) =>
    ['failed', 'blocked', 'mismatch'].includes(plan.lifecycleStatus)
  );

  async function approvePlan(planId: string) {
    setApprovalBusyId(planId);
    setApprovalError('');
    try {
      await approveExecutionPlan(planId, {
        actor: state.controlPlane.operator || 'control-plane',
        reason: 'operator_approved',
      });
    } catch (nextError) {
      setApprovalError(nextError instanceof Error ? nextError.message : 'unknown error');
    } finally {
      setApprovalBusyId('');
      retry();
    }
  }

  return (
    <>
      <SectionHeader routeKey="execution" />
      <section className="metric-grid metric-grid-4">
        <article className="metric-card">
          <span>{locale === 'zh' ? '待审批' : 'Pending Approvals'}</span>
          <strong>{awaitingApprovalPlans.length}</strong>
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
                  ? '服务端已通过风险检查、等待人工确认的执行计划。'
                  : 'Server-owned execution plans awaiting an explicit operator decision.'}
              </div>
            </div>
            <div className="panel-badge badge-warn">{awaitingApprovalPlans.length}</div>
          </div>
          {approvalError ? (
            <div className="status-copy" role="alert">
              {locale === 'zh' ? '审批失败：' : 'Approval failed: '}
              {approvalError}
            </div>
          ) : null}
          {error ? (
            <div className="status-copy" role="alert">
              {formatAsyncError(
                locale,
                error,
                '执行计划暂不可用。',
                'Execution plans are unavailable.'
              )}{' '}
              <button type="button" className="inline-action" onClick={retry}>
                {locale === 'zh' ? '刷新执行计划' : 'Refresh execution plans'}
              </button>
            </div>
          ) : null}
          <div className="focus-list">
            {awaitingApprovalPlans.map((plan) => {
              const order = plan.orders[0];
              const symbol = order?.symbol || plan.strategyName;
              return (
                <div className="status-row" key={plan.id}>
                  <span>
                    {plan.summary}
                    {order
                      ? ` · ${order.side} ${order.qty} ${order.symbol}`
                      : ` · ${plan.orderCount} ${locale === 'zh' ? '笔订单' : 'orders'}`}
                  </span>
                  <button
                    type="button"
                    className="inline-action inline-action-approve"
                    aria-label={
                      locale === 'zh'
                        ? `批准执行计划 ${symbol}`
                        : `Approve execution plan ${symbol}`
                    }
                    disabled={
                      !canApproveExecution ||
                      plan.riskStatus !== 'approved' ||
                      Boolean(error) ||
                      refreshing ||
                      approvalBusyId === plan.id
                    }
                    onClick={() => approvePlan(plan.id)}
                  >
                    {approvalBusyId === plan.id
                      ? locale === 'zh'
                        ? '审批中...'
                        : 'Approving...'
                      : locale === 'zh'
                        ? '批准并提交'
                        : 'Approve and submit'}
                  </button>
                </div>
              );
            })}
            {!loading && !error && !awaitingApprovalPlans.length ? (
              <div className="status-copy">
                {locale === 'zh'
                  ? '当前没有待审批执行计划。'
                  : 'No execution plans are awaiting approval.'}
              </div>
            ) : null}
            {reconciliationPlans.map((plan) => (
              <div className="status-row" key={`review-${plan.id}`}>
                <span>{plan.summary}</span>
                <strong>
                  {locale === 'zh' ? '需要对账' : 'Reconciliation required'} ·{' '}
                  {plan.lifecycleStatus}
                </strong>
              </div>
            ))}
          </div>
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
