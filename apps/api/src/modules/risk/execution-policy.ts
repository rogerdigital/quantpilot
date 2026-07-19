import type { GatewayConfig } from '../../gateways/alpaca-config.js';

export type ExecutionPolicyDecision =
  | { allowed: true }
  | { allowed: false; status: 403 | 409; code: string; message: string };

export interface ExecutionPolicyInput {
  config: GatewayConfig;
  permissions: readonly string[];
  killSwitchActive: boolean;
}

export function evaluateExecutionPolicy({
  config,
  permissions,
  killSwitchActive,
}: ExecutionPolicyInput): ExecutionPolicyDecision {
  if (!permissions.includes('execution:approve')) {
    return {
      allowed: false,
      status: 403,
      code: 'EXECUTION_PERMISSION_REQUIRED',
      message: 'The execution:approve permission is required for broker mutations.',
    };
  }

  if (killSwitchActive) {
    return {
      allowed: false,
      status: 409,
      code: 'KILL_SWITCH_ACTIVE',
      message: 'Broker mutations are disabled while the execution kill switch is active.',
    };
  }

  if (config.brokerAdapter === 'simulated') {
    return { allowed: true };
  }

  const isRemoteAdapter =
    config.brokerAdapter === 'alpaca' || config.brokerAdapter === 'custom-http';
  if (!isRemoteAdapter) {
    return { allowed: true };
  }

  if (config.brokerAdapter === 'alpaca' && !config.alpacaUsePaper && !config.liveTradingEnabled) {
    return {
      allowed: false,
      status: 409,
      code: 'LIVE_TRADING_DISABLED',
      message:
        'Live trading requires the live endpoint, credentials, and explicit risk acknowledgement.',
    };
  }

  if (config.tradingMode === 'simulated') {
    return {
      allowed: false,
      status: 409,
      code: 'TRADING_MODE_MISMATCH',
      message: 'Simulated trading mode cannot mutate a remote broker.',
    };
  }

  if (
    config.brokerAdapter === 'alpaca' &&
    ((config.tradingMode === 'paper' && !config.alpacaUsePaper) ||
      (config.tradingMode === 'live' && config.alpacaUsePaper))
  ) {
    return {
      allowed: false,
      status: 409,
      code: 'TRADING_MODE_MISMATCH',
      message: 'The configured Alpaca endpoint does not match the selected trading mode.',
    };
  }

  if (config.tradingMode === 'live' && !config.liveTradingEnabled) {
    return {
      allowed: false,
      status: 409,
      code: 'LIVE_TRADING_DISABLED',
      message:
        'Live trading requires the live endpoint, credentials, and explicit risk acknowledgement.',
    };
  }

  return { allowed: true };
}
