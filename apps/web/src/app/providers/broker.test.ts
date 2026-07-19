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
    200, 207,
  ] as const)('preserves normalized Alpaca accepted orders from HTTP %s', async (status) => {
    const acceptedOrder: BrokerOrder = {
      id: 'alpaca-order-1',
      clientOrderId: 'caller-order-1',
      side: 'BUY',
      symbol: 'AAPL',
      qty: 2.5,
      filledQty: 1.25,
      filledAvgPrice: 201.75,
      status: 'partially_filled',
      submittedAt: '2026-07-17T00:00:00.000Z',
      updatedAt: '2026-07-17T00:01:00.000Z',
      cancelable: true,
      source: 'alpaca',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              message: 'Broker batch result.',
              orders: [acceptedOrder],
              rejectedOrders: status === 207 ? [order] : [],
            }),
            {
              status,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );
    const provider = createBrokerProvider(createConfig('alpaca'));

    const result = await provider.submitOrders({ orders: [order] });

    expect(result.connected).toBe(true);
    expect(result.orders).toEqual([acceptedOrder]);
  });

  it.each([
    'custom-http',
    'alpaca',
  ] as const)('disconnects %s when a structured batch payload contains invalid field types', async (brokerProvider) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              message: 42,
              orders: [null, 'not-an-order'],
              rejectedOrders: [false],
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );
    const provider = createBrokerProvider(createConfig(brokerProvider));

    const result = await provider.submitOrders({ orders: [order] });

    expect(result.connected).toBe(false);
    expect(result.orders).toEqual([]);
    expect(result.rejectedOrders).toEqual([]);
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
      connected: status === 400,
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
