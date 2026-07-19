import type { AppLocale, BrokerOrder } from '@shared-types/trading.ts';
import { useState } from 'react';
import {
  approveBtn,
  drawerBody,
  drawerCount,
  drawerDismiss,
  drawerDot,
  drawerHead,
  drawerPanel,
  drawerRoot,
  drawerTitle,
  orderActions,
  orderCard,
  orderDetail,
  orderMeta,
  orderSideBuy,
  orderSideSell,
  orderSymbol,
  rejectBtn,
} from './ApprovalDrawer.css.ts';

type Props = {
  locale: AppLocale;
  queue: BrokerOrder[];
  onApprove: (clientOrderId: string) => void | Promise<void>;
  onReject: (clientOrderId: string) => void | Promise<void>;
  approvalError?: string;
  approvalBusyId?: string;
  canReview?: boolean;
};

const copy = {
  zh: {
    title: '待审批实盘订单',
    approve: '批准',
    reject: '拒绝',
    dismiss: '稍后处理',
    qty: (qty: number) => `${qty} 股`,
    permission: '当前账号没有执行审批权限。',
  },
  en: {
    title: 'Pending Live Orders',
    approve: 'Approve',
    reject: 'Reject',
    dismiss: 'Later',
    qty: (qty: number) => `${qty} shares`,
    permission: 'Your account cannot review execution intents.',
  },
};

export function ApprovalDrawer({
  locale,
  queue,
  onApprove,
  onReject,
  approvalError = '',
  approvalBusyId = '',
  canReview = true,
}: Props) {
  const [dismissed, setDismissed] = useState(false);
  const t = copy[locale];

  if (queue.length === 0 || dismissed) return null;

  return (
    <div className={drawerRoot}>
      <div className={drawerPanel}>
        <div className={drawerHead}>
          <div className={drawerTitle}>
            <span className={drawerDot} />
            {t.title}
            <span className={drawerCount}>{queue.length}</span>
          </div>
          <button type="button" className={drawerDismiss} onClick={() => setDismissed(true)}>
            {t.dismiss}
          </button>
        </div>

        <div className={drawerBody}>
          {approvalError ? (
            <div className={orderDetail} role="alert">
              {approvalError}
            </div>
          ) : null}
          {!canReview ? (
            <div className={orderDetail} role="status">
              {t.permission}
            </div>
          ) : null}
          {queue.map((order, index) => {
            // React list key may fall back to symbol-side, but the approve/reject
            // callbacks must receive the real clientOrderId the store matches on;
            // passing the synthetic key silently no-ops when clientOrderId is absent.
            const reactKey =
              order.clientOrderId ?? order.id ?? `${order.symbol}-${order.side}-${index}`;
            const isBuy = order.side?.toUpperCase() === 'BUY';

            return (
              <div key={reactKey} className={orderCard}>
                <div className={orderMeta}>
                  <div className={orderSymbol}>{order.symbol}</div>
                  <div className={orderDetail}>
                    <span className={isBuy ? orderSideBuy : orderSideSell}>
                      {order.side?.toUpperCase()}
                    </span>
                    {' · '}
                    {t.qty(order.qty)}
                    {order.account ? ` · ${order.account}` : ''}
                  </div>
                </div>
                <div className={orderActions}>
                  <button
                    type="button"
                    className={approveBtn}
                    disabled={!canReview || approvalBusyId === order.clientOrderId}
                    onClick={() => onApprove(order.clientOrderId ?? '')}
                  >
                    {t.approve}
                  </button>
                  <button
                    type="button"
                    className={rejectBtn}
                    disabled={!canReview || approvalBusyId === order.clientOrderId}
                    onClick={() => onReject(order.clientOrderId ?? '')}
                  >
                    {t.reject}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
