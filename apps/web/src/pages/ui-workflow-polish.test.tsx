// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncState } from '../components/common/AsyncState.tsx';
import { ExecutionPage } from './console/routes/ExecutionPage.tsx';
import { MarketPage } from './console/routes/MarketPage.tsx';
import { OverviewPage } from './console/routes/OverviewPage.tsx';
import { RiskCommandSummary } from './risk/RiskPage.tsx';
import { TradingPage } from './trading/TradingPage.tsx';

const mockGoToSettings = vi.fn();
let mockCycle = 1;
let mockLastSyncAt = new Date().toISOString();
let mockLastStatus = 'SUCCESS';
let mockEngineStatus = 'LIVE EXECUTION';
let mockMarketConnected = true;
let mockBrokerConnected = true;

const stockStates = [
  {
    symbol: 'AAPL',
    name: 'Apple',
    price: 210,
    prevClose: 200,
    signal: 'BUY',
    score: 84.2,
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft',
    price: 390,
    prevClose: 400,
    signal: 'SELL',
    score: 38.6,
  },
  {
    symbol: 'NVDA',
    name: 'Nvidia',
    price: 920,
    prevClose: 900,
    signal: 'HOLD',
    score: 59.1,
  },
];

const accountState = {
  nav: 100_000,
  cash: 50_000,
  exposure: 42.5,
  holdings: {},
  orders: [],
  equitySeries: [],
};

vi.mock('../store/trading-system/TradingSystemProvider.tsx', () => ({
  useTradingSystem: () => ({
    state: {
      cycle: mockCycle,
      marketClock: '2026-06-14 10:00',
      mode: 'autopilot',
      engineStatus: mockEngineStatus,
      riskLevel: 'NORMAL',
      decisionSummary: 'Hold risk posture',
      decisionCopy: 'No execution handoff requires escalation.',
      routeCopy: 'Monitor the command desk before submitting new plans.',
      toggles: {
        autoTrade: true,
        liveTrade: false,
        riskGuard: true,
        manualApproval: true,
      },
      stockStates,
      accounts: {
        paper: { ...accountState, nav: 120_000, exposure: 35.2 },
        live: { ...accountState, nav: 80_000, exposure: 28.4 },
      },
      approvalQueue: [{ id: 'approval-1' }],
      activityLog: [{ id: 'activity-1', title: 'Risk scan completed' }],
      integrationStatus: {
        marketData: {
          provider: 'simulated',
          label: 'Simulated Market',
          connected: mockMarketConnected,
          message: 'Market cycle synchronized.',
        },
        broker: {
          provider: 'simulated',
          label: 'Simulated Broker',
          connected: mockBrokerConnected,
          message: 'Broker cycle synchronized.',
        },
      },
      controlPlane: {
        lastSyncAt: mockLastSyncAt,
        lastStatus: mockLastStatus,
      },
    },
    approveLiveIntent: vi.fn(),
    rejectLiveIntent: vi.fn(),
    cancelLiveOrder: vi.fn(),
    hasPermission: () => true,
    actionGuardNotice: null,
    refreshData: vi.fn(),
  }),
}));

vi.mock('../modules/console/console.i18n.tsx', async () => {
  const actual = await vi.importActual<typeof import('../modules/console/console.i18n.tsx')>(
    '../modules/console/console.i18n.tsx'
  );
  return {
    ...actual,
    useLocale: () => ({ locale: 'zh' as const }),
  };
});

vi.mock('../modules/console/console.hooks.ts', async () => {
  const actual = await vi.importActual<typeof import('../modules/console/console.hooks.ts')>(
    '../modules/console/console.hooks.ts'
  );
  return {
    ...actual,
    useSettingsNavigation: () => mockGoToSettings,
    useSummary: () => ({
      paper: { nav: 120_000, exposure: 35.2 },
      live: { nav: 80_000, exposure: 28.4 },
      totalNav: 200_000,
      totalPnlPct: 2.35,
      positionCount: 5,
    }),
  };
});

vi.mock('../hooks/useLatestBrokerSnapshot.ts', () => ({
  useLatestBrokerSnapshot: () => ({
    snapshot: {
      connected: true,
      account: { equity: 80_000 },
    },
  }),
}));

vi.mock('../hooks/useMarketProviderStatus.ts', () => ({
  useMarketProviderStatus: () => ({
    status: {
      connected: true,
      fallback: false,
    },
  }),
}));

