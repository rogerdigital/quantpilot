import { useRef, useState } from 'react';
import { CandlestickChart } from '../../components/charts/CandlestickChart.tsx';
import { AsyncState, PriceFlash, SignalAlert } from '../../components/common/index.ts';
import { SectionHeader, TabPanel } from '../../components/layout/ConsoleChrome.tsx';
import { useOhlcvData } from '../../hooks/useOhlcvData.ts';
import { copy, useLocale } from '../../modules/console/console.i18n.tsx';
import {
  fmtCurrency,
  fmtDateTime,
  fmtPct,
  formatAsyncError,
  translateOrderStatus,
  translateSide,
  translateSignal,
} from '../../modules/console/console.utils.ts';
import { submitTerminalOrder } from '../../modules/console/trading.service.ts';
import { useTradingSystem } from '../../store/trading-system/TradingSystemProvider.tsx';
import {
  blotterBody,
  blotterPanel,
  chartBody,
  chartDecisionItem,
  chartDecisionStrip,
  chartDecisionValue,
  chartFrame,
  chartPanel,
  chartPanelHead,
  chartSignalCard,
  chartSignalStrip,
  chartTimeframeBtn,
  chartTimeframeBtnActive,
  chartToolbar,
  compactSymbolPicker,
  compactSymbolSelect,
  orderTypeTab,
  orderTypeTabActive,
  orderTypeTabs,
  tradeBtnRow,
  tradeBuyBtn,
  tradeBuyBtnDisabled,
  tradeInfoRow,
  tradeInput,
  tradeInputGroup,
  tradeInputLabel,
  tradePanel,
  tradePanelTitle,
  tradeSection,
  tradeSellBtn,
  tradeSellBtnDisabled,
  tradingGrid,
  tradingHeaderChange,
  tradingHeaderPrice,
  tradingShell,
  watchlistHead,
  watchlistItem,
  watchlistItemActive,
  watchlistList,
  watchlistPanel,
} from './TradingPage.css.ts';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1D'] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

type OrderType = 'limit' | 'market' | 'stop';

