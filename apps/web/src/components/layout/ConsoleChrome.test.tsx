// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider, useLocale } from '../../modules/console/console.i18n.tsx';
import { CommandPalette } from '../command-palette/CommandPalette.tsx';
import { shellBreakpoints } from './ConsoleChrome.css.ts';
import { GlobalToolbar, TabPanel } from './ConsoleChrome.tsx';
import { MobileBottomNav } from './MobileBottomNav.tsx';

vi.mock('../../hooks/ThemeProvider.tsx', () => ({
  useThemeContext: () => ({
    mode: 'system',
    resolved: 'light',
    setTheme: vi.fn(),
  }),
}));

vi.mock('../../modules/console/console.hooks.ts', () => ({
  useSettingsNavigation: () => vi.fn(),
}));

vi.mock('../../store/trading-system/TradingSystemProvider.tsx', () => ({
  useTradingSystem: () => ({
    state: {
      cycle: 0,
      mode: 'manual',
      engineStatus: 'DEGRADED',
      controlPlane: { lastStatus: 'IDLE', lastSyncAt: '' },
      integrationStatus: {
        marketData: { connected: false },
        broker: { connected: false },
      },
    },
  }),
}));

function renderMobileNavigation(initialPath = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocaleProvider>
        <MobileBottomNav />
      </LocaleProvider>
    </MemoryRouter>
  );
}

function CommandPaletteHarness() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open commands
      </button>
      {open ? (
        <CommandPalette locale="en" opener={triggerRef.current} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function LocaleSwitchHarness() {
  const { setLocale } = useLocale();
  return (
    <button type="button" onClick={() => setLocale('zh')}>
      Switch to Chinese
    </button>
  );
}

describe('compact console navigation', () => {
  beforeEach(() => {
    window.localStorage.setItem('quantpilot-locale', 'en');
  });

  it('keeps the shared shell breakpoints aligned with tablet and mobile navigation', () => {
    expect(shellBreakpoints.compact).toBe('screen and (max-width: 1024px)');
    expect(shellBreakpoints.mobile).toBe('screen and (max-width: 640px)');
  });

  it('keeps five primary destinations visible and every console route reachable', () => {
    renderMobileNavigation();

    const navigation = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(navigation).getAllByRole('link')).toHaveLength(4);
    expect(within(navigation).getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    );
    expect(within(navigation).getByRole('link', { name: 'Market' })).toHaveAttribute(
      'href',
      '/market'
    );
    expect(within(navigation).getByRole('link', { name: 'Trading' })).toHaveAttribute(
      'href',
      '/trading'
    );
    expect(within(navigation).getByRole('link', { name: 'Risk' })).toHaveAttribute('href', '/risk');

    const moreButton = within(navigation).getByRole('button', { name: 'More' });
    expect(moreButton).toHaveAttribute('aria-haspopup', 'menu');
    expect(moreButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(moreButton);

    const menu = screen.getByRole('menu', { name: 'More navigation' });
    expect(within(menu).getByRole('menuitem', { name: 'Strategies' })).toHaveFocus();
    const expectedRoutes = [
      ['Strategies', '/strategies'],
      ['Backtest', '/backtest'],
      ['Execution', '/execution'],
      ['Settings', '/settings'],
    ] as const;
    for (const [name, path] of expectedRoutes) {
      expect(within(menu).getByRole('menuitem', { name })).toHaveAttribute('href', path);
    }
  });

  it('closes the More menu with Escape and restores focus', () => {
    renderMobileNavigation('/strategies');

    const moreButton = screen.getByRole('button', { name: 'More' });
    fireEvent.click(moreButton);
    expect(screen.getByRole('menu', { name: 'More navigation' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('menu', { name: 'More navigation' })).not.toBeInTheDocument();
    expect(moreButton).toHaveFocus();
  });

  it('marks More active on secondary routes and closes after navigation', () => {
    renderMobileNavigation('/strategies');

    const moreButton = screen.getByRole('button', { name: 'More' });
    expect(moreButton).toHaveAttribute('aria-current', 'page');
    fireEvent.click(moreButton);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Backtest' }));

    expect(screen.queryByRole('menu', { name: 'More navigation' })).not.toBeInTheDocument();
  });
});

describe('console interaction semantics', () => {
  beforeEach(() => {
    window.localStorage.setItem('quantpilot-locale', 'en');
  });

  it('focuses and traps the command palette, then restores focus on Escape', () => {
    render(
      <MemoryRouter>
        <CommandPaletteHarness />
      </MemoryRouter>
    );

    const trigger = screen.getByRole('button', { name: 'Open commands' });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Command palette' });
    const search = screen.getByRole('textbox', { name: 'Search commands' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(search).toHaveFocus();

    const focusableButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
    const lastButton = focusableButtons.at(-1);
    lastButton?.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(search).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('gives the theme trigger a localized accessible name', () => {
    render(
      <MemoryRouter>
        <LocaleProvider>
          <GlobalToolbar onCommandOpen={vi.fn()} />
        </LocaleProvider>
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: 'Theme' })).toBeInTheDocument();
  });

  it('updates the document language when locale changes', () => {
    render(
      <LocaleProvider>
        <LocaleSwitchHarness />
      </LocaleProvider>
    );

    expect(document.documentElement).toHaveAttribute('lang', 'en');
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Chinese' }));
    expect(document.documentElement).toHaveAttribute('lang', 'zh-CN');
  });

  it('uses roving tab focus and arrow navigation for tabs', () => {
    render(
      <TabPanel
        tabs={[
          { key: 'positions', label: 'Positions', content: <div>Position content</div> },
          { key: 'orders', label: 'Orders', content: <div>Order content</div> },
        ]}
      />
    );

    const positions = screen.getByRole('tab', { name: 'Positions' });
    const orders = screen.getByRole('tab', { name: 'Orders' });
    expect(positions).toHaveAttribute('tabindex', '0');
    expect(orders).toHaveAttribute('tabindex', '-1');
    expect(positions).toHaveAttribute('aria-controls');
    for (const tab of [positions, orders]) {
      const panelId = tab.getAttribute('aria-controls');
      expect(panelId).toBeTruthy();
      expect(document.getElementById(panelId ?? '')).toHaveAttribute('role', 'tabpanel');
    }

    positions.focus();
    fireEvent.keyDown(positions, { key: 'ArrowRight' });
    expect(orders).toHaveFocus();
    expect(orders).toHaveAttribute('aria-selected', 'true');
    expect(
      document.getElementById(positions.getAttribute('aria-controls') ?? '')
    ).not.toBeVisible();
    expect(document.getElementById(orders.getAttribute('aria-controls') ?? '')).toBeVisible();
  });
});
