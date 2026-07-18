// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { LocaleProvider } from '../../modules/console/console.i18n.tsx';
import { MobileBottomNav } from './MobileBottomNav.tsx';

function renderMobileNavigation(initialPath = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocaleProvider>
        <MobileBottomNav />
      </LocaleProvider>
    </MemoryRouter>
  );
}

describe('compact console navigation', () => {
  beforeEach(() => {
    window.localStorage.setItem('quantpilot-locale', 'en');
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
