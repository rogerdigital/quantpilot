import type { GatewayConfig } from '../../../gateways/alpaca-config.js';
import type { BrokerSubmissionResult } from '../../../gateways/broker-orders.js';
import { writeForbiddenJson } from '../../../modules/auth/permission-catalog.js';
import { hasPermission } from '../../../modules/auth/service.js';
import { evaluateExecutionPolicy } from '../../../modules/risk/execution-policy.js';
import { getKillSwitch } from '../../../modules/risk/risk-state.js';
import {
  applyExecutionAction,
  bulkUpdateExecutionPlans,
  getExecutionPlan,
  getExecutionWorkbench,
  isExecutionAction,
  listBrokerAccountSnapshots,
  listBrokerExecutionEvents,
  listExecutionLedger,
  listExecutionPlans,
  listExecutionRuntimeEvents,
  recordExecutionApprovalResult,
  reserveExecutionPlanApproval,
  validateExecutionPlanApproval,
} from '../core-data.js';
import type { GatewayRouteContext } from '../types.js';

export async function handleExecutionRoutes({
  req,
  reqUrl,
  res,
  readJsonBody,
  writeJson,
  config,
  gatewayDependencies,
}: GatewayRouteContext) {
  const writeForbidden = (permission: string, action = '') =>
    writeForbiddenJson(writeJson, res, permission, action);
  const requireApproval = async (action: string) => {
    if (!(await hasPermission('execution:approve', req.headers.authorization))) {
      writeForbidden('execution:approve', action);
      return false;
    }
    return true;
  };

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/plans') {
    writeJson(res, 200, { ok: true, plans: listExecutionPlans() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/workbench') {
    writeJson(res, 200, getExecutionWorkbench());
    return true;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/api/execution/plans/bulk') {
    if (!(await requireApproval('run bulk execution actions'))) return true;
    const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
    const result = bulkUpdateExecutionPlans(body);
    writeJson(res, 'code' in result ? 400 : 200, result);
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname.startsWith('/api/execution/plans/')) {
    const planId = reqUrl.pathname.split('/').at(-1)!;
    const detail = getExecutionPlan(planId);
    writeJson(
      res,
      detail ? 200 : 404,
      detail ? { ok: true, ...detail } : { ok: false, message: 'execution plan not found' }
    );
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/runtime') {
    writeJson(res, 200, { ok: true, events: listExecutionRuntimeEvents() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/account-snapshots') {
    writeJson(res, 200, { ok: true, snapshots: listBrokerAccountSnapshots() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/account-snapshots/latest') {
    writeJson(res, 200, { ok: true, snapshot: listBrokerAccountSnapshots(1)[0] || null });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/broker-events') {
    writeJson(res, 200, { ok: true, events: listBrokerExecutionEvents() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/execution/ledger') {
    writeJson(res, 200, { ok: true, entries: listExecutionLedger() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname.startsWith('/api/execution/paper-promotion/')) {
    const strategyId = reqUrl.pathname.split('/').at(-1) || 'default';
    writeJson(res, 200, {
      ok: true,
      readiness: { strategyId, ready: false, reasons: ['Paper promotion is out of Lite scope.'] },
      report: { strategyId, observations: [] },
    });
    return true;
  }

  const planAction = reqUrl.pathname.match(/^\/api\/execution\/plans\/([^/]+)\/([^/]+)$/);
  if (req.method === 'POST' && planAction) {
    const action = planAction[2];
    if (!(await requireApproval(`run execution action ${action}`))) return true;
    if (!isExecutionAction(action)) {
      writeJson(res, 400, {
        ok: false,
        code: 'INVALID_EXECUTION_ACTION',
        message: 'execution action is not supported',
      });
      return true;
    }
    if (action === 'approve') {
      const killSwitch = getKillSwitch();
      if (killSwitch.active) {
        writeJson(res, 409, {
          ok: false,
          code: 'KILL_SWITCH_ACTIVE',
          message: 'Execution approval is disabled while the kill switch is active.',
        });
        return true;
      }
      const approval = validateExecutionPlanApproval(planAction[1]);
      if (!approval.ok) {
        writeJson(res, approval.status, approval);
        return true;
      }
      const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
      const metadata = {
        ...(typeof body?.reason === 'string' ? { reason: body.reason } : {}),
        ...(typeof body?.actor === 'string' ? { actor: body.actor } : {}),
      };
      const gatewayConfig = config as GatewayConfig;
      const usesRemoteBroker = ['alpaca', 'custom-http'].includes(gatewayConfig.brokerAdapter);
      if (usesRemoteBroker && approval.plan.mode !== gatewayConfig.tradingMode) {
        writeJson(res, 409, {
          ok: false,
          code: 'EXECUTION_PLAN_MODE_MISMATCH',
          message: `A ${approval.plan.mode} execution plan cannot use the ${gatewayConfig.tradingMode} broker configuration.`,
          plan: approval.plan,
        });
        return true;
      }
      const policy = evaluateExecutionPolicy({
        config: gatewayConfig,
        permissions: ['execution:approve'],
        killSwitchActive: getKillSwitch().active,
      });
      if (!policy.allowed) {
        writeJson(res, policy.status, {
          ok: false,
          code: policy.code,
          message: policy.message,
          plan: approval.plan,
        });
        return true;
      }
      const reservation = reserveExecutionPlanApproval(planAction[1]);
      if (!reservation.ok) {
        writeJson(res, reservation.status, reservation);
        return true;
      }
      let brokerSubmission: BrokerSubmissionResult;
      if (gatewayConfig.brokerAdapter === 'simulated') {
        brokerSubmission = {
          ok: true,
          status: 200,
          message: 'Simulated execution plan queued locally; broker state is not available.',
          orders: reservation.plan.orders.map((order) => ({
            ...order,
            id: `sim-${order.clientOrderId}`,
            status: 'submitted',
            source: 'simulated',
          })),
          rejectedOrders: [],
          snapshot: {
            connected: false,
            message: 'No authoritative simulated broker snapshot is available.',
            account: null,
            positions: [],
            orders: [],
          },
        };
      } else if (gatewayDependencies.submitBrokerOrders) {
        try {
          brokerSubmission = await gatewayDependencies.submitBrokerOrders(
            reservation.plan.orders.map((order) => ({
              symbol: order.symbol,
              side: order.side,
              qty: order.qty,
              orderType: order.orderType || 'market',
              ...(['limit', 'stop'].includes(order.orderType || '') ? { price: order.price } : {}),
              clientOrderId: order.clientOrderId || '',
            }))
          );
        } catch {
          brokerSubmission = {
            ok: false,
            status: 502,
            code: 'BROKER_SUBMISSION_FAILED',
            uncertain: true,
            message: 'Broker submission failed before acknowledgement.',
            orders: [],
            rejectedOrders: [],
            snapshot: {
              connected: false,
              message: 'Broker state is unavailable after submission failure.',
              account: null,
              positions: [],
              orders: [],
            },
          };
        }
      } else {
        brokerSubmission = {
          ok: false,
          status: 503,
          code: 'BROKER_SUBMISSION_UNAVAILABLE',
          message: 'Broker submission dependency is unavailable.',
          orders: [],
          rejectedOrders: [],
          snapshot: {
            connected: false,
            message: 'Broker submission dependency is unavailable.',
            account: null,
            positions: [],
            orders: [],
          },
        };
      }
      const result = recordExecutionApprovalResult(
        approval.plan.id,
        gatewayConfig.brokerAdapter,
        brokerSubmission,
        metadata
      );
      writeJson(res, brokerSubmission.ok ? 200 : brokerSubmission.status, {
        ...result,
        ...(!brokerSubmission.ok
          ? { code: brokerSubmission.code || 'BROKER_SUBMISSION_FAILED' }
          : {}),
      });
      return true;
    }
    const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
    const result = applyExecutionAction(planAction[1], action, body || {});
    writeJson(res, result.ok ? 200 : 404, result);
    return true;
  }

  return false;
}
