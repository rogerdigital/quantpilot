import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateRuntimeEnv } from './check-runtime-env.js';

const simulated = {
  QUANTPILOT_TRADING_MODE: 'simulated',
  VITE_TRADING_MODE: 'simulated',
  VITE_MARKET_DATA_PROVIDER: 'simulated',
  VITE_BROKER_PROVIDER: 'simulated',
  BROKER_ADAPTER: 'simulated',
  ALPACA_USE_PAPER: 'true',
};

test('accepts the supported runtime matrix', () => {
  const cases = [
    simulated,
    {
      QUANTPILOT_TRADING_MODE: 'paper',
      VITE_TRADING_MODE: 'paper',
      VITE_MARKET_DATA_PROVIDER: 'alpaca',
      VITE_BROKER_PROVIDER: 'alpaca',
      BROKER_ADAPTER: 'alpaca',
      ALPACA_USE_PAPER: 'true',
      ALPACA_KEY_ID: 'paper-key',
      ALPACA_SECRET_KEY: 'paper-secret',
    },
    {
      QUANTPILOT_TRADING_MODE: 'live',
      VITE_TRADING_MODE: 'live',
      VITE_MARKET_DATA_PROVIDER: 'alpaca',
      VITE_BROKER_PROVIDER: 'alpaca',
      BROKER_ADAPTER: 'alpaca',
      ALPACA_USE_PAPER: 'false',
      ALPACA_KEY_ID: 'live-key',
      ALPACA_SECRET_KEY: 'live-secret',
      QUANTPILOT_LIVE_TRADING_ACK: 'I_UNDERSTAND_LIVE_TRADING_RISK',
    },
    {
      QUANTPILOT_TRADING_MODE: 'paper',
      VITE_TRADING_MODE: 'paper',
      VITE_MARKET_DATA_PROVIDER: 'custom-http',
      VITE_MARKET_DATA_HTTP_URL: 'https://market.example',
      VITE_BROKER_PROVIDER: 'custom-http',
      BROKER_ADAPTER: 'custom-http',
      BROKER_UPSTREAM_URL: 'https://broker.example',
    },
  ];

  for (const values of cases) {
    assert.deepEqual(validateRuntimeEnv(values).errors, []);
  }
});

test('rejects unsafe and mismatched runtime combinations', () => {
  const invalidCases = [
    {
      ...simulated,
      VITE_BROKER_PROVIDER: 'alpaca',
      BROKER_ADAPTER: 'alpaca',
      ALPACA_USE_PAPER: 'false',
      ALPACA_KEY_ID: 'key',
      ALPACA_SECRET_KEY: 'secret',
    },
    {
      ...simulated,
      QUANTPILOT_TRADING_MODE: 'live',
      VITE_TRADING_MODE: 'live',
      VITE_MARKET_DATA_PROVIDER: 'alpaca',
      VITE_BROKER_PROVIDER: 'alpaca',
      BROKER_ADAPTER: 'alpaca',
      ALPACA_USE_PAPER: 'false',
      ALPACA_KEY_ID: 'key',
      ALPACA_SECRET_KEY: 'secret',
    },
    {
      ...simulated,
      QUANTPILOT_TRADING_MODE: 'paper',
      VITE_TRADING_MODE: 'paper',
      VITE_MARKET_DATA_PROVIDER: 'custom-http',
      VITE_BROKER_PROVIDER: 'custom-http',
      BROKER_ADAPTER: 'custom-http',
    },
    {
      ...simulated,
      QUANTPILOT_TRADING_MODE: 'paper',
    },
    {
      ...simulated,
      QUANTPILOT_TRADING_MODE: undefined,
      VITE_TRADING_MODE: 'paper',
    },
    {
      ...simulated,
      QUANTPILOT_TRADING_MODE: 'paper',
      VITE_TRADING_MODE: undefined,
    },
    {
      ...simulated,
      VITE_BROKER_PROVIDER: 'custom-http',
      BROKER_ADAPTER: undefined,
    },
    {
      ...simulated,
      VITE_BROKER_PROVIDER: undefined,
      BROKER_ADAPTER: 'custom-http',
      BROKER_UPSTREAM_URL: 'https://broker.example',
    },
  ];

  for (const values of invalidCases) {
    assert.ok(validateRuntimeEnv(values).errors.length > 0);
  }
});

test('keeps every API path out of the hosted SPA fallback', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

  assert.equal(config.outputDirectory, 'apps/web/dist');
  assert.equal(config.rewrites[0].source, '/:path((?!api(?:/|$)).*)');
});

test('requires an external API base URL for Vercel SPA builds', () => {
  assert.ok(
    validateRuntimeEnv({ ...simulated, VERCEL: '1' }).errors.includes(
      'VITE_API_BASE_URL is required for hosted SPA builds'
    )
  );
  assert.deepEqual(
    validateRuntimeEnv({
      ...simulated,
      VERCEL: '1',
      VITE_API_BASE_URL: 'https://gateway.example',
    }).errors,
    []
  );
});

test('keeps gateway-only settings out of hosted SPA validation', () => {
  assert.deepEqual(
    validateRuntimeEnv({
      VERCEL: '1',
      VITE_API_BASE_URL: 'https://gateway.example',
      VITE_TRADING_MODE: 'paper',
      VITE_MARKET_DATA_PROVIDER: 'alpaca',
      VITE_BROKER_PROVIDER: 'alpaca',
    }).errors,
    []
  );
});

test('requires the hosted API base URL to be an absolute HTTP origin', () => {
  for (const VITE_API_BASE_URL of [
    'https://',
    'ftp://gateway.example',
    'https://gateway.example/path',
    'https://gateway.example?region=us',
    'https://gateway.example#status',
  ]) {
    assert.ok(
      validateRuntimeEnv({ ...simulated, VERCEL: '1', VITE_API_BASE_URL }).errors.length > 0,
      VITE_API_BASE_URL
    );
  }
});
