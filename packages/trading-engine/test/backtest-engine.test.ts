import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runBacktestEngine } from '../src/backtest/engine.ts';

// Regression tests for the buy-side cost accounting fix: commission must be
// recomputed on the actual filled qty, cost must not exceed cash, and cash
// must never go negative. These run the full engine and assert invariants on
// the equity curve.

const baseConfig = {
  strategyId: 'test-strategy',
  runId: 'test-run',
  startDate: '2024-01-01',
  endDate: '2024-06-30',
  initialCapital: 100_000,
  universe: ['AAPL', 'MSFT', 'GOOG'],
  buyThreshold: 74,
  sellThreshold: 38,
  maxPositionWeight: 0.24,
  slippagePct: 0.001,
  commissionPct: 0.001,
};

describe('runBacktestEngine invariants', () => {
  it('cash never goes negative across the equity curve', () => {
    const result = runBacktestEngine(baseConfig);
    for (const point of result.equityCurve) {
      assert.ok(
        point.cash >= -0.01,
        `cash ${point.cash} went negative on ${point.date}`
      );
    }
  });

  it('produces a finite, complete equity curve', () => {
    const result = runBacktestEngine(baseConfig);
    assert.ok(result.equityCurve.length > 0, 'equity curve should not be empty');
    for (const point of result.equityCurve) {
      assert.ok(Number.isFinite(point.equity), `non-finite equity on ${point.date}`);
      assert.ok(Number.isFinite(point.cash), `non-finite cash on ${point.date}`);
    }
  });

  it('all returned metrics are finite numbers', () => {
    const result = runBacktestEngine(baseConfig);
    assert.ok(Number.isFinite(result.annualizedReturnPct));
    assert.ok(Number.isFinite(result.maxDrawdownPct));
    assert.ok(Number.isFinite(result.sharpe));
    assert.ok(Number.isFinite(result.winRatePct));
    assert.ok(Number.isFinite(result.turnoverPct));
    assert.ok(Number.isFinite(result.tradeCount));
  });

  it('with high commission, cash still never goes negative', () => {
    // Stress the cost guard: a high per-share commission makes it more likely
    // that cost > cash if the guard is missing.
    const result = runBacktestEngine({
      ...baseConfig,
      commissionPct: 0.01,
      commissionModel: { model: 'per_share', perShareAmount: 0.05 },
    });
    for (const point of result.equityCurve) {
      assert.ok(point.cash >= -0.01, `cash ${point.cash} went negative on ${point.date}`);
    }
  });
});
