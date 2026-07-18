import type { RiskWorkbenchResponse } from '@shared-types/trading.ts';
import { useEffect, useRef, useState } from 'react';
import { fetchRiskWorkbench } from '../../app/api/controlPlane.ts';

export function useRiskWorkbench(refreshKey?: string | number) {
  const [data, setData] = useState<RiskWorkbenchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const hasDataRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(!hasDataRef.current);
    setError('');

    fetchRiskWorkbench({ hours: 168, limit: 8 })
      .then((payload) => {
        if (!active) return;
        setData(payload);
        hasDataRef.current = true;
      })
      .catch((nextError) => {
        if (!active) return;
        setData(null);
        hasDataRef.current = false;
        setError(nextError instanceof Error ? nextError.message : 'unknown error');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [refreshKey, retryKey]);

  return { data, loading, error, retry: () => setRetryKey((current) => current + 1) };
}
