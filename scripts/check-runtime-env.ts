import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDER_KINDS, TRADING_RUNTIME_MODES } from '../packages/shared-types/src/trading.js';

type EnvValues = Record<string, string | undefined>;

type ValidationOptions = {
  templateMode?: boolean;
};

const LIVE_ACK = 'I_UNDERSTAND_LIVE_TRADING_RISK';
const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const defaultEnvPath = existsSync(resolve(repoRoot, '.env'))
  ? resolve(repoRoot, '.env')
  : resolve(repoRoot, '.env.example');

function parseArgs(argv: string[]) {
  const options: Record<string, string | boolean> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) {
      options[key] = true;
      continue;
    }
    options[key] = next;
    index += 1;
  }
  return options;
}

function loadEnvFile(pathname: string): EnvValues {
  const text = readFileSync(pathname, 'utf8');
  const values: EnvValues = {};
  text.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const separator = trimmed.indexOf('=');
    if (separator === -1) return;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    values[key] = value;
  });
  return values;
}

function requireAllowed(
  errors: string[],
  values: EnvValues,
  key: string,
  allowed: readonly string[]
) {
  const value = values[key];
  if (value && !allowed.includes(value)) {
    errors.push(`${key} must be one of: ${allowed.join(', ')}`);
  }
}

function requirePositiveInteger(errors: string[], values: EnvValues, key: string) {
  const value = values[key];
  if (!value) return;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    errors.push(`${key} must be a positive integer`);
  }
}

function requireBooleanString(errors: string[], values: EnvValues, key: string) {
  const value = values[key];
  if (value && !['true', 'false'].includes(value.toLowerCase())) {
    errors.push(`${key} must be true or false`);
  }
}

function addConfigurationIssue(
  errors: string[],
  warnings: string[],
  templateMode: boolean,
  message: string
) {
  (templateMode ? warnings : errors).push(message);
}

function isHostedBuild(values: EnvValues) {
  return values.VERCEL === '1' || Boolean(values.VERCEL_ENV);
}

function isHttpOrigin(value: string) {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      Boolean(url.hostname) &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function validateRuntimeEnv(values: EnvValues, options: ValidationOptions = {}) {
  const templateMode = options.templateMode === true;
  const hostedBuild = isHostedBuild(values);
  const errors: string[] = [];
  const warnings: string[] = [];

  requireAllowed(errors, values, 'VITE_TRADING_MODE', TRADING_RUNTIME_MODES);
  requireAllowed(errors, values, 'VITE_MARKET_DATA_PROVIDER', PROVIDER_KINDS);
  requireAllowed(errors, values, 'VITE_BROKER_PROVIDER', PROVIDER_KINDS);
  requirePositiveInteger(errors, values, 'VITE_REFRESH_MS');
  if (!hostedBuild) {
    requireAllowed(errors, values, 'QUANTPILOT_TRADING_MODE', TRADING_RUNTIME_MODES);
    requireAllowed(errors, values, 'BROKER_ADAPTER', PROVIDER_KINDS);
    requirePositiveInteger(errors, values, 'GATEWAY_PORT');
    requireBooleanString(errors, values, 'ALPACA_USE_PAPER');
  }

  const tradingMode = values.QUANTPILOT_TRADING_MODE || 'simulated';
  const browserTradingMode = values.VITE_TRADING_MODE || 'simulated';
  const marketProvider = values.VITE_MARKET_DATA_PROVIDER || 'simulated';
  const browserBroker = values.VITE_BROKER_PROVIDER || 'simulated';
  const brokerAdapter = values.BROKER_ADAPTER || 'simulated';

  if (!hostedBuild && browserTradingMode !== tradingMode) {
    errors.push('VITE_TRADING_MODE must match QUANTPILOT_TRADING_MODE in a combined environment');
  }

  if (!hostedBuild && browserBroker !== brokerAdapter) {
    addConfigurationIssue(
      errors,
      warnings,
      templateMode,
      'VITE_BROKER_PROVIDER must match BROKER_ADAPTER'
    );
  }

  if (marketProvider === 'custom-http' && !values.VITE_MARKET_DATA_HTTP_URL) {
    addConfigurationIssue(
      errors,
      warnings,
      templateMode,
      'VITE_MARKET_DATA_HTTP_URL is required when VITE_MARKET_DATA_PROVIDER=custom-http'
    );
  }

  if (!hostedBuild && brokerAdapter === 'custom-http' && !values.BROKER_UPSTREAM_URL) {
    addConfigurationIssue(
      errors,
      warnings,
      templateMode,
      'BROKER_UPSTREAM_URL is required when BROKER_ADAPTER=custom-http'
    );
  }

  const usesAlpaca = !hostedBuild && (marketProvider === 'alpaca' || brokerAdapter === 'alpaca');
  if (usesAlpaca && (!values.ALPACA_KEY_ID || !values.ALPACA_SECRET_KEY)) {
    addConfigurationIssue(
      errors,
      warnings,
      templateMode,
      'ALPACA_KEY_ID and ALPACA_SECRET_KEY are required when using Alpaca'
    );
  }

  if (!hostedBuild && brokerAdapter === 'alpaca') {
    if (tradingMode === 'live' && values.ALPACA_USE_PAPER !== 'false') {
      errors.push('ALPACA_USE_PAPER must be false when live mode uses the Alpaca broker');
    }
    if (tradingMode !== 'live' && values.ALPACA_USE_PAPER === 'false') {
      errors.push('ALPACA_USE_PAPER=false is allowed only in live mode');
    }
  }

  if (!hostedBuild && tradingMode === 'live' && values.QUANTPILOT_LIVE_TRADING_ACK !== LIVE_ACK) {
    errors.push(`QUANTPILOT_LIVE_TRADING_ACK must equal ${LIVE_ACK} in live mode`);
  }

  if (hostedBuild && !values.VITE_API_BASE_URL) {
    errors.push('VITE_API_BASE_URL is required for hosted SPA builds');
  }
  if (values.VITE_API_BASE_URL && !isHttpOrigin(values.VITE_API_BASE_URL)) {
    errors.push('VITE_API_BASE_URL must be an absolute HTTP origin without a path, query, or hash');
  }

  return { errors, warnings };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const envPath = resolve(repoRoot, String(options['env-file'] || defaultEnvPath));
  if (!existsSync(envPath)) {
    throw new Error(`env file was not found: ${envPath}`);
  }

  const fileValues = loadEnvFile(envPath);
  const values = { ...fileValues, ...process.env };
  const result = validateRuntimeEnv(values, {
    templateMode: basename(envPath).includes('.example'),
  });

  if (result.errors.length) {
    console.error(`Runtime environment check failed for ${envPath}:`);
    for (const item of result.errors) console.error(`- ${item}`);
    process.exitCode = 1;
    return;
  }

  console.info(`Runtime environment check passed for ${envPath}.`);
  if (result.warnings.length) {
    console.info('Warnings:');
    for (const item of result.warnings) console.info(`- ${item}`);
  }
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';
if (entrypoint === fileURLToPath(import.meta.url)) {
  main();
}
