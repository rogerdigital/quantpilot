import type { BrokerOrder, ProviderKind, RuntimeConfig } from '@shared-types/trading.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrokerProvider } from './broker.ts';

const order: BrokerOrder = {
  id: 'order-1',
  side: 'BUY',
  symbol: 'AAPL',
  qty: 1,
};

function createConfig(brokerProvider: ProviderKind) {
  return {
    refreshMs: 5_000,
    tradingMode: 'paper',
    marketDataProvider: 'simulated',
    marketDataHttpUrl: '',
    brokerProvider,
    alpacaProxyBase: 'https://browser-bypass.example/alpaca',
  } satisfies RuntimeConfig;
}

describe('remote broker providers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    'custom-http',
    'alpaca',
  ] as const)('routes %s submit and cancel through the same-origin broker gateway', async (brokerProvider) => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'ok', orders: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const config = createConfig(brokerProvider);
    expect(Object.keys(config)).toEqual([
      'refreshMs',
      'tradingMode',
      'marketDataProvider',
      'marketDataHttpUrl',
      'brokerProvider',
      'alpacaProxyBase',
    ]);
    const provider = createBrokerProvider(config);

    await provider.submitOrders({ orders: [order] });
    await provider.cancelOrder('order-1');

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v1/broker/orders',
      expect.objectContaining({ method: 'POST' })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/v1/broker/orders/order-1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });
});
