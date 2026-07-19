// @vitest-environment jsdom

import type { BrokerOrder } from '@shared-types/trading.ts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalDrawer } from './ApprovalDrawer.tsx';

const baseOrder: BrokerOrder = {
  clientOrderId: 'client-123',
  id: 'order-456',
  symbol: 'AAPL',
  side: 'BUY',
  qty: 100,
  account: 'live',
};

function renderDrawer(overrides: Partial<BrokerOrder> = {}) {
  const onApprove = vi.fn();
  const onReject = vi.fn();
  const order = { ...baseOrder, ...overrides };
  render(<ApprovalDrawer locale="en" queue={[order]} onApprove={onApprove} onReject={onReject} />);
  return { onApprove, onReject };
}

describe('ApprovalDrawer', () => {
  it('passes the real clientOrderId to onApprove, not a synthetic key', () => {
    const { onApprove } = renderDrawer();
    fireEvent.click(screen.getByText('Approve'));
    expect(onApprove).toHaveBeenCalledWith('client-123');
  });

  it('passes the real clientOrderId to onReject', () => {
    const { onReject } = renderDrawer();
    fireEvent.click(screen.getByText('Reject'));
    expect(onReject).toHaveBeenCalledWith('client-123');
  });

  it('passes empty string when clientOrderId is absent, not a symbol-side fallback', () => {
    // Regression: the old code passed `symbol-side` when clientOrderId was
    // missing, which the store could never match and silently no-op'd.
    const { onApprove } = renderDrawer({ clientOrderId: undefined });
    fireEvent.click(screen.getByText('Approve'));
    expect(onApprove).toHaveBeenCalledWith('');
  });

  it('shows a retryable server approval error without hiding the intent', () => {
    render(
      <ApprovalDrawer
        locale="en"
        queue={[baseOrder]}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        approvalError="Broker unavailable"
        approvalBusyId=""
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Broker unavailable');
    expect(screen.getByText('AAPL')).toBeInTheDocument();
    expect(screen.getByText('Approve')).toBeEnabled();
  });

  it('locks both decisions while an approval is in flight', () => {
    const onReject = vi.fn();
    render(
      <ApprovalDrawer
        locale="en"
        queue={[baseOrder]}
        onApprove={vi.fn()}
        onReject={onReject}
        approvalBusyId="client-123"
      />
    );

    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onReject).not.toHaveBeenCalled();
  });

  it('disables decisions and explains missing execution permission', () => {
    render(
      <ApprovalDrawer
        locale="en"
        queue={[baseOrder]}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        canReview={false}
      />
    );

    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('cannot review execution intents');
  });
});
