# 接入层说明

当前系统已经把“行情源”和“broker”抽成可替换 provider。

## 配置入口

- [runtime.ts](../apps/web/src/app/config/runtime.ts)
- [.env.example](../.env.example)
- [main.ts](../apps/api/src/main.ts)
- [alpaca.ts](../apps/api/src/gateways/alpaca.ts)

## 推荐接法

如果你希望项目以“半真实交易沙盒”的方式运行，推荐前端统一走：

```bash
VITE_BROKER_PROVIDER=custom-http
BROKER_ADAPTER=custom-http
BROKER_UPSTREAM_URL=https://broker.example.com
BROKER_UPSTREAM_API_KEY=
BROKER_UPSTREAM_AUTH_SCHEME=Bearer
```

浏览器端的 `custom-http` 与 `alpaca` provider 都访问 API base 下的 `/api/v1/broker`。本地开发默认由 Vite 同源代理；SPA 与 API 分离部署时，通过 `VITE_API_BASE_URL` 指向跨源 gateway。Node gateway 再通过 `BROKER_ADAPTER` 决定后端实际接 Alpaca 还是你自己的 HTTP broker。

## 行情 Provider

[marketData.ts](../apps/web/src/app/providers/marketData.ts) 当前支持：

- `simulated`
- `custom-http`
- `alpaca`

如果使用 `custom-http`，请求格式为：

- 方法：`GET`
- 参数：`symbols=AAPL,MSFT,NVDA,...`

期望返回：

```json
{
  "data": [
    {
      "symbol": "AAPL",
      "price": 212.8,
      "prevClose": 210.9,
      "high": 214.0,
      "low": 209.5,
      "volume": 1234567,
      "turnover": 262345678
    }
  ]
}
```

## Broker Provider

[broker.ts](../apps/web/src/app/providers/broker.ts) 当前支持：

- `simulated`
- `custom-http`
- `alpaca`

`custom-http` 与 `alpaca` 的浏览器端 broker 操作只走 API base 下的 `/api/v1/broker` 网关，不接受单独的浏览器端 broker URL 覆盖。

如果使用 `custom-http`，请求格式为：

- 方法：`POST`
- Body：订单批次 JSON

自定义上游地址和鉴权只通过服务端 `BROKER_UPSTREAM_URL`、`BROKER_UPSTREAM_API_KEY` 与 `BROKER_UPSTREAM_AUTH_SCHEME` 配置。不要把 broker 地址或密钥放进前端 `VITE_*` 变量。

请求体示例：

```json
{
  "timestamp": "2026-03-07T07:20:00.000Z",
  "orders": [
    {
      "account": "paper",
      "clientOrderId": "sandbox-live-buy-AAPL-12",
      "side": "BUY",
      "symbol": "AAPL",
      "qty": 12
    }
  ]
}
```

响应体最小格式：

```json
{
  "message": "accepted",
  "orders": [],
  "rejectedOrders": []
}
```

## 当前行为

- 行情网关失败时，回退到本地模拟行情
- broker 网关失败时，保留本地实盘账户模拟链路
- 页面侧边栏和总览页会显示当前 provider 与连接状态
- 远程 broker 下单会携带稳定的 `clientOrderId`
- 若一批订单出现部分成功，网关会返回 `orders` 和 `rejectedOrders`，前端保留未确认意图并继续跟踪
- `riskGuard` 触发时，live 账户也会生成对应的远程减仓意图

## Alpaca 说明

当前仓库已经接入一套真实官方 HTTP 协议，并且默认建议通过本地服务端网关访问：

- 行情：`https://data.alpaca.markets/v2/stocks/snapshots`
- 交易：`https://paper-api.alpaca.markets/v2/orders` 或 `https://api.alpaca.markets/v2/orders`

当前前端访问的 Alpaca 行情接口是：

- `/api/v1/alpaca/market/snapshots`
- `/api/v1/alpaca/market/bars`

所有 broker 变更统一通过服务端 mutation 接口，不开放 raw Alpaca mutation：

- `POST /api/v1/broker/orders`
- `DELETE /api/v1/broker/orders/:id`

只读 broker 接口为：

- `GET /api/v1/broker/health`
- `GET /api/v1/broker/state`

raw Alpaca order mutation 路由不对外开放。统一 mutation 会在访问上游前检查：

- 当前会话具有 `execution:approve` 权限；无 token 的本地 operator 保持现有完整权限
- `simulated` 模式不能连接远程 broker，且 simulated adapter 只能在本地运行
- `paper` / `live` 模式必须与 Alpaca paper / live endpoint 一致
- live 模式必须使用有效凭据并设置 `QUANTPILOT_LIVE_TRADING_ACK=I_UNDERSTAND_LIVE_TRADING_RISK`

这些接口由 [alpaca.ts](../apps/api/src/gateways/alpaca.ts) 执行安全检查并代理到实际 broker adapter。

## 启动方式

1. 复制 [.env.example](../.env.example) 为 `.env`
2. 选择 `BROKER_ADAPTER=alpaca` 或 `BROKER_ADAPTER=custom-http`
3. 如果使用 Alpaca，写入 Alpaca Key/Secret；如果使用自定义 broker，写入 `BROKER_UPSTREAM_URL` 与服务端密钥
4. 启动网关：`npm run gateway`
5. 启动前端：`npm run dev`

启动前建议先执行一次：

```bash
npm run check:runtime-env -- --env-file .env
```

开发环境下，Vite 只把 `/api/v1` 前缀代理到 `http://127.0.0.1:8787`。生产环境需分别部署静态 SPA 和 Node API gateway，并通过 `VITE_API_BASE_URL` 配置 gateway origin；gateway 必须允许 SPA origin。不要把 gateway 当作 Vite/Vercel 静态产物的一部分。
