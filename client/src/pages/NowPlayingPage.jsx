import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerStore } from '../store/playerStore.js';
import { EmptyState } from '../components/common/States.jsx';
import { Button } from '../components/common/Button.jsx';
import { isYouTubeTrack } from '../utils/track.js';

export function NowPlayingPage() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const setNowPlayingOpen = usePlayerStore((state) => state.setNowPlayingOpen);
  const setPresentationMode = usePlayerStore(
    (state) => state.setPresentationMode,
  );

  useEffect(() => {
    if (isYouTubeTrack(currentTrack)) {
      setNowPlayingOpen(true);
    }
  }, [currentTrack, setNowPlayingOpen]);

  return (
    <div className="account-page">
      {isYouTubeTrack(currentTrack) ? (
        <section className="account-panel">
          <h1>Now Playing</h1>
          <p className="secondary">
            Official YouTube playback is open in the player view. Switch between
            Standard, Expanded video, and Immersive Vibe modes without
            interrupting playback.
          </p>
          <div className="account-actions">
            <Button
              variant="primary"
              onClick={() => {
                setNowPlayingOpen(true);
                setPresentationMode('expanded');
              }}
            >
              Expanded video mode
            </Button>
            <Button
              onClick={() => {
                setNowPlayingOpen(true);
                setPresentationMode('immersive');
              }}
            >
              Immersive Vibe mode
            </Button>
            <Link className="btn btn-secondary" to="/queue">
              Manage queue
            </Link>
          </div>
        </section>
      ) : (
        <EmptyState
          title="No YouTube track active"
          message="Search for a real track on YouTube or open a Vibe Session to start listening."
          action={
            <Link className="btn btn-primary" to="/search">
              Search music
            </Link>
          }
        />
      )}
    </div>
  );
}
