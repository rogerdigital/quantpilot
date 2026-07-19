import type {
  BrokerAccountSnapshot,
  BrokerOrder,
  BrokerPositionSnapshot,
} from '../../../../packages/shared-types/src/trading.js';
import type { GatewayConfig } from './alpaca-config.js';

export type ServerOwnedBrokerOrder = {
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  orderType: 'market' | 'limit' | 'stop';
  price?: number;
  clientOrderId: string;
};

export type BrokerSubmissionResult = {
  ok: boolean;
  status: number;
  code?: string;
  uncertain?: boolean;
  message: string;
  orders: BrokerOrder[];
  rejectedOrders: BrokerOrder[];
  snapshot: {
    connected: boolean;
    message: string;
    account: BrokerAccountSnapshot | null;
    positions: BrokerPositionSnapshot[];
    orders: BrokerOrder[];
  };
};

const symbolPattern = /^[A-Z][A-Z0-9.-]{0,9}$/;
const clientOrderIdPattern = /^qp-[A-Za-z0-9_-]{1,45}$/;
const acceptedOrderStatuses = new Set([
  'accepted',
  'new',
  'open',
  'pending',
  'pending_new',
  'submitted',
  'partially_filled',
  'filled',
]);

function isAcceptedOrderStatus(status: unknown) {
  return typeof status === 'string' && acceptedOrderStatuses.has(status.toLowerCase());
}

export function validateExecutionPlanOrders(
  orders: unknown
): { ok: true; orders: ServerOwnedBrokerOrder[] } | { ok: false; message: string } {
  if (!Array.isArray(orders) || orders.length === 0) {
    return { ok: false, message: 'Execution plan must contain at least one order.' };
  }
  const validated: ServerOwnedBrokerOrder[] = [];
  for (const value of orders) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, message: 'Execution plan contains an invalid order.' };
    }
    const order = value as Record<string, unknown>;
    if (typeof order.symbol !== 'string' || !symbolPattern.test(order.symbol)) {
      return { ok: false, message: 'Execution plan order symbol is invalid.' };
    }
    if (order.side !== 'BUY' && order.side !== 'SELL') {
      return { ok: false, message: 'Execution plan order side must be BUY or SELL.' };
    }
    if (typeof order.qty !== 'number' || !Number.isFinite(order.qty) || order.qty <= 0) {
      return { ok: false, message: 'Execution plan order qty must be a positive number.' };
    }
    const orderType = order.orderType ?? 'market';
    if (!['market', 'limit', 'stop'].includes(String(orderType))) {
      return { ok: false, message: 'Execution plan order type is invalid.' };
    }
    const requiresPrice = orderType === 'limit' || orderType === 'stop';
    if (
      requiresPrice &&
      (typeof order.price !== 'number' || !Number.isFinite(order.price) || order.price <= 0)
    ) {
      return { ok: false, message: 'Limit and stop execution orders require a positive price.' };
    }
    if (
      typeof order.clientOrderId !== 'string' ||
      !clientOrderIdPattern.test(order.clientOrderId)
    ) {
      return { ok: false, message: 'Execution plan order clientOrderId is not server-owned.' };
    }
    validated.push({
      symbol: order.symbol,
      side: order.side,
      qty: order.qty,
      orderType: orderType as ServerOwnedBrokerOrder['orderType'],
      ...(requiresPrice ? { price: order.price as number } : {}),
      clientOrderId: order.clientOrderId,
    });
  }
  return { ok: true, orders: validated };
}

function emptySnapshot(message: string) {
  return { connected: false, message, account: null, positions: [], orders: [] };
}

function alpacaHeaders(config: GatewayConfig, withJson = false) {
  return {
    Accept: 'application/json',
    ...(withJson ? { 'Content-Type': 'application/json' } : {}),
    'APCA-API-KEY-ID': config.alpacaKeyId,
    'APCA-API-SECRET-KEY': config.alpacaSecretKey,
  };
}

function customHeaders(config: GatewayConfig, withJson = false) {
  return {
    Accept: 'application/json',
    ...(withJson ? { 'Content-Type': 'application/json' } : {}),
    ...(config.brokerUpstreamApiKey
      ? { Authorization: `${config.brokerUpstreamAuthScheme} ${config.brokerUpstreamApiKey}` }
      : {}),
  };
}

function normalizeOrder(order: Record<string, unknown>, source: string): BrokerOrder {
  return {
    id: typeof order.id === 'string' ? order.id : undefined,
    clientOrderId: String(order.clientOrderId ?? order.client_order_id ?? ''),
    symbol: String(order.symbol ?? ''),
    side: String(order.side ?? '').toUpperCase(),
    qty: Number(order.qty ?? 0),
    filledQty: Number(order.filledQty ?? order.filled_qty ?? 0),
    filledAvgPrice: Number(order.filledAvgPrice ?? order.filled_avg_price ?? 0),
    status: String(order.status ?? 'unknown'),
    source,
  };
}