export function TradingPage() {
  const { state } = useTradingSystem();
  const { locale } = useLocale();

  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    () => state.stockStates[0]?.symbol ?? ''
  );
  const [timeframe, setTimeframe] = useState<Timeframe>('1D');
  const [orderType, setOrderType] = useState<OrderType>('limit');
  const [limitPrice, setLimitPrice] = useState('');
  const [qty, setQty] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Synchronous re-entry guard. isSubmitting is async state, so a rapid second
  // click (e.g. BUY then SELL) would both pass the disabled check before the
  // first setState flushed, submitting two execution plans concurrently.
  const submittingRef = useRef(false);
  const [submitFeedback, setSubmitFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  const selectedStock = state.stockStates.find((s) => s.symbol === selectedSymbol);
  const priceChange = selectedStock
    ? ((selectedStock.price - selectedStock.prevClose) / selectedStock.prevClose) * 100
    : 0;
  const changeTone = priceChange > 0 ? 'up' : priceChange < 0 ? 'down' : 'neutral';
  const signalTone =
    selectedStock?.signal === 'BUY'
      ? 'var(--buy)'
      : selectedStock?.signal === 'SELL'
        ? 'var(--sell)'
        : 'var(--hold)';
  const riskPrecheck =
    state.riskLevel === 'NORMAL'
      ? locale === 'zh'
        ? '可提交审批'
        : 'Ready for review'
      : locale === 'zh'
        ? '需风控复核'
        : 'Needs risk review';

  const buyCount = state.stockStates.filter((s) => s.signal === 'BUY').length;
  const holdCount = state.stockStates.filter((s) => s.signal === 'HOLD').length;
  const sellCount = state.stockStates.filter((s) => s.signal === 'SELL').length;

  const {
    bars: ohlcvData,
    loading: ohlcvLoading,
    error: ohlcvError,
    retry: retryOhlcv,
  } = useOhlcvData(selectedSymbol, timeframe);

  const allOrders = [
    ...state.accounts.live.orders.map((o) => ({ ...o, account: 'live' as const })),
    ...state.accounts.paper.orders.map((o) => ({ ...o, account: 'paper' as const })),
  ]
    .slice()
    .sort(
      (a, b) =>
        new Date(b.updatedAt || b.submittedAt || 0).getTime() -
        new Date(a.updatedAt || a.submittedAt || 0).getTime()
    )
    .slice(0, 20);

  const allPositions = [
    ...Object.entries(state.accounts.live.holdings).map(([symbol, h]) => ({
      symbol,
      ...h,
      account: 'live' as const,
    })),
    ...Object.entries(state.accounts.paper.holdings).map(([symbol, h]) => ({
      symbol,
      ...h,
      account: 'paper' as const,
    })),
  ];

  const orderTypeLabel: Record<OrderType, string> = {
    limit: locale === 'zh' ? '限价' : 'LIMIT',
    market: locale === 'zh' ? '市价' : 'MARKET',
    stop: locale === 'zh' ? '止损' : 'STOP',
  };

  async function handleSubmitOrder(side: 'buy' | 'sell') {
    if (submittingRef.current) return;
    const parsedQty = Number(qty);
    const parsedPrice = limitPrice ? Number(limitPrice) : undefined;

    if (!parsedQty || parsedQty <= 0) {
      setSubmitFeedback({
        ok: false,
        message: locale === 'zh' ? '请输入有效数量' : 'Please enter a valid quantity',
      });
      return;
    }
    if ((orderType === 'limit' || orderType === 'stop') && (!parsedPrice || parsedPrice <= 0)) {
      setSubmitFeedback({
        ok: false,
        message: locale === 'zh' ? '请输入有效价格' : 'Please enter a valid price',
      });
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitFeedback(null);

    try {
      const result = await submitTerminalOrder({
        symbol: selectedSymbol,
        side,
        orderType,
        qty: parsedQty,
        price: parsedPrice,
        source: 'trading-terminal',
      });

      if (result.ok) {
        const planReference = result.planId || result.handoffId;
        const msg =
          locale === 'zh'
            ? `执行计划已创建 (${planReference?.slice(-8)})，请在执行台审批`
            : `Execution plan created (${planReference?.slice(-8)}), review in Execution tab`;
        setSubmitFeedback({ ok: true, message: msg });
        setQty('');
        setLimitPrice('');
      } else {
        setSubmitFeedback({
          ok: false,
          message: result.message || (locale === 'zh' ? '提交失败' : 'Submission failed'),
        });
      }
    } catch (error) {
      setSubmitFeedback({
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : locale === 'zh'
              ? '提交失败，请重试'
              : 'Submission failed. Please retry.',
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <div className={tradingShell}>
      <SectionHeader routeKey="trading" />

      {/* Three-column grid */}
      <div className={tradingGrid}>
        {/* Watchlist */}
        <aside className={watchlistPanel}>
          <div className={watchlistHead}>{locale === 'zh' ? '监控列表' : 'Watchlist'}</div>
          <div className={watchlistList}>
            {state.stockStates.length === 0 ? (
              <AsyncState
                kind="empty"
                message={locale === 'zh' ? '监控列表中没有标的。' : 'No symbols in the watchlist.'}
                locale={locale}
                compact
              />
            ) : (
              state.stockStates.map((stock) => {
                const chg = ((stock.price - stock.prevClose) / stock.prevClose) * 100;
                const isActive = stock.symbol === selectedSymbol;
                return (
                  <div
                    key={stock.symbol}
                    className={`${watchlistItem}${isActive ? ` ${watchlistItemActive}` : ''}`}
                    onClick={() => setSelectedSymbol(stock.symbol)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      setSelectedSymbol(stock.symbol);
                    }}
                  >
                    <div>
                      <div className="wl-symbol">{stock.symbol}</div>
                      <div className="wl-name">{stock.name}</div>
                    </div>
                    <div>
                      <div className="wl-price">
                        <PriceFlash value={stock.price} precision={2} />
                      </div>
                      <div
                        className="wl-change"
                        style={{ color: chg >= 0 ? 'var(--buy)' : 'var(--sell)' }}
                      >
                        {chg >= 0 ? '+' : ''}
                        {chg.toFixed(2)}%
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Chart */}
        <div className={chartPanel}>
          <label className={compactSymbolPicker}>
            <span>{locale === 'zh' ? '选择标的' : 'Select symbol'}</span>
            <select
              className={compactSymbolSelect}
              value={selectedSymbol}
              disabled={state.stockStates.length === 0}
              onChange={(event) => setSelectedSymbol(event.target.value)}
            >
              {state.stockStates.length === 0 ? (
                <option value="">{locale === 'zh' ? '无标的' : 'No symbols'}</option>
              ) : null}
              {state.stockStates.map((stock) => (
                <option key={stock.symbol} value={stock.symbol}>
                  {stock.symbol} · {stock.name}
                </option>
              ))}
            </select>
          </label>
          <div className={chartPanelHead}>
            <div style={{ display: 'grid', gap: '6px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <span
                  style={{
                    fontFamily: 'var(--font-data)',
                    fontSize: '18px',
                    fontWeight: 700,
                    color: 'var(--accent-live)',
                    letterSpacing: '0.04em',
                  }}
                >
                  {selectedSymbol}
                </span>
                <span className={tradingHeaderPrice}>
                  {selectedStock ? <PriceFlash value={selectedStock.price} precision={2} /> : '--'}
                </span>
                <span className={tradingHeaderChange[changeTone]}>{fmtPct(priceChange)}</span>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  color: 'var(--muted)',
                  font: '600 11px/1 var(--font-data)',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                }}
              >
                <span>{locale === 'zh' ? 'K 线图' : 'Chart'}</span>
                <span>
                  {locale === 'zh' ? '评分' : 'Score'}{' '}
                  {selectedStock ? selectedStock.score.toFixed(1) : '--'}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: signalTone,
                  }}
                >
                  {selectedStock && (
                    <SignalAlert
                      variant={
                        selectedStock.signal === 'BUY'
                          ? 'buy'
                          : selectedStock.signal === 'SELL'
                            ? 'sell'
                            : 'warning'
                      }
                      size={6}
                    />
                  )}
                  {selectedStock ? translateSignal(locale, selectedStock.signal) : '--'}
                </span>
              </div>
            </div>
            <div className={chartToolbar}>
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  className={`${chartTimeframeBtn}${tf === timeframe ? ` ${chartTimeframeBtnActive}` : ''}`}
                  onClick={() => setTimeframe(tf)}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div className={chartBody}>
            <div className={chartFrame}>
              {ohlcvLoading ? (
                <AsyncState
                  kind="loading"
                  message={locale === 'zh' ? '正在加载 K 线数据。' : 'Loading chart data.'}
                  locale={locale}
                  compact
                />
              ) : ohlcvError ? (
                <AsyncState
                  kind="error"
                  message={formatAsyncError(
                    locale,
                    ohlcvError,
                    'K 线数据暂不可用。',
                    'Chart data is unavailable.'
                  )}
                  locale={locale}
                  onRetry={retryOhlcv}
                  compact
                />
              ) : !ohlcvData.length ? (
                <AsyncState
                  kind="empty"
                  message={
                    locale === 'zh' ? '当前标的没有 K 线数据。' : 'No chart data for this symbol.'
                  }
                  locale={locale}
                  compact
                />
              ) : (
                <CandlestickChart data={ohlcvData} timeframe={timeframe} />
              )}
            </div>

            <div className={chartSignalStrip}>
              <div className={chartSignalCard}>
                <div
                  className="sig-label"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <SignalAlert variant="buy" size={6} pulse={false} /> BUY
                </div>
                <div className="sig-value" style={{ color: 'var(--buy)' }}>
                  {buyCount}
                </div>
              </div>
              <div className={chartSignalCard}>
                <div
                  className="sig-label"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <SignalAlert variant="warning" size={6} pulse={false} /> HOLD
                </div>
                <div className="sig-value" style={{ color: 'var(--hold)' }}>
                  {holdCount}
                </div>
              </div>
              <div className={chartSignalCard}>
                <div
                  className="sig-label"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <SignalAlert variant="sell" size={6} pulse={false} /> SELL
                </div>
                <div className="sig-value" style={{ color: 'var(--sell)' }}>
                  {sellCount}
                </div>
              </div>
            </div>
            <div className={chartDecisionStrip} data-trading-decision-strip="true">
              <div className={chartDecisionItem}>
                <span>{locale === 'zh' ? '信号分布' : 'Signal Mix'}</span>
                <strong>
                  {buyCount}B / {holdCount}H / {sellCount}S
                </strong>
              </div>
              <div className={chartDecisionItem}>
                <span>{locale === 'zh' ? '当前信号' : 'Current Signal'}</span>
                <strong className={chartDecisionValue} style={{ color: signalTone }}>
                  {selectedStock && (
                    <SignalAlert
                      variant={
                        selectedStock.signal === 'BUY'
                          ? 'buy'
                          : selectedStock.signal === 'SELL'
                            ? 'sell'
                            : 'warning'
                      }
                      size={6}
                    />
                  )}
                  {selectedStock ? translateSignal(locale, selectedStock.signal) : '--'}
                </strong>
              </div>
              <div className={chartDecisionItem}>
                <span>{locale === 'zh' ? '评分' : 'Score'}</span>
                <strong>{selectedStock ? selectedStock.score.toFixed(1) : '--'}</strong>
              </div>
              <div className={chartDecisionItem}>
                <span>{locale === 'zh' ? '风险预检' : 'Risk Precheck'}</span>
                <strong
                  style={{ color: state.riskLevel === 'NORMAL' ? 'var(--buy)' : 'var(--hold)' }}
                >
                  {riskPrecheck}
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* Trade Panel */}
        <div className={tradePanel}>
          <div className={tradePanelTitle}>{locale === 'zh' ? '下单' : 'Place Order'}</div>

          <div className={tradeSection}>
            <div className={orderTypeTabs}>
              {(['limit', 'market', 'stop'] as OrderType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`${orderTypeTab}${t === orderType ? ` ${orderTypeTabActive}` : ''}`}
                  onClick={() => setOrderType(t)}
                >
                  {orderTypeLabel[t]}
                </button>
              ))}
            </div>

            {orderType === 'limit' || orderType === 'stop' ? (
              <div className={tradeInputGroup}>
                <label className={tradeInputLabel} htmlFor="trading-order-price">
                  {orderType === 'stop'
                    ? locale === 'zh'
                      ? '止损价'
                      : 'Stop Price'
                    : locale === 'zh'
                      ? '限价'
                      : 'Limit Price'}
                </label>
                <input
                  id="trading-order-price"
                  type="number"
                  className={tradeInput}
                  aria-describedby={submitFeedback ? 'trading-order-feedback' : undefined}
                  placeholder={selectedStock ? selectedStock.price.toFixed(2) : '0.00'}
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                />
              </div>
            ) : null}

            <div className={tradeInputGroup}>
              <label className={tradeInputLabel} htmlFor="trading-order-quantity">
                {locale === 'zh' ? '数量 (股)' : 'Quantity'}
              </label>
              <input
                id="trading-order-quantity"
                type="number"
                className={tradeInput}
                aria-describedby={submitFeedback ? 'trading-order-feedback' : undefined}
                placeholder="100"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>
          </div>

          <div className={tradeSection}>
            <div className={tradeBtnRow}>
              <button
                type="button"
                className={isSubmitting ? tradeBuyBtnDisabled : tradeBuyBtn}
                disabled={isSubmitting}
                onClick={() => handleSubmitOrder('buy')}
              >
                {isSubmitting ? '…' : locale === 'zh' ? '买入' : 'BUY'}
              </button>
              <button
                type="button"
                className={isSubmitting ? tradeSellBtnDisabled : tradeSellBtn}
                disabled={isSubmitting}
                onClick={() => handleSubmitOrder('sell')}
              >
                {isSubmitting ? '…' : locale === 'zh' ? '卖出' : 'SELL'}
              </button>
            </div>
          </div>

          {submitFeedback && (
            <div
              id="trading-order-feedback"
              role={submitFeedback.ok ? 'status' : 'alert'}
              aria-live="polite"
              style={{
                padding: '8px 10px',
                borderRadius: 'var(--radius)',
                border: `1px solid ${submitFeedback.ok ? 'var(--buy)' : 'var(--sell)'}`,
                background: submitFeedback.ok
                  ? 'rgba(0, 200, 90, 0.06)'
                  : 'rgba(255, 80, 80, 0.06)',
                fontSize: '11px',
                color: submitFeedback.ok ? 'var(--buy)' : 'var(--sell)',
                lineHeight: 1.5,
              }}
            >
              {submitFeedback.message}
            </div>
          )}

          <div className={tradeSection}>
            <div className={tradeInfoRow}>
              <span>{locale === 'zh' ? '标的' : 'Symbol'}</span>
              <strong style={{ color: 'var(--accent-live)' }}>{selectedSymbol}</strong>
            </div>
            <div className={tradeInfoRow}>
              <span>{locale === 'zh' ? '现价' : 'Last Price'}</span>
              <strong>{selectedStock ? selectedStock.price.toFixed(2) : '--'}</strong>
            </div>
            <div className={tradeInfoRow}>
              <span>{locale === 'zh' ? '信号' : 'Signal'}</span>
              <strong style={{ color: signalTone }}>
                {selectedStock ? translateSignal(locale, selectedStock.signal) : '--'}
              </strong>
            </div>
            <div className={tradeInfoRow}>
              <span>{locale === 'zh' ? '评分' : 'Score'}</span>
              <strong>{selectedStock ? selectedStock.score.toFixed(1) : '--'}</strong>
            </div>
            <div className={tradeInfoRow}>
              <span>{locale === 'zh' ? '模拟现金' : 'Paper Cash'}</span>
              <strong>{fmtCurrency(state.accounts.paper.cash, locale)}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom blotter */}
      <div className={blotterPanel}>
        <TabPanel
          tabs={[
            {
              key: 'positions',
              label:
                locale === 'zh'
                  ? `持仓 (${allPositions.length})`
                  : `Positions (${allPositions.length})`,
              content: (
                <div className={blotterBody}>
                  {allPositions.length === 0 ? (
                    <AsyncState
                      kind="empty"
                      message={copy[locale].terms.noPositions}
                      locale={locale}
                      compact
                    />
                  ) : (
                    <div className="focus-list focus-list-terminal">
                      {allPositions.map((pos, i) => (
                        <div className="focus-row" key={`${pos.symbol}-${i}`}>
                          <div className="symbol-cell">
                            <strong>{pos.symbol}</strong>
                            <span
                              style={{
                                color: pos.account === 'live' ? 'var(--buy)' : 'var(--accent-live)',
                              }}
                            >
                              {pos.account === 'live'
                                ? copy[locale].labels.live
                                : copy[locale].labels.paper}
                            </span>
                          </div>
                          <div className="focus-metric">
                            <span>{copy[locale].terms.qty}</span>
                            <strong>{pos.shares}</strong>
                          </div>
                          <div className="focus-metric">
                            <span>{copy[locale].terms.avgCost}</span>
                            <strong>{pos.avgCost.toFixed(2)}</strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'orders',
              label:
                locale === 'zh' ? `委托 (${allOrders.length})` : `Orders (${allOrders.length})`,
              content: (
                <div className={blotterBody}>
                  {allOrders.length === 0 ? (
                    <AsyncState
                      kind="empty"
                      message={copy[locale].terms.noOrders}
                      locale={locale}
                      compact
                    />
                  ) : (
                    <div className="focus-list focus-list-terminal">
                      {allOrders.map((order, i) => (
                        <div className="focus-row" key={`${order.id ?? order.symbol}-${i}`}>
                          <div className="symbol-cell">
                            <strong>{order.symbol}</strong>
                            <span
                              style={{
                                color:
                                  order.account === 'live' ? 'var(--buy)' : 'var(--accent-live)',
                              }}
                            >
                              {order.account === 'live'
                                ? copy[locale].labels.live
                                : copy[locale].labels.paper}
                            </span>
                          </div>
                          <div className="focus-metric">
                            <span className={order.side === 'BUY' ? 'text-up' : 'text-down'}>
                              {translateSide(locale, order.side)}
                            </span>
                            <strong>{order.qty}</strong>
                          </div>
                          <div className="focus-metric">
                            <span>{copy[locale].labels.status}</span>
                            <strong>{translateOrderStatus(locale, order.status)}</strong>
                          </div>
                          <span className="table-note">
                            {fmtDateTime(order.updatedAt || order.submittedAt, locale)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
