import type {
  BacktestResultListSnapshot,
  BacktestRunCreateSnapshot,
  BacktestRunDetailSnapshot,
  BacktestRunListSnapshot,
  BacktestRunRequest,
  StrategyCatalogDetailSnapshot,
  StrategyCatalogListSnapshot,
  StrategyCatalogSaveSnapshot,
} from '@shared-types/trading.ts';
import { API_PREFIX, assertOk, fetchJson, jsonHeaders } from '../../app/api/http.ts';

function assertArrayField<T extends Record<string, unknown>, Key extends keyof T>(
  payload: T,
  key: Key,
  label: string
) {
  if (!Array.isArray(payload[key])) throw new Error(`Invalid ${label} response`);
  return payload;
}

export async function fetchStrategyCatalog(): Promise<StrategyCatalogListSnapshot> {
  const payload = await fetchJson<StrategyCatalogListSnapshot>(`${API_PREFIX}/strategy/catalog`);
  return assertArrayField(payload, 'strategies', 'strategy catalog');
}

export async function fetchBacktestRuns(): Promise<BacktestRunListSnapshot> {
  const payload = await fetchJson<BacktestRunListSnapshot>(`${API_PREFIX}/backtest/runs`);
  return assertArrayField(payload, 'runs', 'backtest runs');
}

export async function fetchBacktestResults(): Promise<BacktestResultListSnapshot> {
  const payload = await fetchJson<BacktestResultListSnapshot>(`${API_PREFIX}/backtest/results`);
  return assertArrayField(payload, 'results', 'backtest results');
}

export async function queueBacktestRun(
  payload: BacktestRunRequest
): Promise<BacktestRunCreateSnapshot> {
  const response = await fetch(`${API_PREFIX}/backtest/runs`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  });
  await assertOk(response);
  return response.json();
}

export async function fetchStrategyCatalogItem(
  strategyId: string
): Promise<StrategyCatalogDetailSnapshot> {
  return fetchJson<StrategyCatalogDetailSnapshot>(`${API_PREFIX}/strategy/catalog/${strategyId}`);
}

export async function fetchBacktestRunItem(runId: string): Promise<BacktestRunDetailSnapshot> {
  return fetchJson<BacktestRunDetailSnapshot>(`${API_PREFIX}/backtest/runs/${runId}`);
}

export async function saveStrategyCatalogItem(
  payload: Record<string, unknown>
): Promise<StrategyCatalogSaveSnapshot> {
  const response = await fetch(`${API_PREFIX}/strategy/catalog`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  });
  await assertOk(response);
  return response.json();
}
