import { type CommissionConfig, calcCommission } from './commission.js';
import { generateHistoricalOhlcv } from './data.js';
import {
  calcAnnualizedReturn,
  calcDailyReturns,
  calcMaxDrawdown,
  calcSharpe,
  calcTurnover,
  calcWinRate,
} from './metrics.js';
import { calcSlippage, type SlippageConfig } from './slippage.js';
import type {
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  DailyEquityPoint,
  OhlcvBar,
} from './types.js';

type Holding = {
  qty: number;
  avgCost: number;
};

type SellIntent = {
  symbol: string;
  bar: OhlcvBar;
};

type BuyIntent = {
  symbol: string;
  bar: OhlcvBar;
  desiredValue: number;
};

function calculatePortfolioValue(
  cash: number,
  holdings: Map<string, Holding>,
  prices: Map<string, number>
): number {
  let value = cash;
  for (const [symbol, holding] of holdings) {
    const price = prices.get(symbol);
    if (price !== undefined) value += holding.qty * price;
  }
  return value;
}

function calculateBuyFill(
  price: number,
  volume: number,
  budget: number,
  availableCash: number,
  slippageConfig: SlippageConfig,
  commissionConfig: CommissionConfig
): { qty: number; execPrice: number; commission: number; cost: number } | undefined {
  if (price <= 0 || budget <= 0 || availableCash <= 0) return undefined;

  let low = 1;
  let high = Math.floor(budget / price);
  let bestFill: { qty: number; execPrice: number; commission: number; cost: number } | undefined;

  while (low <= high) {
    const qty = Math.floor((low + high) / 2);
    const { executionPrice: execPrice } = calcSlippage(
      { price, quantity: qty, side: 'buy', volume },
      slippageConfig
    );
    const commission = calcCommission(
      { quantity: qty, price: execPrice, side: 'buy' },
      commissionConfig
    ).commission;
    const cost = qty * execPrice + commission;
    if (cost <= budget && cost <= availableCash) {
      bestFill = { qty, execPrice, commission, cost };
      low = qty + 1;
    } else {
      high = qty - 1;
    }
  }

  return bestFill;
}

/**
 * Inline scoring: mirrors scoreStock() logic without mutating external state.
 * Returns score (0-100) and signal ('BUY' | 'HOLD' | 'SELL').
 */
function scoreFromHistory(
  history: number[],
  drift: number,
  volatilityParam: number,
  buyThreshold: number,
  sellThreshold: number
): { score: number; signal: 'BUY' | 'HOLD' | 'SELL' } {
  if (history.length < 5) return { score: 50, signal: 'HOLD' };
  const last = history.at(-1)!;
  const prev = history.at(-2) ?? last;
  const short = history.slice(-5).reduce((s, v) => s + v, 0) / 5;
  const long = history.slice(-18).reduce((s, v) => s + v, 0) / Math.min(18, history.length);
  const momentum = (last / history[Math.max(history.length - 8, 0)] - 1) * 100;
  const intraday = (last / prev - 1) * 100;
  const volatility = Math.abs(intraday) * 8 + volatilityParam * 6;
  const trend = (short / long - 1) * 100;
  const rawScore = 52 + trend * 8 + momentum * 1.6 - volatility * 0.7 + drift * 28;
  const score = Math.max(0, Math.min(100, rawScore));
  const signal = score >= buyThreshold ? 'BUY' : score <= sellThreshold ? 'SELL' : 'HOLD';
  return { score, signal };
}

type SymbolState = {
  symbol: string;
  drift: number;
  volatilityParam: number;
  bars: Map<string, OhlcvBar>;
  tradingDates: string[];
  history: number[];
};

function validateExternalBars(symbol: string, bars: OhlcvBar[]): void {
  const dates = new Set<string>();

  for (const bar of bars) {
    const date = typeof bar?.time === 'string' && bar.time.length > 0 ? bar.time : '<unknown>';
    if (date === '<unknown>') {
      throw new RangeError(`Invalid external bar for ${symbol} at ${date}: time must be non-empty`);
    }
    if (dates.has(date)) {
      throw new RangeError(`Invalid external bar for ${symbol} at ${date}: duplicate time`);
    }
    dates.add(date);

    for (const field of ['open', 'high', 'low', 'close'] as const) {
      if (!Number.isFinite(bar[field]) || bar[field] <= 0) {
        throw new RangeError(
          `Invalid external bar for ${symbol} at ${date}: ${field} must be finite and positive`
        );
      }
    }
    if (!Number.isFinite(bar.volume) || bar.volume < 0) {
      throw new RangeError(
        `Invalid external bar for ${symbol} at ${date}: volume must be finite and non-negative`
      );
    }
  }
}