function toFiniteNumber(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeSnapshotOrder(value: unknown, source: string): BrokerOrder | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const order = normalizeOrder(value as Record<string, unknown>, source);
  if (
    !symbolPattern.test(order.symbol) ||
    !['BUY', 'SELL'].includes(order.side) ||
    !Number.isFinite(order.qty) ||
    order.qty < 0 ||
    !order.status?.trim()
  ) {
    return null;
  }
  return order;
}

async function submitAlpacaOrders(
  config: GatewayConfig,
  orders: ServerOwnedBrokerOrder[]
): Promise<Omit<BrokerSubmissionResult, 'snapshot'>> {
  if (!config.alpacaKeyId || !config.alpacaSecretKey) {
    return {
      ok: false,
      status: 503,
      code: 'BROKER_NOT_CONFIGURED',
      message: 'Alpaca credentials are not configured on gateway.',
      orders: [],
      rejectedOrders: [],
    };
  }
  const accepted: BrokerOrder[] = [];
  const rejected: BrokerOrder[] = [];
  let uncertain = false;
  for (const order of orders) {
    let response: Response;
    try {
      response = await fetch(`${config.alpacaTradingBase}/v2/orders`, {
        method: 'POST',
        headers: alpacaHeaders(config, true),
        body: JSON.stringify({
          symbol: order.symbol,
          qty: String(order.qty),
          side: order.side.toLowerCase(),
          type: order.orderType,
          time_in_force: 'day',
          ...(order.orderType === 'limit' ? { limit_price: String(order.price) } : {}),
          ...(order.orderType === 'stop' ? { stop_price: String(order.price) } : {}),
          client_order_id: order.clientOrderId,
        }),
      });
    } catch {
      uncertain = true;
      rejected.push({
        ...order,
        status: 'rejected',
        source: 'alpaca',
        tag: 'upstream unavailable',
      });
      continue;
    }
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      !response.ok ||
      !payload ||
      Array.isArray(payload) ||
      typeof payload.id !== 'string' ||
      !payload.id.trim() ||
      payload.client_order_id !== order.clientOrderId ||
      payload.symbol !== order.symbol ||
      typeof payload.side !== 'string' ||
      payload.side.toLowerCase() !== order.side.toLowerCase() ||
      !Number.isFinite(Number(payload.qty)) ||
      Number(payload.qty) !== order.qty ||
      !isAcceptedOrderStatus(payload.status)
    ) {
      if (response.ok || response.status >= 500) uncertain = true;
      rejected.push({
        ...order,
        status: 'rejected',
        source: 'alpaca',
        tag: response.ok ? 'invalid upstream response' : `HTTP ${response.status}`,
      });
      continue;
    }
    accepted.push(normalizeOrder(payload, 'alpaca'));
  }
  return {
    ok: rejected.length === 0,
    status: rejected.length === 0 ? 200 : accepted.length ? 207 : 502,
    ...(rejected.length ? { code: 'BROKER_SUBMISSION_FAILED' } : {}),
    ...(uncertain ? { uncertain: true } : {}),
    message: rejected.length
      ? `Broker accepted ${accepted.length} order(s) and rejected ${rejected.length}.`
      : `Broker accepted ${accepted.length} order(s).`,
    orders: accepted,
    rejectedOrders: rejected,
  };
}

