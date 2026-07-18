import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { copy, useLocale } from '../../modules/console/console.i18n.tsx';
import { listSidebarRoutes } from '../../modules/console/console.routes.tsx';
import {
  bottomNavItem,
  bottomNavItemActive,
  bottomNavMoreWrap,
  mobileMoreMenu,
  mobileMoreMenuItem,
} from './ConsoleChrome.css.ts';
import { NavIcon } from './NavIcons.tsx';

const MORE_ROUTE_IDS = new Set(['strategies', 'backtest', 'execution', 'settings']);

function MoreIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

export function MobileMoreMenu() {
  const { locale } = useLocale();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const routes = listSidebarRoutes().filter((route) => MORE_ROUTE_IDS.has(route.id));
  const isActive = routes.some((route) => location.pathname.startsWith(route.path));
  const moreLabel = locale === 'zh' ? '更多' : 'More';
  const menuLabel = locale === 'zh' ? '更多导航' : 'More navigation';

  useEffect(() => {
    if (!open) return;

    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  return (
    <div className={bottomNavMoreWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={`${bottomNavItem}${isActive ? ` ${bottomNavItemActive}` : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="compact-more-menu"
        aria-current={isActive ? 'page' : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreIcon />
        <span>{moreLabel}</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id="compact-more-menu"
          className={mobileMoreMenu}
          role="menu"
          aria-label={menuLabel}
        >
          {routes.map((route) => (
            <NavLink
              key={route.path}
              to={route.path}
              role="menuitem"
              className={mobileMoreMenuItem}
              onClick={() => setOpen(false)}
            >
              <NavIcon id={route.id} size={18} color="currentColor" />
              <span>{copy[locale].nav[route.id]}</span>
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}
