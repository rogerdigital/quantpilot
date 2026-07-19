# QuantPilot Deployment

QuantPilot deployment is a small web console plus API gateway. The active scope supports `simulated`, `paper`, and gated `live` execution.

## Preflight

```bash
npm install
npm run verify
```

## Environment

Start from [.env.example](../.env.example).

Core variables:

- `VITE_REFRESH_MS`
  - Frontend refresh interval. Default: `5000`.
- `VITE_TRADING_MODE`
  - `simulated`, `paper`, or `live`. Must match `QUANTPILOT_TRADING_MODE` in a combined local environment.
- `VITE_API_BASE_URL`
  - Leave empty for the local Vite proxy. Hosted SPA builds require the absolute API gateway origin.
- `VITE_MARKET_DATA_PROVIDER`
  - `simulated`, `custom-http`, or `alpaca`.
- `VITE_MARKET_DATA_HTTP_URL`
  - Required only for `custom-http`.
- `VITE_BROKER_PROVIDER`
  - `simulated`, `custom-http`, or `alpaca`.
- `GATEWAY_PORT`
  - API gateway port. Default: `8787`.
- `QUANTPILOT_TRADING_MODE`
  - Server mode: `simulated`, `paper`, or `live`.

### Custom broker (gateway only)

- `BROKER_ADAPTER`
  - `simulated` (default), `custom-http`, or `alpaca`.
- `BROKER_UPSTREAM_URL`
  - Required when `BROKER_ADAPTER=custom-http`.
- `BROKER_UPSTREAM_API_KEY`
  - Optional server-only upstream API key.
- `BROKER_UPSTREAM_AUTH_SCHEME`
  - Upstream authorization scheme. Default: `Bearer`.

`VITE_BROKER_PROVIDER=custom-http` calls the unified `/api/v1/broker` path.
Local development uses the same-origin proxy; hosted builds prepend
`VITE_API_BASE_URL`. The browser never receives the upstream URL or credentials.

### Alpaca / live trading (gateway only)

- `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`
  - Alpaca API credentials. Never expose via `VITE_*`.
- `ALPACA_USE_PAPER`
  - `true` (default) targets the paper endpoint; `false` targets live.
- `QUANTPILOT_LIVE_TRADING_ACK`
  - Must equal `I_UNDERSTAND_LIVE_TRADING_RISK`. Live trading activates only when
    `QUANTPILOT_TRADING_MODE=live`, `ALPACA_USE_PAPER=false`, valid credentials are
    present, and this ack is set. If any gate is missing, live execution remains disabled.

Do not place broker secrets in `VITE_*` variables.

## Local Runtime

```bash
npm run gateway
npm run dev
```

Open:

```text
http://localhost:8080/
```

## Production Build

```bash
npm run build
```

The web build output is `apps/web/dist/`.

Vercel hosts only this SPA. Its rewrite sends non-API routes to `index.html` and
deliberately excludes `/api/v1/*`, so a missing or misconfigured gateway cannot
masquerade as a successful HTML API response.

Deploy the Node.js API gateway as a separate service, set its broker credentials
there, and set `VITE_API_BASE_URL` to that service's absolute origin during the
hosted SPA build. The gateway must allow the SPA origin through `CORS_ORIGINS`.
Local development keeps `VITE_API_BASE_URL` empty and proxies `/api/v1` from Vite
to `http://127.0.0.1:8787`.

## Unsupported Deployment Modes

The active scope does not support:

- background task processes
- compute queues
- team administration
- compliance reporting services
- autonomous assistant or LLM runtime services
