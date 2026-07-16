import type {
  BrokerOrder,
  BrokerProvider,
  BrokerSnapshot,
  RuntimeConfig,
} from '@shared-types/trading.ts';
import { API_PREFIX, fetchJson, jsonHeaders } from '../api/http.ts';

const BROWSER_BROKER_BASE = `${API_PREFIX}/broker`;

interface BrokerBatchPayload {
  message?: string;
  orders: unknown[];
  rejectedOrders: BrokerOrder[];
}

function isNonNullObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isNonNullObject);
}

async function submitRemoteBrokerBatch(orders: BrokerOrder[]) {
  const response = await fetch(`${BROWSER_BROKER_BASE}/orders`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      timestamp: new Date().toISOString(),
      orders,
    }),
  });
  const rawPayload = await response.json().catch(() => null);
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new Error(`Broker batch submission failed with HTTP ${response.status}.`);
  }
  const payload = rawPayload as Partial<BrokerBatchPayload>;
  if (
    (payload.message !== undefined && typeof payload.message !== 'string') ||
    (payload.orders !== undefined && !isObjectArray(payload.orders)) ||
    (payload.rejectedOrders !== undefined && !isObjectArray(payload.rejectedOrders))
  ) {
    throw new Error('Invalid broker batch response.');
  }
  if (![200, 207, 400, 502].includes(response.status)) {
    throw new Error(
      payload.message || `Broker batch submission failed with HTTP ${response.status}.`
    );
  }
  return {
    connected: response.status !== 502,
    message: payload.message,
    orders: Array.isArray(payload.orders) ? payload.orders : [],
    rejectedOrders: Array.isArray(payload.rejectedOrders) ? payload.rejectedOrders : [],
  };
}

function simulatedBroker(): BrokerProvider {
  return {
    id: 'simulated',
    label: 'Local Simulated Broker',
    supportsRemoteExecution: false,
    async submitOrders(): Promise<{
      connected: boolean;
      message: string;
      orders: BrokerOrder[];
      rejectedOrders?: BrokerOrder[];
    }> {
      return {
        connected: true,
        message: 'Using the local simulated broker to execute orders.',
        orders: [],
        rejectedOrders: [],
      };
    },
    async syncState(): Promise<BrokerSnapshot> {
      return {
        connected: true,
        message: 'Using the local simulated broker for execution and fills.',
      };
    },
    async cancelOrder(): Promise<{ connected: boolean; message: string }> {
      return {
        connected: true,
        message: 'The local simulated broker has no remote cancel action.',
      };
    },
  };
}

