import { NavLink } from 'react-router-dom';
import { Home, Search, Bookmark, UserRound } from 'lucide-react';

export function MobileBottomNav() {
  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {[
        ['/', Home, 'Discover'],
        ['/search', Search, 'Search'],
        ['/library', Bookmark, 'Library'],
        ['/profile', UserRound, 'Profile'],
      ].map(([to, Icon, label]) => (
        <NavLink key={to} to={to} end={to === '/'}>
          <Icon size={20} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
