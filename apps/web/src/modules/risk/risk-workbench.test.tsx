// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRiskWorkbench } from './useRiskWorkbench.ts';

const mockFetchRiskWorkbench = vi.fn();

vi.mock('../../app/api/controlPlane.ts', () => ({
  fetchRiskWorkbench: (...args: unknown[]) => mockFetchRiskWorkbench(...args),
}));

describe('useRiskWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('clears a previous healthy snapshot while a refresh is pending', async () => {
    const healthy = {
      ok: true,
      generatedAt: '2026-06-14T10:00:00.000Z',
      posture: { status: 'healthy', title: 'Clear', detail: 'No blockers.' },
      summary: {
        openRiskEvents: 0,
        approvalRequired: 0,
        blockedExecutions: 0,
        brokerConnected: true,
      },
      parameters: {
        maxPositionWeightPct: 20,
        maxDailyLossPct: 3,
        maxDrawdownPct: 10,
        requireApprovalAboveNotional: 25000,
      },
      killSwitch: { active: false, activatedAt: null, activatedBy: null, reason: null },
      events: [],
    };
    mockFetchRiskWorkbench.mockResolvedValueOnce(healthy);
    const { result, rerender } = renderHook(({ refreshKey }) => useRiskWorkbench(refreshKey), {
      initialProps: { refreshKey: 'first' },
    });
    await waitFor(() => expect(result.current.data).toEqual(healthy));

    mockFetchRiskWorkbench.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ refreshKey: 'second' });

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.data).toBeNull();
  });
});

describe('KillSwitchPanel', () => {
  it('renders inactive state', async () => {
    const { KillSwitchPanel } = await import('./KillSwitchPanel.tsx');
    const html = renderToStaticMarkup(
      <KillSwitchPanel
        state={{ active: false, activatedAt: null, activatedBy: null, reason: null }}
        locale="en"
      />
    );
    expect(html).toContain('Inactive');
    expect(html).toContain('Server state');
  });

  it('renders active state with details', async () => {
    const { KillSwitchPanel } = await import('./KillSwitchPanel.tsx');
    const html = renderToStaticMarkup(
      <KillSwitchPanel
        state={{
          active: true,
          activatedAt: '2026-05-10T10:00:00Z',
          activatedBy: 'risk-mgr',
          reason: 'Flash crash',
        }}
        locale="en"
      />
    );
    expect(html).toContain('ACTIVE');
    expect(html).toContain('risk-mgr');
    expect(html).toContain('Flash crash');
  });
});
