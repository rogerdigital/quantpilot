import type { ExecutionRuntimeEvent } from '@shared-types/trading.ts';
import { useEffect, useRef, useState } from 'react';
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
  const [retryKey, setRetryKey] = useState(0);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(!hasLoadedRef.current);
    setError('');
    fetchExecutionRuntime()
      .then((response) => {
        if (!active) return;
        setRuntimeEvents(Array.isArray(response.events) ? response.events : []);
        hasLoadedRef.current = true;
      })
      .catch((nextError) => {
        if (!active) return;
        setRuntimeEvents([]);
        hasLoadedRef.current = false;
        setError(nextError instanceof Error ? nextError.message : 'unknown error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey, retryKey]);

  return {
    runtimeEvents,
    loading,
    error,
    retry: () => setRetryKey((current) => current + 1),
  };
}
