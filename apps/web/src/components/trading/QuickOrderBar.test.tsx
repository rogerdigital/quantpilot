// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuickOrderBar } from './QuickOrderBar.tsx';

function renderBar() {
  const onSubmit = vi.fn();
  render(<QuickOrderBar onSubmit={onSubmit} />);
  return { onSubmit };
}

describe('QuickOrderBar param validation', () => {
  it('does not submit when quantity is zero', () => {
    const { onSubmit } = renderBar();
    // Default quantity is 100; set it to 0 via the number input
    const quantityInput = screen.getByDisplayValue('100');
    fireEvent.change(quantityInput, { target: { value: '0' } });
    // Submit button reads "Buy AAPL" by default
    fireEvent.click(screen.getByRole('button', { name: /Buy AAPL/i }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not submit a limit order without a valid price', () => {
    const { onSubmit } = renderBar();
    // Switch to limit order type (button toggles MKT <-> LMT)
    fireEvent.click(screen.getByRole('button', { name: 'MKT' }));
    // Quantity is still 100 (valid), but price is empty
    fireEvent.click(screen.getByRole('button', { name: /Buy AAPL/i }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits with valid market order params', () => {
    const { onSubmit } = renderBar();
    fireEvent.click(screen.getByRole('button', { name: /Buy AAPL/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: 'AAPL',
        quantity: 100,
        type: 'market',
        price: null,
      })
    );
  });
});
