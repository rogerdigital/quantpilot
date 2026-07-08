// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApprovalDrawer } from './ApprovalDrawer.tsx';
import type { BrokerOrder } from '@shared-types/trading.ts';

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
  render(
    <ApprovalDrawer
      locale="en"
      queue={[order]}
      onApprove={onApprove}
      onReject={onReject}
    />
  );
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
});
