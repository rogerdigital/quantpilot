import { writeForbiddenJson } from '../../../modules/auth/permission-catalog.js';
import { hasPermission } from '../../../modules/auth/service.js';
import {
  appendExecutionHandoff,
  assessExecutionCandidate,
  findExecutionPlanByRequestId,
  getStrategy,
  materializeExecutionPlan,
} from '../core-data.js';
import type { GatewayRouteContext } from '../types.js';

interface TradingOrderBody {
  symbol: string;
  side: string;
  orderType: string;
  qty: number;
  price?: number;
  source?: string;
  mode?: string;
  requestId?: string;
}

const symbolPattern = /^[A-Z][A-Z0-9.-]{0,9}$/;
const requestIdPattern = /^[A-Za-z0-9_-]{1,96}$/;

function buildAdhocStrategy(symbol: string, side: string) {
  return {
    id: `terminal-${symbol.toLowerCase()}-${side}`,
    name: `Terminal ${side.toUpperCase()} ${symbol}`,
    family: 'manual',
    status: 'paper',
    score: 60,
    expectedReturnPct: 0,
    maxDrawdownPct: 0,
    sharpe: 0,
  };
}

export async function handleTradingRoutes({
  req,
  reqUrl,
  res,
  readJsonBody,
  writeJson,
  userAccount,
}: GatewayRouteContext) {
  if (req.method !== 'POST' || reqUrl.pathname !== '/api/trading/orders') {
    return false;
  }

  if (!(await hasPermission('execution:approve', req.headers.authorization))) {
    writeForbiddenJson(writeJson, res, 'execution:approve', 'submit terminal orders');
    return true;
  }

  const body = (await readJsonBody(req)) as TradingOrderBody | null;
  const { symbol, side, orderType, qty, price, source, mode, requestId } =
    body || ({} as TradingOrderBody);
  const hasPrice = Boolean(body && Object.hasOwn(body, 'price'));
  const normalizedSymbol = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  const normalizedSide = typeof side === 'string' ? side.toLowerCase() : '';
  const normalizedOrderType = typeof orderType === 'string' ? orderType.toLowerCase() : '';
  const normalizedMode = mode === undefined ? 'paper' : String(mode).toLowerCase();

  if (
    !symbolPattern.test(normalizedSymbol) ||
    !['buy', 'sell'].includes(normalizedSide) ||
    !['market', 'limit', 'stop'].includes(normalizedOrderType) ||
    !['paper', 'live'].includes(normalizedMode) ||
    (requestId !== undefined &&
      (typeof requestId !== 'string' || !requestIdPattern.test(requestId))) ||
    typeof qty !== 'number' ||
    !Number.isFinite(qty) ||
    qty <= 0
  ) {
    writeJson(res, 400, {
      ok: false,
      message: 'Missing required fields: symbol, side, orderType, qty',
    });
    return true;
  }

  if (
    (hasPrice && (typeof price !== 'number' || !Number.isFinite(price) || price <= 0)) ||
    ((normalizedOrderType === 'limit' || normalizedOrderType === 'stop') && !hasPrice)
  ) {
    writeJson(res, 400, {
      ok: false,
      message: 'price must be a finite positive number when provided or required',
    });
    return true;
  }

  const validatedPrice = hasPrice ? (price as number) : null;
  const requestFingerprint = JSON.stringify({
    symbol: normalizedSymbol,
    side: normalizedSide,
    orderType: normalizedOrderType,
    qty,
    price: validatedPrice,
    mode: normalizedMode,
  });
  const requestScope =
    userAccount && typeof userAccount === 'object' && 'id' in userAccount
      ? String((userAccount as { id: unknown }).id)
      : 'local-operator';
  if (requestId) {
    const existingPlan = findExecutionPlanByRequestId(requestScope, requestId);
    if (existingPlan) {
      if (existingPlan.metadata.requestFingerprint !== requestFingerprint) {
        writeJson(res, 409, {
          ok: false,
          code: 'TRADING_REQUEST_ID_REUSED',
          message: 'The trading request id is already bound to a different order.',
        });
        return true;
      }
      writeJson(res, 200, {
        ok: true,
        handoffId: existingPlan.handoffId,
        planId: existingPlan.id,
        riskDecision: existingPlan.riskStatus === 'approved' ? 'pass' : 'blocked',
        approvalState: existingPlan.approvalState,
        message: String(existingPlan.metadata.riskMessage || existingPlan.summary),
      });
      return true;
    }
  }

  const strategyId = `terminal-${normalizedSymbol.toLowerCase()}-${normalizedSide}`;
  const strategyDetail = getStrategy(strategyId);
  const strategy = (
    strategyDetail.ok && strategyDetail.strategy
      ? strategyDetail.strategy
      : buildAdhocStrategy(normalizedSymbol, normalizedSide)
  ) as ReturnType<typeof buildAdhocStrategy>;
  const capital = validatedPrice === null ? qty * 100 : qty * validatedPrice;
  const candidate = {
    strategyId: strategy.id,
    strategyName: strategy.name,
    mode: normalizedMode,
    capital,
    status: strategy.status,
    metrics: {
      score: strategy.score,
      expectedReturnPct: strategy.expectedReturnPct,
      maxDrawdownPct: strategy.maxDrawdownPct,
      sharpe: strategy.sharpe,
    },
    orders: [
      {
        symbol: normalizedSymbol,
        side: normalizedSide.toUpperCase(),
        weight: 1.0,
        qty,
        price: validatedPrice,
        orderType: normalizedOrderType,
        rationale: `Terminal ${normalizedSide} order from trading desk`,
      },
    ],
    summary: `Terminal ${normalizedSide.toUpperCase()} ${qty} ${normalizedSymbol}${validatedPrice === null ? '' : ` @ $${validatedPrice}`} (${normalizedOrderType})`,
    metadata: {
      family: strategy.family,
      requestedBy: 'terminal',
      source: source || 'trading-terminal',
      ...(requestId ? { requestId, requestScope, requestFingerprint } : {}),
    },
  };
  const riskAssessment = assessExecutionCandidate(candidate);
  if (riskAssessment.riskStatus === 'blocked') {
    writeJson(res, riskAssessment.code === 'KILL_SWITCH_ACTIVE' ? 409 : 400, {
      ok: false,
      code: riskAssessment.code,
      message: riskAssessment.summary,
    });
    return true;
  }

  const handoff = appendExecutionHandoff({
    id: `handoff-terminal-${Date.now()}`,
    ...candidate,
    riskStatus: riskAssessment.riskStatus,
    approvalState: riskAssessment.approvalState,
    metadata: { ...candidate.metadata, riskMessage: riskAssessment.summary },
    createdAt: new Date().toISOString(),
  });
  const plan = materializeExecutionPlan(handoff);

  writeJson(res, 200, {
    ok: true,
    handoffId: handoff.id,
    planId: plan.id,
    riskDecision: riskAssessment.riskStatus,
    approvalState: plan.approvalState,
    message: riskAssessment.summary,
  });

  return true;
}