async function submitCustomOrders(
  config: GatewayConfig,
  orders: ServerOwnedBrokerOrder[]
): Promise<Omit<BrokerSubmissionResult, 'snapshot'>> {
  if (!config.brokerUpstreamUrl) {
    return {
      ok: false,
      status: 503,
      code: 'BROKER_NOT_CONFIGURED',
      message: 'Custom broker upstream is not configured on gateway.',
      orders: [],
      rejectedOrders: [],
    };
  }
  let response: Response;
  try {
    response = await fetch(`${config.brokerUpstreamUrl}/orders`, {
      method: 'POST',
      headers: customHeaders(config, true),
      body: JSON.stringify({ orders }),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'BROKER_SUBMISSION_FAILED',
      uncertain: true,
      message: 'Custom broker upstream is unavailable.',
      orders: [],
      rejectedOrders: [],
    };
  }
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const accepted = Array.isArray(payload.orders)
    ? payload.orders.map((order) => normalizeOrder(order as Record<string, unknown>, 'custom-http'))
    : [];
  const rejected = Array.isArray(payload.rejectedOrders)
    ? payload.rejectedOrders.map((order) =>
        normalizeOrder(order as Record<string, unknown>, 'custom-http')
      )
    : [];
  const requestedByClientId = new Map(orders.map((order) => [order.clientOrderId, order]));
  const acceptedIds = new Set(accepted.map((order) => order.clientOrderId));
  const rejectedIds = new Set(rejected.map((order) => order.clientOrderId));
  const acceptedMatchRequest = accepted.every((order) => {
    const requested = requestedByClientId.get(order.clientOrderId || '');
    return (
      requested &&
      order.symbol === requested.symbol &&
      order.side === requested.side &&
      order.qty === requested.qty &&
      isAcceptedOrderStatus(order.status)
    );
  });
  const ok =
    response.ok &&
    rejected.length === 0 &&
    accepted.length === orders.length &&
    acceptedIds.size === orders.length &&
    acceptedMatchRequest;
  const rejectedMatchRequest = rejected.every((order) => {
    const requested = requestedByClientId.get(order.clientOrderId || '');
    return (
      requested &&
      order.symbol === requested.symbol &&
      order.side === requested.side &&
      order.qty === requested.qty &&
      order.status?.toLowerCase() === 'rejected'
    );
  });
  const confirmedRejectedAll =
    accepted.length === 0 &&
    rejected.length === orders.length &&
    rejectedIds.size === orders.length &&
    rejectedMatchRequest;
  const uncertain = !ok && !confirmedRejectedAll;
  return {
    ok,
    status: ok ? 200 : response.ok ? 502 : response.status,
    ...(!ok ? { code: 'BROKER_SUBMISSION_FAILED' } : {}),
    ...(uncertain ? { uncertain: true } : {}),
    message: ok
      ? 'Custom broker accepted the execution plan.'
      : `Custom broker submit failed with HTTP ${response.status}.`,
    orders: accepted,
    rejectedOrders: rejected,
  };
}

async function fetchBrokerSnapshot(config: GatewayConfig) {
  try {
    const isAlpaca = config.brokerAdapter === 'alpaca';
    const headers = isAlpaca ? alpacaHeaders(config, false) : customHeaders(config, false);
    const base = isAlpaca ? config.alpacaTradingBase : config.brokerUpstreamUrl;
    const [accountResponse, positionsResponse, ordersResponse] = isAlpaca
      ? await Promise.all([
          fetch(`${base}/v2/account`, { headers }),
          fetch(`${base}/v2/positions`, { headers }),
          fetch(`${base}/v2/orders?status=all&direction=desc&limit=50`, { headers }),
        ])
      : await fetch(`${base}/state`, { headers }).then((response) => [
          response,
          response,
          response,
        ]);
    if (!accountResponse.ok || !positionsResponse.ok || !ordersResponse.ok) {
      return emptySnapshot('Broker state sync failed.');
    }
    const payload = (await accountResponse.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const positionsPayload = isAlpaca
      ? await positionsResponse.json().catch(() => null)
      : payload?.positions;
    const ordersPayload = isAlpaca
      ? await ordersResponse.json().catch(() => null)
      : payload?.orders;
    const accountSource = isAlpaca ? payload : (payload?.account as Record<string, unknown> | null);
    if (!accountSource || !Array.isArray(positionsPayload) || !Array.isArray(ordersPayload)) {
      return emptySnapshot('Broker state sync returned an invalid payload.');
    }
    const cash = toFiniteNumber(accountSource.cash);
    const buyingPower = toFiniteNumber(accountSource.buyingPower ?? accountSource.buying_power);
    const equity = toFiniteNumber(accountSource.equity);
    if (cash === null || buyingPower === null || equity === null) {
      return emptySnapshot('Broker state sync returned an invalid account.');
    }
    const account = { cash, buyingPower, equity };
    const positions = positionsPayload.flatMap((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const position = value as Record<string, unknown>;
      const symbol = String(position.symbol ?? '').toUpperCase();
      const qty = toFiniteNumber(position.qty);
      const avgCost = toFiniteNumber(position.avgCost ?? position.avg_entry_price);
      const marketValue = toFiniteNumber(position.marketValue ?? position.market_value);
      if (!symbolPattern.test(symbol) || qty === null || avgCost === null) {
        return [];
      }
      return [
        {
          symbol,
          qty,
          avgCost,
          ...(marketValue !== null ? { marketValue } : {}),
        },
      ];
    });
    return {
      connected: true,
      message: 'Broker state sync succeeded.',
      account,
      positions: positions as BrokerPositionSnapshot[],
      orders: ordersPayload.flatMap((order) => {
        const normalized = normalizeSnapshotOrder(order, config.brokerAdapter);
        return normalized ? [normalized] : [];
      }),
    };
  } catch {
    return emptySnapshot('Broker state sync failed: upstream unavailable.');
  }
}

export async function submitBrokerOrders(
  config: GatewayConfig,
  orders: unknown
): Promise<BrokerSubmissionResult> {
  const validation = validateExecutionPlanOrders(orders);
  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EXECUTION_PLAN_ORDERS',
      message: validation.message,
      orders: [],
      rejectedOrders: [],
      snapshot: emptySnapshot(validation.message),
    };
  }
  const submission =
    config.brokerAdapter === 'alpaca'
      ? await submitAlpacaOrders(config, validation.orders)
      : config.brokerAdapter === 'custom-http'
        ? await submitCustomOrders(config, validation.orders)
        : {
            ok: false,
            status: 400,
            code: 'UNSUPPORTED_BROKER_ADAPTER',
            message: `Unsupported remote broker adapter: ${config.brokerAdapter}`,
            orders: [],
            rejectedOrders: [],
          };
  return { ...submission, snapshot: await fetchBrokerSnapshot(config) };
}
