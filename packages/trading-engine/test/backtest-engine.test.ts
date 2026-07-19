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

  it('uses a close only for the next-day signal and fills at the next open', () => {
    const closes = [50, 50, 50, 50, 80, 100, 128];
    const opens = [50, 50, 50, 50, 80, 100, 128];
    const bars = closes.map((close, index) => ({
      time: `2024-01-0${index + 1}`,
      open: opens[index]!,
      high: Math.max(opens[index]!, close),
      low: Math.min(opens[index]!, close),
      close,
      volume: 10_000,
    }));

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-07',
      universe: ['TEST'],
      buyThreshold: 55,
      sellThreshold: -1,
      maxPositionWeight: 0.25,
      slippagePct: 0,
      commissionPct: 0,
      externalBars: { TEST: bars },
    });

    assert.equal(
      result.equityCurve[5]?.cash,
      100_000,
      'the spike close must not trade the same day'
    );
    assert.equal(
      result.equityCurve[6]?.cash,
      75_040,
      'the first fill must use the next open of 128'
    );
    assert.equal(result.tradeCount, 1);
  });

  it('sizes same-day buys from a portfolio value that includes earlier fills', () => {
    const bars = [1, 2, 3, 4, 5, 6].map((day) => ({
      time: `2024-01-0${day}`,
      open: 100,
      high: day === 6 ? 120 : 100,
      low: 100,
      close: day === 6 ? 120 : 100,
      volume: 10_000,
    }));

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-06',
      universe: ['AAA', 'BBB'],
      buyThreshold: 0,
      sellThreshold: -1,
      maxPositionWeight: 0.25,
      slippagePct: 0,
      commissionPct: 0,
      externalBars: { AAA: bars, BBB: bars },
    });

    assert.equal(result.equityCurve[4]?.cash, 100_000, 'five closes are required before trading');
    assert.equal(result.equityCurve[5]?.cash, 50_000, 'both symbols should receive a 25% target');
    assert.equal(result.tradeCount, 2);
  });

  it('fills the largest affordable quantity with volume slippage', () => {
    const initialCapital = 100_000 / 0.95;
    const bars = [1, 2, 3, 4, 5, 6].map((day) => ({
      time: `2024-01-0${day}`,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 100,
    }));

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-06',
      initialCapital,
      universe: ['VOLUME'],
      buyThreshold: 0,
      sellThreshold: -1,
      maxPositionWeight: 1,
      slippagePct: 0,
      commissionPct: 0,
      slippageModel: { model: 'volume', volumeImpact: 0.1 },
      externalBars: { VOLUME: bars },
    });

    const expectedCash = initialCapital - 618 * 161.8;
    assert.ok(
      Math.abs(result.equityCurve.at(-1)!.cash - expectedCash) < 0.001,
      '618 shares are affordable while 619 shares exceed the 100,000 budget'
    );
  });

  it('fills the largest affordable quantity across a tiered commission boundary', () => {
    const budget = 1_000_820.5;
    const initialCapital = budget / 0.95;
    const bars = [1, 2, 3, 4, 5, 6].map((day) => ({
      time: `2024-01-0${day}`,
      open: 1,
      high: 1,
      low: 1,
      close: 1,
      volume: 10_000_000,
    }));

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-06',
      initialCapital,
      universe: ['TIERED'],
      buyThreshold: 0,
      sellThreshold: -1,
      maxPositionWeight: 1,
      slippagePct: 0,
      commissionPct: 0,
      commissionModel: { model: 'tiered' },
      externalBars: { TIERED: bars },
    });

    const expectedCost = 1_000_000 + 820;
    assert.ok(Math.abs(result.equityCurve.at(-1)!.cash - (initialCapital - expectedCost)) < 0.001);
    assert.equal(result.tradeCount, 1);
  });

  it('produces identical results when mixed same-day orders have reversed universe order', () => {
    const barsFromCloses = (closes: number[]) =>
      closes.map((close, index) => {
        const open = index >= 5 ? 100 : close;
        return {
          time: `2024-01-0${index + 1}`,
          open,
          high: Math.max(open, close),
          low: Math.min(open, close),
          close,
          volume: 10_000,
        };
      });
    const externalBars = {
      SELL: barsFromCloses([40, 40, 40, 50, 50, 40, 100]),
      BUY: barsFromCloses([40, 40, 40, 70, 60, 60, 100]),
    };
    const config = {
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-07',
      initialCapital: 20_000,
      buyThreshold: 60,
      sellThreshold: 40,
      maxPositionWeight: 0.95,
      slippagePct: 0,
      commissionPct: 0,
      externalBars,
    };

    const sellFirst = runBacktestEngine({ ...config, universe: ['SELL', 'BUY'] });
    const buyFirst = runBacktestEngine({ ...config, universe: ['BUY', 'SELL'] });

    assert.equal(sellFirst.tradeCount, 3, 'the scenario should buy, then sell and buy');
    assert.equal(buyFirst.tradeCount, 3, 'reversing the universe should preserve all intents');
    assert.deepEqual(buyFirst, sellFirst);
  });

  it('includes buy commission in realized round-trip pnl', () => {
    const closes = [40, 40, 40, 50, 50, 40, 101];
    const bars = closes.map((close, index) => {
      const open = index === 5 ? 100 : index === 6 ? 101 : close;
      return {
        time: `2024-01-0${index + 1}`,
        open,
        high: Math.max(open, close),
        low: Math.min(open, close),
        close,
        volume: 10_000,
      };
    });

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-07',
      universe: ['ROUNDTRIP'],
      buyThreshold: 60,
      sellThreshold: 40,
      maxPositionWeight: 0.25,
      slippagePct: 0,
      commissionPct: 0,
      commissionModel: { model: 'fixed', fixedAmount: 100 },
      externalBars: { ROUNDTRIP: bars },
    });

    assert.equal(result.tradeCount, 2);
    assert.equal(result.winRatePct, 0, 'the gross gain is smaller than two-sided commissions');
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
      endDate: '2024-01-08',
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
          constantBar('2024-01-06', 100),
          constantBar('2024-01-08', 100),
        ],
        MSFT: [constantBar('2024-01-07', 200)],
      },
    });

    assert.equal(result.tradeCount, 1, 'the missing AAPL bar must not create another trade');
    assert.equal(result.equityCurve[5]?.cash, 75_000, 'AAPL should be bought after five closes');
    assert.equal(
      result.equityCurve[6]?.cash,
      result.equityCurve[5]?.cash,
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

  it('rejects invalid external OHLCV values with symbol and date context', () => {
    const validBar = {
      time: '2024-01-01',
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 10_000,
    };
    const invalidValues = [
      ['open', Number.NaN],
      ['high', Number.POSITIVE_INFINITY],
      ['low', 0],
      ['close', -1],
      ['volume', -1],
      ['volume', Number.NaN],
    ] as const;

    for (const [field, value] of invalidValues) {
      assert.throws(
        () =>
          runBacktestEngine({
            ...baseConfig,
            universe: ['INVALID'],
            externalBars: { INVALID: [{ ...validBar, [field]: value }] },
          }),
        (error: unknown) =>
          error instanceof RangeError &&
          error.message.includes('INVALID') &&
          error.message.includes('2024-01-01') &&
          error.message.includes(field)
      );
    }
  });

  it('rejects duplicate external bar dates instead of silently overwriting them', () => {
    const bar = {
      time: '2024-01-01',
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 10_000,
    };

    assert.throws(
      () =>
        runBacktestEngine({
          ...baseConfig,
          universe: ['DUPLICATE'],
          externalBars: { DUPLICATE: [bar, { ...bar, close: 101 }] },
        }),
      (error: unknown) =>
        error instanceof RangeError &&
        error.message.includes('DUPLICATE') &&
        error.message.includes('2024-01-01') &&
        error.message.includes('duplicate')
    );
  });

  it('carries the last adjusted close across a trailing data gap', () => {
    const adjustedBars = [1, 2, 3, 4, 5, 6].map((day) => ({
      time: `2024-01-0${day}`,
      open: 100,
      high: day === 6 ? 110 : 100,
      low: 100,
      close: day === 6 ? 110 : 100,
      volume: 10_000,
    }));
    const calendarBars = [7, 8].map((day) => ({
      time: `2024-01-0${day}`,
      open: 50,
      high: 50,
      low: 50,
      close: 50,
      volume: 10_000,
    }));

    const result = runBacktestEngine({
      ...baseConfig,
      startDate: '2024-01-01',
      endDate: '2024-01-08',
      universe: ['ADJUSTED', 'CALENDAR'],
      buyThreshold: 0,
      sellThreshold: -1,
      maxPositionWeight: 0.25,
      slippagePct: 0,
      commissionPct: 0,
      externalBars: { ADJUSTED: adjustedBars, CALENDAR: calendarBars },
    });

    assert.equal(result.equityCurve[5]?.equity, 102_500);
    assert.equal(result.equityCurve[6]?.equity, 102_500);
    assert.equal(result.equityCurve[7]?.equity, 102_500);
  });
});
