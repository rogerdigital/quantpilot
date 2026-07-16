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
      assert.ok(point.cash >= -0.01, `cash ${point.cash} went negative on ${point.date}`);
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

  it('uses the last close to value a holding when its current bar is missing', () => {
    const constantBar = (time: string, close: number) => ({
      time,
      open: close,
      high: close,
      low: close,
      close,
      volume: 10_000,
    });
    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-07',
      universe: ['AAPL', 'MSFT'],
      buyThreshold: 0,
      sellThreshold: -1,
      maxPositionWeight: 0.25,
      slippagePct: 0,
      commissionPct: 0,
      externalBars: {
        AAPL: [
          constantBar('2024-01-01', 100),
          constantBar('2024-01-02', 100),
          constantBar('2024-01-03', 100),
          constantBar('2024-01-04', 100),
          constantBar('2024-01-05', 100),
          constantBar('2024-01-07', 100),
        ],
        MSFT: [constantBar('2024-01-06', 200)],
      },
    });

    assert.equal(result.tradeCount, 1, 'the missing AAPL bar must not create another trade');
    assert.equal(result.equityCurve[4]?.cash, 75_000, 'AAPL should be bought on its fifth bar');
    assert.equal(
      result.equityCurve[5]?.cash,
      result.equityCurve[4]?.cash,
      'cash should not change on the date without an AAPL bar'
    );
    assert.equal(result.maxDrawdownPct, 0);
    for (const point of result.equityCurve) {
      assert.ok(Number.isFinite(point.equity), `non-finite equity on ${point.date}`);
      assert.ok(point.equity > 0, `non-positive equity on ${point.date}`);
      assert.equal(
        point.equity,
        100_000,
        `equity changed without a real price move on ${point.date}`
      );
    }
  });
});
