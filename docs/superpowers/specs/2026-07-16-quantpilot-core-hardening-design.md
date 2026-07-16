# QuantPilot Core Hardening Design

## Goal

在不增加页面、业务角色、数据源或机构级流程的前提下，把当前八个核心工作区收敛为真实、可验证、可安全执行的本地优先量化控制台。

## Product Boundary

保留现有 Dashboard、Market、Trading、Strategies、Backtest、Risk、Execution、Settings 八个工作区，以及 simulated、paper、live 三种当前已经存在的运行模式。live 模式不是本轮新增能力，但必须默认关闭，并由服务端统一安全门禁控制。

删除或隐藏没有真实后端闭环的研究治理、工作流、调度、组织权限、账户管理、事故恢复、通知中心、模拟 Level 2、VaR/CVaR 占位和机构级报告界面。删除展示面不代表新增替代系统。

## Architecture

### 1. One broker mutation path

浏览器只调用 `/api/v1/broker/*`。`/api/v1/alpaca/broker/*` 不再接受下单和撤单；Alpaca 仅作为统一 broker adapter 的内部实现。所有 broker mutation 在进入 adapter 前必须通过同一个服务端执行策略：权限、运行模式、live acknowledgement、paper/live endpoint 一致性、kill switch、订单 schema、风险评估和审批状态。

### 2. One risk state and one contract

Kill switch 与风险参数从路由局部变量迁移为共享的 API 进程内状态，由 Risk 页面、workbench、terminal order 和 broker mutation 共同读取。共享类型只保留后端真正消费的字段，所有更新采用显式解析和范围校验，不再使用 `Object.assign` 接受任意数据。

### 3. Real local runtime cycle

前端控制台的本地轮询直接调用现有 `advanceState(previousState, providers)`。不再通过返回原状态的伪 control-plane API。初始连接状态为 unknown/disconnected，live toggle 默认关闭；只有 provider 实际同步成功后才显示 connected/running。

### 4. Real backtest execution

`POST /api/v1/backtest/runs` 接受受控的策略、窗口、初始资金和 universe 参数，服务端生成 `BacktestConfig` 并调用现有 `runBacktestEngine`。客户端不能提交 metrics。缺失 bar 使用最近已知价格估值，但缺失日不产生新信号或成交。

### 5. Core-only page composition

- Dashboard：系统真相、组合摘要、待处理动作、最近事件。
- Market：标的摘要、历史行情、数据源与新鲜度；没有真实 L2 时不展示盘口事实。
- Trading：标的选择、图表、订单输入、风控反馈、订单结果。
- Strategies：策略目录、编辑、回测入口。
- Backtest：参数、运行、结果、比较、回到策略。
- Risk：风险姿态、限制、kill switch、风险事件。
- Execution：审批队列、订单、持仓、执行事件。
- Settings：运行模式、provider 状态、风险参数、语言和主题。

### 6. One responsive shell and one UI state vocabulary

使用 `ConsoleChrome.css.ts` 作为唯一 shell/breakpoint 来源。桌面保留 sidebar；1024px 以下提供移动/平板一级导航；390px 下使用五个入口和 More。所有页面共享 loading、empty、unavailable、error、stale、simulated、connected、disabled 状态组件和双语文案。

## Error Handling

- 订单、风险参数、策略数字字段和回测参数在 API 边界返回稳定的 400/403/409 错误，不通过 JavaScript 隐式类型转换。
- Broker batch 返回逐笔结果；已接受订单与失败订单同时可见，client order ID 在重试时保持稳定。
- 页面不再以生产感默认数据掩盖 404 或 provider failure；错误状态必须可见并提供重试。
- Vercel 只部署 SPA；完整产品部署必须明确要求独立 Node gateway URL。SPA 不再把 API HTML 响应视为成功。

## Testing Strategy

- `node:test`：live gate、kill switch、风险参数、审批状态、backtest API、broker partial success。
- Trading engine：oversell、missing bar、deterministic backtest results。
- Vitest + Testing Library：state cycle、research data contract、Settings unavailable state、tablet/mobile navigation、symbol selection、command palette focus、form validation、locale document language。
- Gateway smoke：启动真实 handler，确认关键 JSON content-type 和被删除路由的 404/405。
- 完成条件：`npm run verify` 通过，并将关键安全/契约测试加入 CI。

## Delivery Strategy

按五个阶段交付，每阶段保持可运行并独立提交：

1. Execution safety and financial correctness.
2. Core runtime and data contracts.
3. Product-surface reduction and truthful states.
4. Responsive, accessibility, and visual consistency.
5. Deployment, documentation, and regression gates.

每个阶段只在前一阶段验证通过后开始。禁止把纯视觉调整混入安全修复提交。
