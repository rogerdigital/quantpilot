// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionConsoleData } from './useExecutionConsoleData.ts';

const mockFetchExecutionWorkbench = vi.fn();

vi.mock('../../app/api/controlPlane.ts', () => ({
  fetchExecutionWorkbench: (...args: unknown[]) => mockFetchExecutionWorkbench(...args),
}));

describe('useExecutionConsoleData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchExecutionWorkbench.mockResolvedValue({ plans: [] });
  });

  it('loads server execution plans from the workbench', async () => {
    const plans = [
      {
        id: 'plan-1',
        lifecycleStatus: 'awaiting_approval',
        strategyName: 'Terminal BUY AAPL',
        orders: [{ symbol: 'AAPL', side: 'BUY', qty: 10 }],
      },
    ];
    mockFetchExecutionWorkbench.mockResolvedValue({ plans, runtimeEvents: [] });

    const { result } = renderHook(() => useExecutionConsoleData());

    await waitFor(() => expect(result.current.plans).toEqual(plans));
    expect(mockFetchExecutionWorkbench).toHaveBeenCalledOnce();
  });

  it('keeps loaded events visible during periodic background refreshes', async () => {
    const events = [
      {
        id: 'event-1',
        cycle: 4,
        message: 'Execution synchronized.',
        brokerAdapter: 'simulated',
        createdAt: new Date().toISOString(),
      },
    ];
    mockFetchExecutionWorkbench.mockResolvedValueOnce({ plans: [], runtimeEvents: events });
    const { result, rerender } = renderHook(
      ({ refreshKey }) => useExecutionConsoleData(refreshKey),
      { initialProps: { refreshKey: 'first' } }
    );
    await waitFor(() => expect(result.current.runtimeEvents).toEqual(events));

    mockFetchExecutionWorkbench.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ refreshKey: 'second' });

    expect(result.current.loading).toBe(false);
    expect(result.current.runtimeEvents).toEqual(events);
  });

  it('marks an explicit retry as refreshing before the next workbench arrives', async () => {
    mockFetchExecutionWorkbench.mockResolvedValueOnce({ plans: [], runtimeEvents: [] });
    const { result } = renderHook(() => useExecutionConsoleData());
    await waitFor(() => expect(result.current.loading).toBe(false));

    mockFetchExecutionWorkbench.mockReturnValueOnce(new Promise(() => undefined));
    act(() => result.current.retry());

    expect(result.current.refreshing).toBe(true);
  });
});
