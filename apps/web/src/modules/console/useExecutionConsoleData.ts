import type { ExecutionPlanRecord, ExecutionRuntimeEvent } from '@shared-types/trading.ts';
import { useEffect, useRef, useState } from 'react';
import { fetchExecutionWorkbench } from '../../app/api/controlPlane.ts';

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
  const [plans, setPlans] = useState<ExecutionPlanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(!hasLoadedRef.current);
    setRefreshing(hasLoadedRef.current);
    setError('');
    fetchExecutionWorkbench()
      .then((workbenchResponse) => {
        if (!active) return;
        setRuntimeEvents(
          Array.isArray(workbenchResponse.runtimeEvents) ? workbenchResponse.runtimeEvents : []
        );
        setPlans(Array.isArray(workbenchResponse.plans) ? workbenchResponse.plans : []);
        hasLoadedRef.current = true;
      })
      .catch((nextError) => {
        if (!active) return;
        if (!hasLoadedRef.current) {
          setRuntimeEvents([]);
          setPlans([]);
        }
        setError(nextError instanceof Error ? nextError.message : 'unknown error');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    return () => {
      active = false;
    };
  }, [refreshKey, retryKey]);

  return {
    runtimeEvents,
    plans,
    loading,
    refreshing,
    error,
    retry: () => {
      setRefreshing(true);
      setRetryKey((current) => current + 1);
    },
  };
}
