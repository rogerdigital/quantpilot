import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiResponseError, fetchJson } from './http.ts';

describe('fetchJson', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects an HTML success response instead of treating the SPA shell as API JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><title>quantpilot</title>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      )
    );

    await expect(fetchJson('/api/v1/health')).rejects.toEqual(
      new ApiResponseError('API returned a non-JSON response.', 200)
    );
  });
});
