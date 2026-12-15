import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerStore } from '../store/playerStore.js';
import { EmptyState } from '../components/common/States.jsx';
import { Button } from '../components/common/Button.jsx';
import { canSwitchToVideo, isRealPlayableTrack } from '../utils/track.js';

export function NowPlayingPage() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const activeEngine = usePlayerStore((state) => state.activeEngine);
  const setNowPlayingOpen = usePlayerStore((state) => state.setNowPlayingOpen);
  const setPresentationMode = usePlayerStore(
    (state) => state.setPresentationMode,
  );
  const switchToVideo = usePlayerStore((state) => state.switchToVideo);

  const real = isRealPlayableTrack(currentTrack);

  useEffect(() => {
    if (real) {
      setNowPlayingOpen(true);
    }
  }, [real, setNowPlayingOpen]);

  return (
    <div className="account-page">
      {real ? (
        <section className="account-panel">
          <h1>Now Playing</h1>
          <p className="secondary">
            {activeEngine === 'audio'
              ? 'Authorized HTML5 audio playback is active. Audio continues even if you collapse the Now Playing panel.'
              : 'Official YouTube embedded video playback is active.'}
          </p>
          <div className="account-actions">
            {(activeEngine === 'video' || canSwitchToVideo(currentTrack)) && (
              <Button
                variant="primary"
                onClick={() => {
                  if (activeEngine !== 'video') switchToVideo();
                  setNowPlayingOpen(true);
                  setPresentationMode('expanded');
                }}
              >
                Expanded video mode
              </Button>
            )}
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
          title="No track playing yet"
          message="Play an authorized audio track from Discover or search for a music video on YouTube to start listening."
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
