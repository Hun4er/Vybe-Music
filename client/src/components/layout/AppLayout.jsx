import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { MotionConfig, motion as Motion, useReducedMotion } from 'motion/react';
import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import { GlobalModal } from './GlobalModal.jsx';
import { PersistentPlayer } from '../player/PersistentPlayer.jsx';
import { usePlayerStore } from '../../store/playerStore.js';
export function AppLayout() {
  const reduceMotion = useReducedMotion();
  const { pathname } = useLocation();
  useEffect(() => {
    const timer = setInterval(() => {
      const player = usePlayerStore.getState();
      if (player.status !== 'playing') return;
      if (player.position >= player.duration) player.pause();
      else player.seek(player.position + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Sidebar />
      <div className="app-shell">
        <Topbar />
        <Motion.main
          id="main-content"
          tabIndex="-1"
          key={pathname}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
        >
          <Outlet />
        </Motion.main>
      </div>
      <PersistentPlayer />
      <GlobalModal />
    </MotionConfig>
  );
}
