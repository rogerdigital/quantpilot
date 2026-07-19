import { writeForbiddenJson } from '../../../modules/auth/permission-catalog.js';
import { hasPermission } from '../../../modules/auth/service.js';
import {
  getKillSwitch,
  getRiskParameters,
  RiskParameterError,
  resetRiskParameters,
  setKillSwitch,
  updateRiskParameters,
} from '../../../modules/risk/risk-state.js';
import { getRiskEvent, getRiskWorkbench, listRiskEvents } from '../core-data.js';
import type { GatewayRouteContext } from '../types.js';

function getOperatorId(userAccount: unknown): string {
  if (
    userAccount &&
    typeof userAccount === 'object' &&
    'id' in userAccount &&
    typeof userAccount.id === 'string'
  ) {
    return userAccount.id;
  }
  return 'local-user';
}

export async function handleRiskRoutes({
  req,
  reqUrl,
  res,
  readJsonBody,
  writeJson,
  userAccount,
}: GatewayRouteContext) {
  const writeForbidden = (permission: string, action = '') =>
    writeForbiddenJson(writeJson, res, permission, action);

  if (req.method === 'GET' && reqUrl.pathname === '/api/risk/parameters') {
    writeJson(res, 200, { ok: true, parameters: getRiskParameters() });
    return true;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/api/risk/parameters') {
    if (!(await hasPermission('risk:review', req.headers.authorization))) {
      writeForbidden('risk:review', 'update risk parameters');
      return true;
    }
    const body = await readJsonBody(req);
    try {
      writeJson(res, 200, {
        ok: true,
        parameters: updateRiskParameters(body),
      });
    } catch (error) {
      if (!(error instanceof RiskParameterError)) throw error;
      writeJson(res, 400, {
        ok: false,
        code: 'INVALID_RISK_PARAMETERS',
        message: error.message,
      });
    }
    return true;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/api/risk/parameters/reset') {
    if (!(await hasPermission('risk:review', req.headers.authorization))) {
      writeForbidden('risk:review', 'reset risk parameters');
      return true;
    }
    writeJson(res, 200, { ok: true, parameters: resetRiskParameters() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/risk/events') {
    writeJson(res, 200, { ok: true, events: listRiskEvents() });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/risk/workbench') {
    writeJson(res, 200, getRiskWorkbench());
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname.startsWith('/api/risk/events/')) {
    const eventId = reqUrl.pathname.split('/').at(-1)!;
    const event = getRiskEvent(eventId);
    writeJson(
      res,
      event ? 200 : 404,
      event ? { ok: true, event } : { ok: false, message: 'risk event not found' }
    );
    return true;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/api/risk/kill-switch') {
    if (!(await hasPermission('risk:review', req.headers.authorization))) {
      writeForbidden('risk:review', 'toggle kill switch');
      return true;
    }
    const body = await readJsonBody(req);
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      !('active' in body) ||
      typeof body.active !== 'boolean'
    ) {
      writeJson(res, 400, {
        ok: false,
        code: 'INVALID_KILL_SWITCH_REQUEST',
        message: 'active must be a boolean.',
      });
      return true;
    }
    const killSwitch = setKillSwitch({
      active: body.active,
      activatedBy: getOperatorId(userAccount),
      reason: 'reason' in body && typeof body.reason === 'string' ? body.reason : null,
    });
    writeJson(res, 200, { ok: true, killSwitch });
    return true;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/risk/kill-switch') {
    writeJson(res, 200, { ok: true, killSwitch: getKillSwitch() });
    return true;
  }

  return false;
}
