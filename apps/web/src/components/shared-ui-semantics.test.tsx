// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Input } from '../../../../packages/ui/src/components/Input.tsx';
import { Select } from '../../../../packages/ui/src/components/Select.tsx';
import { Table } from '../../../../packages/ui/src/components/Table.tsx';

describe('shared form and table semantics', () => {
  it('associates input labels and errors with the native control', () => {
    render(<Input label="Quantity" error="Quantity is required" />);

    const input = screen.getByRole('textbox', { name: 'Quantity' });
    expect(input).toHaveAccessibleDescription('Quantity is required');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('uses a native select with platform option behavior', () => {
    const onChange = vi.fn();
    render(
      <Select
        label="Mode"
        value="paper"
        placeholder=""
        options={[
          { value: 'paper', label: 'Paper' },
          { value: 'live', label: 'Live' },
        ]}
        onChange={onChange}
      />
    );

    const select = screen.getByRole('combobox', { name: 'Mode' });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.change(select, { target: { value: 'live' } });
    expect(onChange).toHaveBeenCalledWith('live');
  });

  it('activates clickable rows with Enter and Space', () => {
    const onRowClick = vi.fn();
    render(
      <Table
        columns={[{ key: 'symbol', header: 'Symbol' }]}
        data={[{ symbol: 'AAPL' }]}
        rowKey={(item) => item.symbol}
        onRowClick={onRowClick}
      />
    );

    const row = screen.getByRole('button', { name: 'AAPL' });
    expect(row).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });
});
