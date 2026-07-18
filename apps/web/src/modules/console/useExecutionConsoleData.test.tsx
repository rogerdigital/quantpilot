// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionConsoleData } from './useExecutionConsoleData.ts';

const mockFetchExecutionRuntime = vi.fn();

vi.mock('../../app/api/controlPlane.ts', () => ({
  fetchExecutionRuntime: (...args: unknown[]) => mockFetchExecutionRuntime(...args),
}));

describe('useExecutionConsoleData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    mockFetchExecutionRuntime.mockResolvedValueOnce({ events });
    const { result, rerender } = renderHook(
      ({ refreshKey }) => useExecutionConsoleData(refreshKey),
      { initialProps: { refreshKey: 'first' } }
    );
    await waitFor(() => expect(result.current.runtimeEvents).toEqual(events));

    mockFetchExecutionRuntime.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ refreshKey: 'second' });

    expect(result.current.loading).toBe(false);
    expect(result.current.runtimeEvents).toEqual(events);
  });
});
