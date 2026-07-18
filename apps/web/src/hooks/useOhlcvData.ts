import type { OhlcvBar } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
import { fetchOhlcv } from '../app/api/controlPlane.ts';

type UseOhlcvDataResult = {
  bars: OhlcvBar[];
  loading: boolean;
  error: string | null;
  retry: () => void;
};

export function useOhlcvData(symbol: string, timeframe: string, limit = 100): UseOhlcvDataResult {
  const [bars, setBars] = useState<OhlcvBar[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!symbol) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchOhlcv(symbol, timeframe, limit)
      .then((res) => {
        if (!cancelled) {
          setBars(res.bars);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load chart data');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe, limit, retryKey]);

  return { bars, loading, error, retry: () => setRetryKey((current) => current + 1) };
}
