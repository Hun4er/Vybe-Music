import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, Bell, Menu, Play } from 'lucide-react';
import { Button, IconButton } from '../common/Button.jsx';
import { useUiStore } from '../../store/uiStore.js';
import { useStartSession } from '../../hooks/useStartSession.js';
export function Topbar() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const start = useStartSession();
  const { toggleSidebar, openModal, sidebarOpen } = useUiStore();
  return (
    <header className="topbar">
      <div className="mobile-menu">
        <IconButton
          label="Open navigation"
          aria-expanded={sidebarOpen}
          onClick={toggleSidebar}
        >
          <Menu />
        </IconButton>
      </div>
      <Link to="/" className="wordmark">
        VYBE
      </Link>
      <form
        className="search-input"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          navigate(
            '/search' +
              (query.trim() ? '?q=' + encodeURIComponent(query.trim()) : ''),
          );
        }}
      >
        <Search size={18} />
        <input
          aria-label="Search songs, artists, or moods"
          placeholder="Search songs, artists, or moods…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </form>
      <Button
        variant="primary"
        className="start-button"
        onClick={() => start()}
      >
        <Play size={16} fill="currentColor" />
        <span>Start a Vibe Session</span>
      </Button>
      <IconButton
        label="Notifications"
        className="notification-button"
        onClick={() => openModal('notifications')}
      >
        <Bell size={19} />
      </IconButton>
      <IconButton
        label="Profile"
        className="profile-button"
        onClick={() => navigate('/profile')}
      >
        <img src="/artwork/home-0.jpg" alt="" />
      </IconButton>
    </header>
  );
}
