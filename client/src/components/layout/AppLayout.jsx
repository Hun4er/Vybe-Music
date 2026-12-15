import { Outlet, useLocation } from 'react-router-dom';
import { MotionConfig, motion as Motion, useReducedMotion } from 'motion/react';
import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import { GlobalModal } from './GlobalModal.jsx';
import { PersistentPlayer } from '../player/PersistentPlayer.jsx';
import { GlobalPlayerShell } from '../../features/player/GlobalPlayerShell.jsx';
import { MobileBottomNav } from '../navigation/MobileBottomNav.jsx';
import { usePlayerStore } from '../../store/playerStore.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { isRealPlayableTrack } from '../../utils/track.js';

export function AppLayout() {
  const reduceMotion = useReducedMotion();
  const { pathname } = useLocation();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const nowPlayingOpen = usePlayerStore((state) => state.nowPlayingOpen);
  const presentationMode = usePlayerStore((state) => state.presentationMode);

  const hasDockedNowPlaying =
    isRealPlayableTrack(currentTrack) &&
    nowPlayingOpen &&
    presentationMode === 'standard';

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Sidebar />
      <div
        className={`app-shell ${hasDockedNowPlaying ? 'has-now-playing' : ''}`}
      >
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
      <GlobalPlayerShell />
      <PersistentPlayer />
      {isMobile && <MobileBottomNav />}
      <GlobalModal />
    </MotionConfig>
  );
}
