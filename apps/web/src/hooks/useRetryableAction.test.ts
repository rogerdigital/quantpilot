// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRetryableAction } from './useRetryableAction.ts';

describe('useRetryableAction', () => {
  it('returns data and clears loading on success', async () => {
    const { result } = renderHook(() => useRetryableAction(() => Promise.resolve('ok')));

    let data: unknown;
    await act(async () => {
      data = await result.current.execute();
    });

    expect(data).toBe('ok');
    expect(result.current.data).toBe('ok');
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('retries on failure and eventually succeeds', async () => {
    let calls = 0;
    const { result } = renderHook(() =>
      useRetryableAction(
        async () => {
          calls++;
          if (calls < 2) throw new Error('fail');
          return 'recovered';
        },
        { maxRetries: 2, baseDelay: 1 }
      )
    );

    let data: unknown;
    await act(async () => {
      data = await result.current.execute();
    });

    expect(data).toBe('recovered');
    expect(result.current.data).toBe('recovered');
    expect(result.current.error).toBeNull();
  });

  it('sets error after exhausting retries', async () => {
    const { result } = renderHook(() =>
      useRetryableAction(
        async () => {
          throw new Error('always fails');
        },
        { maxRetries: 1, baseDelay: 1 }
      )
    );

    await act(async () => {
      try {
        await result.current.execute();
      } catch {
        // expected
      }
    });

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.loading).toBe(false);
  });

  it('does not crash or leave loading stuck on rapid double-execute', async () => {
    const fn = vi.fn(() => Promise.resolve('done'));
    const { result } = renderHook(() => useRetryableAction(fn, { maxRetries: 0 }));

    // Fire two executes back to back; both should resolve without leaving
    // loading stuck true or throwing an unhandled rejection.
    await act(async () => {
      await Promise.allSettled([result.current.execute(), result.current.execute()]);
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.data).toBe('done');
  });
});
