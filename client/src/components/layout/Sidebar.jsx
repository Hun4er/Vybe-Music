import { NavLink } from 'react-router-dom';
import {
  AudioLines,
  Home,
  Search,
  Bookmark,
  X,
  Settings,
  History,
  UserRound,
} from 'lucide-react';
import { useUiStore } from '../../store/uiStore.js';
import { IconButton } from '../common/Button.jsx';
export function Sidebar() {
  const { sidebarOpen, closeSidebar } = useUiStore();
  return (
    <>
      {sidebarOpen && (
        <button
          className="nav-backdrop"
          aria-label="Close navigation"
          onClick={closeSidebar}
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand-mark" aria-label="VYBE">
          <AudioLines size={24} />
        </div>
        <div className="mobile-close">
          <IconButton label="Close navigation" onClick={closeSidebar}>
            <X />
          </IconButton>
        </div>
        <nav aria-label="Primary navigation">
          {[
            ['/', Home, 'Discover'],
            ['/search', Search, 'Search'],
            ['/session', AudioLines, 'Your Sessions'],
            ['/library', Bookmark, 'Saved'],
            ['/history', History, 'History'],
            ['/profile', UserRound, 'Profile'],
          ].map(([to, Icon, label]) => (
            <NavLink key={to} to={to} end={to === '/'} onClick={closeSidebar}>
              <Icon size={23} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <NavLink
          to="/settings"
          className="sidebar-settings"
          aria-label="Settings"
          onClick={closeSidebar}
        >
          <Settings size={20} />
        </NavLink>
      </aside>
    </>
  );
}
