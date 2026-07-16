import type {
  KillSwitchState,
  RiskParameters,
} from '../../../../../packages/shared-types/src/trading.ts';

const DEFAULT_RISK_PARAMETERS: RiskParameters = {
  maxPositionWeightPct: 20,
  maxDailyLossPct: 3,
  maxDrawdownPct: 10,
  requireApprovalAboveNotional: 25000,
};

const DEFAULT_KILL_SWITCH: KillSwitchState = {
  active: false,
  activatedAt: null,
  activatedBy: null,
  reason: null,
};

let riskParameters: RiskParameters = { ...DEFAULT_RISK_PARAMETERS };
let killSwitch: KillSwitchState = { ...DEFAULT_KILL_SWITCH };

export class RiskParameterError extends Error {}

function finiteNumber(value: unknown, key: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RiskParameterError(`${key} must be between ${min} and ${max}.`);
  }
  return value;
}

const validators: {
  [Key in keyof RiskParameters]: (value: unknown) => number;
} = {
  maxPositionWeightPct: (value) => finiteNumber(value, 'maxPositionWeightPct', 1, 100),
  maxDailyLossPct: (value) => finiteNumber(value, 'maxDailyLossPct', 0.1, 100),
  maxDrawdownPct: (value) => finiteNumber(value, 'maxDrawdownPct', 0.1, 100),
  requireApprovalAboveNotional: (value) =>
    finiteNumber(value, 'requireApprovalAboveNotional', 0, 1_000_000_000),
};

export function getRiskParameters(): RiskParameters {
  return { ...riskParameters };
}

export function updateRiskParameters(payload: unknown): RiskParameters {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new RiskParameterError('Risk parameters must be an object.');
  }

  const patch: Partial<RiskParameters> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!Object.hasOwn(validators, key)) {
      throw new RiskParameterError(`Unknown risk parameter: ${key}.`);
    }
    const riskKey = key as keyof RiskParameters;
    patch[riskKey] = validators[riskKey](value);
  }

  riskParameters = { ...riskParameters, ...patch };
  return getRiskParameters();
}

export function resetRiskParameters(): RiskParameters {
  riskParameters = { ...DEFAULT_RISK_PARAMETERS };
  return getRiskParameters();
}

export function getKillSwitch(): KillSwitchState {
  return { ...killSwitch };
}

export function setKillSwitch({
  active,
  activatedBy = null,
  reason = null,
}: {
  active: boolean;
  activatedBy?: string | null;
  reason?: string | null;
}): KillSwitchState {
  killSwitch = {
    active,
    activatedAt: active ? new Date().toISOString() : null,
    activatedBy,
    reason,
  };
  return getKillSwitch();
}

export function resetKillSwitch(): KillSwitchState {
  killSwitch = { ...DEFAULT_KILL_SWITCH };
  return getKillSwitch();
}
