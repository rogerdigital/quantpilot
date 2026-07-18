// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './console/routes/SettingsPage.tsx';

const mockFetchRiskParameters = vi.fn();
const mockFetchRuntimeHealth = vi.fn();
const mockSaveRiskParameters = vi.fn();
const mockResetRiskParametersToDefaults = vi.fn();
const mockUpdateToggle = vi.fn();
let mockLiveTrade = false;

vi.mock('../app/api/controlPlane.ts', () => ({
  fetchRiskParameters: (...args: unknown[]) => mockFetchRiskParameters(...args),
  fetchRuntimeHealth: (...args: unknown[]) => mockFetchRuntimeHealth(...args),
  saveRiskParameters: (...args: unknown[]) => mockSaveRiskParameters(...args),
  resetRiskParametersToDefaults: (...args: unknown[]) => mockResetRiskParametersToDefaults(...args),
}));

vi.mock('../modules/console/console.i18n.tsx', async () => {
  const actual = await vi.importActual<typeof import('../modules/console/console.i18n.tsx')>(
    '../modules/console/console.i18n.tsx'
  );
  return { ...actual, useLocale: () => ({ locale: 'en' as const, setLocale: vi.fn() }) };
});

vi.mock('../hooks/ThemeProvider.tsx', () => ({
  useThemeContext: () => ({
    mode: 'system',
    resolved: 'light',
    setTheme: vi.fn(),
    toggle: vi.fn(),
  }),
}));

vi.mock('../hooks/useMarketProviderStatus.ts', () => ({
  useMarketProviderStatus: () => ({
    status: {
      provider: 'simulated',
      connected: true,
      fallback: false,
      message: 'Market data connected.',
      asOf: new Date().toISOString(),
    },
  }),
}));

vi.mock('../store/trading-system/TradingSystemProvider.tsx', () => ({
  useTradingSystem: () => ({
    state: {
      mode: 'hybrid',
      routeCopy: 'Simulated execution route.',
      toggles: {
        autoTrade: false,
        liveTrade: mockLiveTrade,
        riskGuard: true,
        manualApproval: true,
      },
      config: {
        buyThreshold: 70,
        sellThreshold: 30,
        maxPositionWeight: 0.2,
        targetCashBuffer: 0.1,
      },
      integrationStatus: {
        marketData: {
          provider: 'simulated',
          label: 'Simulated Market',
          connected: true,
          message: 'Market ready.',
        },
        broker: {
          provider: 'simulated',
          label: 'Simulated Broker',
          connected: true,
          message: 'Broker ready.',
        },
      },
      controlPlane: { lastSyncAt: new Date().toISOString() },
    },
    hasPermission: () => true,
    actionGuardNotice: null,
    setMode: vi.fn(),
    updateToggle: mockUpdateToggle,
  }),
}));

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLiveTrade = false;
    mockFetchRiskParameters.mockResolvedValue({
      ok: true,
      parameters: {
        maxPositionWeightPct: 20,
        maxDailyLossPct: 3,
        maxDrawdownPct: 10,
        requireApprovalAboveNotional: 25000,
      },
    });
    mockFetchRuntimeHealth.mockResolvedValue({
      ok: true,
      tradingMode: 'simulated',
      brokerAdapter: 'simulated',
      brokerConfigured: true,
      liveTradingEnabled: false,
      liveTradingDisabledReason: 'Live trading acknowledgement is not enabled on the server.',
    });
    mockSaveRiskParameters.mockImplementation(async (parameters) => ({ ok: true, parameters }));
    mockResetRiskParametersToDefaults.mockResolvedValue({
      ok: true,
      parameters: {
        maxPositionWeightPct: 20,
        maxDailyLossPct: 3,
        maxDrawdownPct: 10,
        requireApprovalAboveNotional: 25000,
      },
    });
  });

  it('renders only supported runtime, risk, provider, locale, and theme controls', async () => {
    render(<SettingsPage />, { wrapper: MemoryRouter });

    expect(await screen.findByLabelText('Max Position Weight (%)')).toHaveValue(20);
    expect(screen.getByLabelText('Max Daily Loss (%)')).toHaveValue(3);
    expect(screen.getByLabelText('Max Drawdown (%)')).toHaveValue(10);
    expect(screen.getByLabelText('Approval Threshold')).toHaveValue(25000);
    expect(screen.getByText('System Mode')).toBeInTheDocument();
    expect(screen.getByText('Integrations')).toBeInTheDocument();
    expect(screen.getByLabelText('Locale')).toBeInTheDocument();
    expect(screen.getByLabelText('Theme')).toBeInTheDocument();
    expect(screen.queryByText('Account Profile')).not.toBeInTheDocument();
    expect(screen.queryByText('Organization')).not.toBeInTheDocument();
    expect(screen.queryByText(/Workspace Access/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Broker Binding/i)).not.toBeInTheDocument();
  });

  it('keeps live execution disabled and shows the server reason', async () => {
    render(<SettingsPage />, { wrapper: MemoryRouter });

    await waitFor(() => expect(mockFetchRuntimeHealth).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Allow live account execution')).toBeDisabled();
    expect(
      screen.getByText('Live trading acknowledgement is not enabled on the server.')
    ).toBeInTheDocument();
  });

  it('fails closed when runtime health is unavailable', async () => {
    mockFetchRuntimeHealth.mockRejectedValueOnce(new Error('offline'));
    render(<SettingsPage />, { wrapper: MemoryRouter });

    expect(await screen.findByLabelText('Allow live account execution')).toBeDisabled();
    expect(
      screen.getAllByText('Server live capability is unavailable. Live controls remain disabled.')
    ).not.toHaveLength(0);
  });

  it('clears a stale local live toggle when the server capability is disabled', async () => {
    mockLiveTrade = true;
    render(<SettingsPage />, { wrapper: MemoryRouter });

    await waitFor(() => expect(mockUpdateToggle).toHaveBeenCalledWith('liveTrade', false));
    expect(screen.getByLabelText('Allow live account execution')).not.toBeChecked();
  });

  it('does not enable live execution for an incomplete health payload', async () => {
    mockFetchRuntimeHealth.mockResolvedValueOnce({
      ok: true,
      tradingMode: 'live',
      brokerAdapter: 'alpaca',
      brokerConfigured: true,
    });
    render(<SettingsPage />, { wrapper: MemoryRouter });

    expect(await screen.findByLabelText('Allow live account execution')).toBeDisabled();
  });

  it('saves percentage values in the server contract units without conversion', async () => {
    render(<SettingsPage />, { wrapper: MemoryRouter });

    const maxPositionInput = await screen.findByLabelText('Max Position Weight (%)');
    fireEvent.change(maxPositionInput, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Risk Parameters' }));

    await waitFor(() =>
      expect(mockSaveRiskParameters).toHaveBeenCalledWith({
        maxPositionWeightPct: 25,
        maxDailyLossPct: 3,
        maxDrawdownPct: 10,
        requireApprovalAboveNotional: 25000,
      })
    );
  });
});
