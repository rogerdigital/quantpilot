import type { ResearchCoreSnapshot } from '@shared-types/trading.ts';
import { useEffect, useState } from 'react';
import {
  fetchBacktestResults,
  fetchBacktestRuns,
  fetchStrategyCatalog,
} from './research.service.ts';

type ResearchWorkspaceDataState = {
  data: ResearchCoreSnapshot | null;
  loading: boolean;
  error: string;
};

export function useResearchWorkspaceData(options?: { refreshKey?: string | number }) {
  const refreshKey = options?.refreshKey;
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<ResearchWorkspaceDataState>({
    data: null,
    loading: true,
    error: '',
  });

  useEffect(() => {
    let active = true;
    setState({ data: null, loading: true, error: '' });

    Promise.all([fetchStrategyCatalog(), fetchBacktestRuns(), fetchBacktestResults()])
      .then(([catalog, runs, results]) => {
        if (!active) return;
        setState({
          data: {
            strategies: catalog.strategies,
            runs: runs.runs,
            results: results.results,
          },
          loading: false,
          error: '',
        });
      })
      .catch((requestError) => {
        if (!active) return;
        setState({
          data: null,
          loading: false,
          error: requestError instanceof Error ? requestError.message : 'unknown error',
        });
      });

    return () => {
      active = false;
    };
  }, [refreshKey, retryKey]);

  return {
    ...state,
    retry: () => setRetryKey((current) => current + 1),
  };
}
