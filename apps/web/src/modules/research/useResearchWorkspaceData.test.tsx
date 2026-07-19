// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useResearchWorkspaceData } from './useResearchWorkspaceData.ts';

const mockFetchStrategyCatalog = vi.fn();
const mockFetchBacktestRuns = vi.fn();
const mockFetchBacktestResults = vi.fn();

vi.mock('./research.service.ts', () => ({
  fetchStrategyCatalog: (...args: unknown[]) => mockFetchStrategyCatalog(...args),
  fetchBacktestRuns: (...args: unknown[]) => mockFetchBacktestRuns(...args),
  fetchBacktestResults: (...args: unknown[]) => mockFetchBacktestResults(...args),
}));

const strategy = {
  id: 'strategy-1',
  name: 'Momentum',
  family: 'trend',
  timeframe: '1D',
  universe: 'US large cap',
  status: 'candidate',
  score: 80,
  expectedReturnPct: 12,
  maxDrawdownPct: 8,
  sharpe: 1.4,
  summary: 'Core strategy.',
};

describe('useResearchWorkspaceData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchStrategyCatalog.mockResolvedValue({ ok: true, strategies: [strategy] });
    mockFetchBacktestRuns.mockResolvedValue({ ok: true, runs: [] });
    mockFetchBacktestResults.mockResolvedValue({ ok: true, results: [] });
  });

  it('loads the three core research collections atomically', async () => {
    const { result } = renderHook(() => useResearchWorkspaceData());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('');
    expect(result.current.data).toEqual({ strategies: [strategy], runs: [], results: [] });
    expect(mockFetchStrategyCatalog).toHaveBeenCalledTimes(1);
    expect(mockFetchBacktestRuns).toHaveBeenCalledTimes(1);
    expect(mockFetchBacktestResults).toHaveBeenCalledTimes(1);
  });

  it('does not expose a partial snapshot when one core request fails', async () => {
    mockFetchBacktestRuns.mockRejectedValue(new Error('runs unavailable'));
    const { result } = renderHook(() => useResearchWorkspaceData());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe('runs unavailable');
  });

  it('retries the complete snapshot after a failure', async () => {
    mockFetchBacktestResults.mockRejectedValueOnce(new Error('results unavailable'));
    const { result } = renderHook(() => useResearchWorkspaceData());
    await waitFor(() => expect(result.current.error).toBe('results unavailable'));

    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe('');
    expect(result.current.data).toEqual({ strategies: [strategy], runs: [], results: [] });
    expect(mockFetchBacktestResults).toHaveBeenCalledTimes(2);
  });
});
