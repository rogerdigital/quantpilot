import type { ExecutionRuntimeEvent } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
import { fetchExecutionRuntime } from '../../app/api/controlPlane.ts';

export type OperatorActionItem = {
  id: string;
  type: string;
  symbol: string;
  detail: string;
  actor: string;
  title: string;
  level: string;
  createdAt: string;
};

export function useExecutionConsoleData(refreshKey?: string | number) {
  const [runtimeEvents, setRuntimeEvents] = useState<ExecutionRuntimeEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchExecutionRuntime()
      .then((response) => {
        if (!active) return;
        setRuntimeEvents(Array.isArray(response.events) ? response.events : []);
      })
      .catch((nextError) => {
        if (!active) return;
        setRuntimeEvents([]);
        setError(nextError instanceof Error ? nextError.message : 'unknown error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  return { runtimeEvents, loading, error };
}
