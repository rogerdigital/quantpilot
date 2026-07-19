# QuantPilot Operations Handbook

This handbook covers the lightweight local development and smoke-test flow for QuantPilot.

## Scope

QuantPilot operations are intentionally small:

- Start the API gateway.
- Start the web console.
- Confirm the API gateway is reachable.
- Confirm the runtime mode (`simulated`, `paper`, or `live`) is selected.
- Use the kill switch when execution should be blocked.

This handbook does not cover background task processes, compute queues, reporting services or team administration.

## Startup Checklist

```bash
npm install
npm run typecheck
npm run gateway
npm run dev
```

Open:

```text
http://localhost:8080/
```

The Vite development server proxies only `/api/v1` requests to the gateway at `http://127.0.0.1:8787`. Broker mutations use `POST /api/v1/broker/orders` and `DELETE /api/v1/broker/orders/:id`; raw Alpaca mutation routes are not exposed.

Expected:

- Dashboard renders.
- API health route returns ok.
- Settings shows `simulated`, `paper`, or `live`.
- Live trading is exposed only when all live gates are satisfied.

## Verification Commands

Use these during development:

```bash
npm run test:api
npm run test:web
npm run test:engine
npm run test:e2e
npm run typecheck
npm run build
```

Use the full gate before merging:

```bash
npm run verify
```

## Runtime Modes

Supported:

- `simulated`
- `paper`
- `live` (off by default)

Live trading requires all four gates:

1. `QUANTPILOT_TRADING_MODE=live`
2. `ALPACA_USE_PAPER=false`
3. Valid `ALPACA_KEY_ID` and `ALPACA_SECRET_KEY` credentials
4. `QUANTPILOT_LIVE_TRADING_ACK=I_UNDERSTAND_LIVE_TRADING_RISK`

If live trading activates without all four gates satisfied, treat it as a safety bug.

## Deployment Boundary

Deploy the web console as a static SPA and the Node gateway as a separate API service. Route the deployed SPA's `/api/v1` traffic to the gateway. The SPA host does not execute the gateway and must never receive broker credentials.

## Recovery

If the app fails locally:

1. Stop gateway and web dev server.
2. Run `npm run typecheck`.
3. Run the affected test command.
4. Check `.env` values against `.env.example`.
5. Restart `npm run gateway` and `npm run dev`.

For local state issues, restart the API gateway and web dev server after preserving any state you still need.