vi.mock('../hooks/useMonitoringStatus.ts', () => ({
  useMonitoringStatus: () => ({
    loading: false,
    status: {
      status: 'healthy',
      generatedAt: '2026-06-14T10:00:00.000Z',
      services: {
        worker: { lagSeconds: 1 },
        workflows: { queued: 0, running: 1, retryScheduled: 0 },
        queues: { pendingNotificationJobs: 0, pendingRiskScanJobs: 0 },
      },
      alerts: [],
      recent: {
        latestWorkerHeartbeat: { createdAt: '2026-06-14T10:00:00.000Z' },
      },
    },
  }),
}));

vi.mock('../components/layout/ConsoleChrome.tsx', () => ({
  ChartCanvas: ({ kind }: { kind: string }) => <div data-chart-kind={kind} />,
  EmptyState: ({ message }: { message: string }) => <div>{message}</div>,
  SectionHeader: ({ routeKey }: { routeKey: string }) => <header>{routeKey}</header>,
  TabPanel: ({ tabs }: { tabs: Array<{ key: string; label: string; content: JSX.Element }> }) => (
    <div>
      {tabs.map((tab) => (
        <section key={tab.key}>
          <h2>{tab.label}</h2>
          {tab.content}
        </section>
      ))}
    </div>
  ),
  TopMeta: () => <div data-testid="top-meta" />,
}));

vi.mock('../hooks/useOhlcvData.ts', () => ({
  useOhlcvData: () => ({
    bars: [],
    loading: false,
    error: null,
  }),
}));

vi.mock('../components/charts/CandlestickChart.tsx', () => ({
  CandlestickChart: () => <div data-testid="candlestick-chart" />,
}));

vi.mock('../modules/console/trading.service.ts', () => ({
  submitTerminalOrder: vi.fn(),
}));