export function runBacktestEngine(config: BacktestConfig): BacktestResult {
  const {
    strategyId: _strategyId,
    runId: _runId,
    startDate,
    endDate,
    initialCapital,
    universe,
    buyThreshold,
    sellThreshold,
    maxPositionWeight,
    slippagePct,
    commissionPct,
  } = config;

  // Build slippage and commission configs
  const slippageConfig: SlippageConfig = config.slippageModel
    ? { ...config.slippageModel }
    : { model: 'fixed', fixedPct: slippagePct };

  const commissionConfig: CommissionConfig = config.commissionModel
    ? { ...config.commissionModel }
    : { model: 'percentage', percentage: commissionPct };

  // Build per-symbol OHLCV maps
  const symbolStates: SymbolState[] = universe.map((symbol) => {
    // Use external bars if provided (from Alpaca), otherwise generate synthetic data
    const externalBars = config.externalBars?.[symbol];
    if (externalBars) validateExternalBars(symbol, externalBars);
    const rawBars: OhlcvBar[] = externalBars ?? generateHistoricalOhlcv(symbol, startDate, endDate);
    const bars = new Map(rawBars.map((b) => [b.time, b]));
    const tradingDates = rawBars.map((b) => b.time);

    // Approximate drift/volatility from STOCK_UNIVERSE constants via name match
    const driftMap: Record<string, { drift: number; volatility: number }> = {
      AAPL: { drift: 0.12, volatility: 1.5 },
      MSFT: { drift: 0.11, volatility: 1.2 },
      NVDA: { drift: 0.18, volatility: 2.7 },
      AMZN: { drift: 0.13, volatility: 1.8 },
      META: { drift: 0.14, volatility: 2.1 },
      GOOGL: { drift: 0.1, volatility: 1.5 },
      TSLA: { drift: 0.09, volatility: 3.2 },
      JPM: { drift: 0.08, volatility: 1.1 },
      UNH: { drift: 0.08, volatility: 1.3 },
      XOM: { drift: 0.05, volatility: 1.1 },
    };
    const params = driftMap[symbol] ?? { drift: 0.08, volatility: 1.5 };

    return {
      symbol,
      drift: params.drift,
      volatilityParam: params.volatility,
      bars,
      tradingDates,
      history: [] as number[],
    };
  });

  // Collect all unique trading dates across all symbols, sorted
  const allDatesSet = new Set<string>();
  for (const s of symbolStates) {
    for (const d of s.tradingDates) {
      allDatesSet.add(d);
    }
  }
  const allDates = [...allDatesSet].sort();

  let cash = initialCapital;
  const holdings: Map<string, Holding> = new Map();
  const equityCurve: DailyEquityPoint[] = [];
  const trades: BacktestTrade[] = [];
  const lastCloseBySymbol: Map<string, number> = new Map();

  for (const date of allDates) {
    const currentBars = new Map<string, OhlcvBar>();
    const openingPrices = new Map(lastCloseBySymbol);
    for (const ss of symbolStates) {
      const bar = ss.bars.get(date);
      if (bar) {
        currentBars.set(ss.symbol, bar);
        openingPrices.set(ss.symbol, bar.open);
      }
    }

    const openingPortfolioValue = calculatePortfolioValue(cash, holdings, openingPrices);
    const sellIntents: SellIntent[] = [];
    const buyIntents: BuyIntent[] = [];

    // Generate all intents from prior closes and the immutable opening snapshot.
    for (const ss of symbolStates) {
      if (ss.history.length < 5) continue;

      const bar = currentBars.get(ss.symbol);
      if (!bar) continue;

      const { signal } = scoreFromHistory(
        ss.history,
        ss.drift,
        ss.volatilityParam,
        buyThreshold,
        sellThreshold
      );

      const currentPrice = bar.open;
      const holding = holdings.get(ss.symbol);
      const currentPositionValue = holding ? holding.qty * currentPrice : 0;
      const currentWeight =
        openingPortfolioValue > 0 ? currentPositionValue / openingPortfolioValue : 0;

      if (signal === 'BUY' && currentWeight < maxPositionWeight * 0.85) {
        const targetValue = openingPortfolioValue * maxPositionWeight;
        const desiredValue = targetValue - currentPositionValue;
        if (desiredValue > 100) buyIntents.push({ symbol: ss.symbol, bar, desiredValue });
      } else if (signal === 'SELL' && holding && holding.qty > 0) {
        sellIntents.push({ symbol: ss.symbol, bar });
      }
    }

    const bySymbol = <T extends { symbol: string }>(left: T, right: T) =>
      left.symbol < right.symbol ? -1 : left.symbol > right.symbol ? 1 : 0;

    for (const intent of sellIntents.sort(bySymbol)) {
      const holding = holdings.get(intent.symbol);
      if (!holding) continue;

      const sellQty = Math.floor(holding.qty * 0.5);
      if (sellQty <= 0) continue;

      const { executionPrice: execPrice } = calcSlippage(
        {
          price: intent.bar.open,
          quantity: sellQty,
          side: 'sell',
          volume: intent.bar.volume,
        },
        slippageConfig
      );
      const commission = calcCommission(
        { quantity: sellQty, price: execPrice, side: 'sell' },
        commissionConfig
      ).commission;
      const proceeds = sellQty * execPrice - commission;
      if (cash + proceeds < 0) continue;

      const pnl = proceeds - sellQty * holding.avgCost;
      cash += proceeds;
      holding.qty -= sellQty;
      if (holding.qty <= 0) holdings.delete(intent.symbol);
      trades.push({
        date,
        symbol: intent.symbol,
        side: 'sell',
        qty: sellQty,
        price: execPrice,
        pnl,
      });
    }

    const totalDesiredValue = buyIntents.reduce((sum, intent) => sum + intent.desiredValue, 0);
    const availableBuyCash = cash * 0.95;
    const allocationScale =
      totalDesiredValue > availableBuyCash ? availableBuyCash / totalDesiredValue : 1;

    for (const intent of buyIntents.sort(bySymbol)) {
      const budget = intent.desiredValue * allocationScale;
      if (budget <= 100) continue;

      const fill = calculateBuyFill(
        intent.bar.open,
        intent.bar.volume,
        budget,
        cash,
        slippageConfig,
        commissionConfig
      );
      if (!fill || fill.cost > cash) continue;

      cash -= fill.cost;
      const existing = holdings.get(intent.symbol);
      if (existing) {
        const totalQty = existing.qty + fill.qty;
        const totalCost =
          existing.qty * existing.avgCost + fill.qty * fill.execPrice + fill.commission;
        existing.avgCost = totalCost / totalQty;
        existing.qty = totalQty;
      } else {
        holdings.set(intent.symbol, {
          qty: fill.qty,
          avgCost: (fill.qty * fill.execPrice + fill.commission) / fill.qty,
        });
      }
      trades.push({
        date,
        symbol: intent.symbol,
        side: 'buy',
        qty: fill.qty,
        price: fill.execPrice,
        pnl: 0,
      });
    }

    // Today's closes become available only after all today's trades.
    for (const ss of symbolStates) {
      const bar = currentBars.get(ss.symbol);
      if (bar) {
        ss.history.push(bar.close);
        lastCloseBySymbol.set(ss.symbol, bar.close);
      }
    }

    const equity = calculatePortfolioValue(cash, holdings, lastCloseBySymbol);
    equityCurve.push({ date, equity, cash });
  }

  // Calculate metrics
  const tradingDays = equityCurve.length;
  const startEquity = equityCurve[0]?.equity ?? initialCapital;
  const endEquity = equityCurve.at(-1)?.equity ?? initialCapital;

  const dailyReturns = calcDailyReturns(equityCurve);
  const sharpe = calcSharpe(dailyReturns);
  const maxDrawdownPct = calcMaxDrawdown(equityCurve);
  const annualizedReturnPct = calcAnnualizedReturn(startEquity, endEquity, tradingDays);
  const winRatePct = calcWinRate(trades);
  const turnoverPct = calcTurnover(trades, initialCapital, tradingDays);

  const status = maxDrawdownPct > 10 || sharpe < 1 ? 'needs_review' : 'completed';

  return {
    status,
    annualizedReturnPct: parseFloat(annualizedReturnPct.toFixed(2)),
    maxDrawdownPct: parseFloat(maxDrawdownPct.toFixed(2)),
    sharpe: parseFloat(sharpe.toFixed(3)),
    winRatePct: parseFloat(winRatePct.toFixed(1)),
    turnoverPct: parseFloat(turnoverPct.toFixed(1)),
    equityCurve,
    tradeCount: trades.length,
  };
}
