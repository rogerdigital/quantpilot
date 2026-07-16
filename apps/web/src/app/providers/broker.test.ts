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

  it.each([
    ['custom-http', 400],
    ['custom-http', 502],
    ['alpaca', 400],
    ['alpaca', 502],
  ] as const)('preserves %s structured batch rejections from HTTP %s', async (brokerProvider, status) => {
    const rejectedOrder: BrokerOrder = {
      ...order,
      clientOrderId: 'rejected-order-1',
      status: 'rejected',
      tag: 'invalid client order id',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              message: 'No remote orders were accepted.',
              orders: [],
              rejectedOrders: [rejectedOrder],
            }),
            {
              status,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );
    const provider = createBrokerProvider(createConfig(brokerProvider));

    const result = await provider.submitOrders({ orders: [order] });

    expect(result).toEqual({
      connected: false,
      message: 'No remote orders were accepted.',
      orders: [],
      rejectedOrders: [rejectedOrder],
    });
  });

  it.each([
    'custom-http',
    'alpaca',
  ] as const)('keeps %s connected while preserving HTTP 207 rejections', async (brokerProvider) => {
    const rejectedOrder: BrokerOrder = {
      ...order,
      clientOrderId: 'rejected-order-1',
      status: 'rejected',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              message: 'Partial broker batch result.',
              orders: [],
              rejectedOrders: [rejectedOrder],
            }),
            {
              status: 207,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );
    const provider = createBrokerProvider(createConfig(brokerProvider));

    const result = await provider.submitOrders({ orders: [order] });

    expect(result.connected).toBe(true);
    expect(result.message).toBe('Partial broker batch result.');
    expect(result.rejectedOrders).toEqual([rejectedOrder]);
  });
});
