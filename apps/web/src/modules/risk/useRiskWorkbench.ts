import type { RiskWorkbenchResponse } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
import { fetchRiskWorkbench } from '../../app/api/controlPlane.ts';

export function useRiskWorkbench(refreshKey?: string | number) {
  const [data, setData] = useState<RiskWorkbenchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setData(null);
    setLoading(true);
    setError('');

    fetchRiskWorkbench({ hours: 168, limit: 8 })
      .then((payload) => {
        if (!active) return;
        setData(payload);
      })
      .catch((nextError) => {
        if (!active) return;
        setData(null);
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
  }, [refreshKey]);

  return { data, loading, error };
}