function customHttpBroker(): BrokerProvider {
  const baseUrl = BROWSER_BROKER_BASE;
  return {
    id: 'custom-http',
    label: 'HTTP Broker Gateway',
    supportsRemoteExecution: true,
    async submitOrders({ orders }: { orders: BrokerOrder[] }): Promise<{
      connected: boolean;
      message: string;
      orders: BrokerOrder[];
      rejectedOrders?: BrokerOrder[];
    }> {
      try {
        const payload = await submitRemoteBrokerBatch(orders);
        return {
          connected: payload.connected,
          message: payload?.message || `Broker gateway synced ${orders.length} orders.`,
          orders: payload.orders as BrokerOrder[],
          rejectedOrders: payload.rejectedOrders,
        };
      } catch (error) {
        return {
          connected: false,
          message: `Broker gateway unavailable. Keeping local mirrored execution. ${error instanceof Error ? error.message : 'unknown error'}`,
          orders: [],
          rejectedOrders: [],
        };
      }
    },
    async syncState(): Promise<BrokerSnapshot> {
      try {
        const payload = await fetchJson<{
          message?: string;
          account?: BrokerSnapshot['account'];
          positions?: BrokerSnapshot['positions'];
          orders?: BrokerSnapshot['orders'];
        }>(`${baseUrl}/state`, {
          headers: {
            Accept: 'application/json',
          },
        });
        return {
          connected: true,
          message: payload?.message || 'Broker gateway state sync succeeded.',
          account: payload?.account || null,
          positions: Array.isArray(payload?.positions) ? payload.positions : [],
          orders: Array.isArray(payload?.orders) ? payload.orders : [],
        };
      } catch (error) {
        return {
          connected: false,
          message: `Broker state sync failed. ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
    },
    async cancelOrder(orderId: string): Promise<{ connected: boolean; message: string }> {
      try {
        const payload = await fetchJson<{ message?: string }>(`${baseUrl}/orders/${orderId}`, {
          method: 'DELETE',
          headers: {
            Accept: 'application/json',
          },
        });
        return {
          connected: true,
          message: payload?.message || `Broker gateway submitted a cancel request for ${orderId}.`,
        };
      } catch (error) {
        return {
          connected: false,
          message: `Broker cancel failed. ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
    },
  };
}

function normalizeAlpacaOrder(order: any): BrokerOrder {
  return {
    id: order.id,
    clientOrderId: order.client_order_id,
    side: String(order.side || '').toUpperCase(),
    symbol: order.symbol,
    qty: Number(order.qty || 0),
    filledQty: Number(order.filled_qty || 0),
    filledAvgPrice: Number(order.filled_avg_price || 0),
    status: order.status || 'unknown',
    submittedAt: order.submitted_at || '',
    updatedAt: order.updated_at || order.submitted_at || '',
    cancelable: ['new', 'accepted', 'pending_new', 'partially_filled'].includes(order.status),
    source: 'alpaca',
  };
}

function normalizeAlpacaPosition(position: any) {
  return {
    symbol: position.symbol,
    qty: Number(position.qty || 0),
    avgCost: Number(position.avg_entry_price || 0),
    marketValue: Number(position.market_value || 0),
  };
}

function alpacaBroker(config: RuntimeConfig): BrokerProvider {
  const baseUrl = BROWSER_BROKER_BASE;
  const modeLabel = config.tradingMode === 'live' ? 'Live' : 'Paper';
  return {
    id: 'alpaca',
    label: `${modeLabel} via Alpaca`,
    supportsRemoteExecution: true,
    async submitOrders({ orders }: { orders: BrokerOrder[] }): Promise<{
      connected: boolean;
      message: string;
      orders: BrokerOrder[];
      rejectedOrders?: BrokerOrder[];
    }> {
      if (!orders.length) {
        return {
          connected: true,
          message: 'No new remote orders in this cycle.',
          orders: [],
          rejectedOrders: [],
        };
      }
      try {
        const payload = await submitRemoteBrokerBatch(orders);
        const results = payload.orders as BrokerOrder[];
        return {
          connected: payload.connected,
          message: payload?.message || `Alpaca accepted ${results.length} orders.`,
          orders: results,
          rejectedOrders: payload.rejectedOrders,
        };
      } catch (error) {
        return {
          connected: false,
          message: `Alpaca order submission failed. ${error instanceof Error ? error.message : 'unknown error'}`,
          orders: [],
          rejectedOrders: [],
        };
      }
    },
    async syncState(): Promise<BrokerSnapshot> {
      try {
        const payload = await fetchJson<{
          message?: string;
          account?: {
            cash?: number | string;
            buyingPower?: number | string;
            equity?: number | string;
          };
          positions?: unknown[];
          orders?: unknown[];
        }>(`${baseUrl}/state`, {
          headers: {
            Accept: 'application/json',
          },
        });
        return {
          connected: true,
          message: payload?.message || 'Alpaca account, positions, and order state sync succeeded.',
          account: {
            cash: Number(payload?.account?.cash || 0),
            buyingPower: Number(payload?.account?.buyingPower || 0),
            equity: Number(payload?.account?.equity || 0),
          },
          positions: Array.isArray(payload?.positions)
            ? payload.positions.map(normalizeAlpacaPosition)
            : [],
          orders: Array.isArray(payload?.orders) ? payload.orders.map(normalizeAlpacaOrder) : [],
        };
      } catch (error) {
        return {
          connected: false,
          message: `Alpaca state sync failed. ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
    },
    async cancelOrder(orderId: string): Promise<{ connected: boolean; message: string }> {
      try {
        const payload = await fetchJson<{ message?: string }>(`${baseUrl}/orders/${orderId}`, {
          method: 'DELETE',
          headers: {
            Accept: 'application/json',
          },
        });
        return {
          connected: true,
          message: payload?.message || `Alpaca submitted a cancel request for ${orderId}.`,
        };
      } catch (error) {
        return {
          connected: false,
          message: `Alpaca cancel failed. ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
    },
  };
}

export function createBrokerProvider(config: RuntimeConfig): BrokerProvider {
  if (config.brokerProvider === 'alpaca') return alpacaBroker(config);
  if (config.brokerProvider === 'custom-http') return customHttpBroker();
  return simulatedBroker();
}
