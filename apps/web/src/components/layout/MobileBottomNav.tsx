import { NavLink } from 'react-router-dom';
import { copy, useLocale } from '../../modules/console/console.i18n.tsx';
import { listSidebarRoutes } from '../../modules/console/console.routes.tsx';
import { bottomNav, bottomNavItem, bottomNavItemActive } from './ConsoleChrome.css.ts';
import { MobileMoreMenu } from './MobileMoreMenu.tsx';
import { NavIcon } from './NavIcons.tsx';

const PRIMARY_ROUTE_IDS = new Set(['dashboard', 'market', 'trading', 'risk']);

export function MobileBottomNav() {
  const { locale } = useLocale();
  const routes = listSidebarRoutes().filter((route) => PRIMARY_ROUTE_IDS.has(route.id));
  const navigationLabel = locale === 'zh' ? '主导航' : 'Primary navigation';

  return (
    <nav className={bottomNav} aria-label={navigationLabel}>
      {routes.map((route) => (
        <NavLink
          key={route.path}
          to={route.path}
          className={({ isActive }) =>
            `${bottomNavItem}${isActive ? ` ${bottomNavItemActive}` : ''}`
          }
        >
          <NavIcon id={route.id} size={18} color="currentColor" />
          <span>{copy[locale].nav[route.id]}</span>
        </NavLink>
      ))}
      <MobileMoreMenu />
    </nav>
  );
}