describe('UI workflow polish', () => {
  beforeEach(() => {
    mockCycle = 1;
    mockLastSyncAt = new Date().toISOString();
    mockLastStatus = 'SUCCESS';
    mockEngineStatus = 'LIVE EXECUTION';
    mockMarketConnected = true;
    mockBrokerConnected = true;
  });

  it('renders one primary portfolio summary before secondary command details', () => {
    const html = renderToStaticMarkup(<OverviewPage />);

    expect(html).toContain('data-overview-primary-summary="true"');
    expect(html.match(/¥200,000/g) || []).toHaveLength(1);
    expect(html).toContain('核心运行状态');
  });

  it('keeps dashboard state unknown before the first successful cycle', () => {
    mockCycle = 0;
    mockLastSyncAt = '';
    mockLastStatus = 'IDLE';
    mockEngineStatus = 'LIVE EXECUTION';
    mockMarketConnected = true;
    mockBrokerConnected = true;

    const html = renderToStaticMarkup(<OverviewPage />);

    expect(html).toContain('等待首次同步');
    expect(html).not.toContain('LIVE EXECUTION');
    expect(html).not.toContain('Worker');
    expect(html).not.toContain('Workflow');
  });

  it('does not report runtime ready when a completed cycle is disconnected', () => {
    mockCycle = 1;
    mockLastStatus = 'DEGRADED';
    mockMarketConnected = false;
    mockBrokerConnected = true;

    const html = renderToStaticMarkup(<OverviewPage />);

    expect(html).toContain('当前周期不可用');
    expect(html).not.toContain('LIVE EXECUTION');
  });

  it('shows an error instead of loading when the first synchronization fails', () => {
    mockCycle = 0;
    mockLastSyncAt = '';
    mockLastStatus = 'FAILED';

    const html = renderToStaticMarkup(<OverviewPage />);

    expect(html).toContain('同步失败');
    expect(html).toContain('重试');
    expect(html).not.toContain('等待首次同步');
  });

  it('marks a successful but expired control-plane snapshot as stale', () => {
    mockLastSyncAt = new Date(Date.now() - 61_000).toISOString();

    const html = renderToStaticMarkup(<MarketPage />);

    expect(html).toContain('数据已过期');
    expect(html).toContain('最近同步已过期');
    expect(html).not.toContain('Simulated Market');
  });

  it('shows only truthful market price and provider surfaces', () => {
    const html = renderToStaticMarkup(<MarketPage />);

    expect(html).toContain('模拟行情');
    expect(html).toContain('行情周期已同步。');
    expect(html).not.toMatch(/Level 2|Order Book|Depth Chart|实时更新|Bid Size|Ask Size/);
  });

  it('keeps market provider identity unknown before the first successful cycle', () => {
    mockCycle = 0;
    mockLastSyncAt = '';
    mockLastStatus = 'IDLE';
    const html = renderToStaticMarkup(<MarketPage />);

    expect(html).toContain('等待首次同步');
    expect(html).not.toContain('Simulated Market');
    expect(html).not.toContain('ONLINE');
  });

  it('renders trading context inside the chart decision strip instead of a separate stats row', () => {
    const html = renderToStaticMarkup(<TradingPage />);

    expect(html).toContain('data-trading-decision-strip="true"');
    expect(html).toContain('风险预检');
    expect(html).not.toContain('今日信号');
    expect(html).not.toContain('++5.00%');
  });

  it('keeps symbol selection available when the watchlist is hidden', () => {
    render(<TradingPage />);

    const symbolSelect = screen.getByRole('combobox', { name: '选择标的' });
    expect(symbolSelect).toHaveValue('AAPL');

    fireEvent.change(symbolSelect, { target: { value: 'MSFT' } });

    expect(symbolSelect).toHaveValue('MSFT');
    expect(screen.getByPlaceholderText('390.00')).toBeInTheDocument();
  });

  it('labels order inputs and supports Space on watchlist rows', () => {
    render(<TradingPage />);

    expect(screen.getByRole('spinbutton', { name: '限价' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: '数量 (股)' })).toBeInTheDocument();

    const microsoftRow = screen.getByRole('button', {
      name: /MSFT Microsoft 390\.00 -2\.50%/,
    });
    fireEvent.keyDown(microsoftRow, { key: ' ' });

    expect(screen.getByRole('combobox', { name: '选择标的' })).toHaveValue('MSFT');
    expect(screen.getByPlaceholderText('390.00')).toBeInTheDocument();
  });

  it('never reports trading allowed while the kill switch is active', () => {
    const html = renderToStaticMarkup(
      <RiskCommandSummary
        locale="zh"
        postureStatus="healthy"
        postureTitle="组合风险正常"
        postureDetail="服务端熔断已激活。"
        killSwitchActive={true}
        approvalRequired={2}
        blockedExecutions={1}
        openRiskEvents={0}
        brokerConnected={true}
      />
    );

    expect(html).toContain('data-risk-command-summary="true"');
    expect(html).toContain('暂停交易');
    expect(html).not.toContain('当前可交易');
    expect(html).toContain('3');
  });

  it('does not claim approval is required when risk events alone cause a warning', () => {
    const html = renderToStaticMarkup(
      <RiskCommandSummary
        locale="zh"
        postureStatus="warn"
        postureTitle="存在风险事件"
        postureDetail="需要复核当前风险事件。"
        killSwitchActive={false}
        approvalRequired={0}
        blockedExecutions={0}
        openRiskEvents={1}
        brokerConnected={true}
      />
    );

    expect(html).toContain('需要关注');
    expect(html).not.toContain('需要审批');
  });

  it('limits execution to approvals, orders, positions, and events', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ExecutionPage />
      </MemoryRouter>
    );

    expect(html).toContain('待审批订单');
    expect(html).toContain('模拟订单');
    expect(html).toContain('实盘订单');
    expect(html).toContain('模拟持仓');
    expect(html).toContain('实盘持仓');
    expect(html).toContain('执行事件');
    expect(html).not.toMatch(
      /Workflow|Scheduler|Worker|Notification Center|Incident|Smart Router|Algo Orders/
    );
  });
});

describe('shared async states', () => {
  it('renders icon, text label, heading, and message for every state kind', () => {
    const cases = [
      ['loading', 'Loading market data'],
      ['error', 'Market data unavailable'],
      ['empty', 'No execution plans'],
      ['stale', 'Last sync is stale'],
      ['unavailable', 'Account management is unavailable'],
    ] as const;

    for (const [kind, message] of cases) {
      const html = renderToStaticMarkup(<AsyncState kind={kind} message={message} locale="en" />);
      expect(html).toContain(`data-async-kind="${kind}"`);
      expect(html).toContain('data-async-icon="true"');
      expect(html).toContain('data-async-label="true"');
      expect(html).toContain('<h3');
      expect(html).toContain(message);
    }
  });

  it('offers retry only when a retry callback is provided', () => {
    const retry = vi.fn();
    const { rerender } = render(
      <AsyncState kind="error" message="Market data unavailable" locale="en" onRetry={retry} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();

    rerender(<AsyncState kind="empty" message="No data" locale="en" />);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
