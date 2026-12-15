import { useParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { SessionHeader } from '../components/vibe/SessionHeader.jsx';
import { PlayerContainer } from '../components/player/PlayerContainer.jsx';
import { VibeModeSelector } from '../components/vibe/VibeModeSelector.jsx';
import { RecommendationQueue } from '../components/music/RecommendationQueue.jsx';
import { usePlayerStore } from '../store/playerStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { EmptyState } from '../components/common/States.jsx';
import { Button } from '../components/common/Button.jsx';
import { useStartSession } from '../hooks/useStartSession.js';
import { Feedback } from '../features/common/AccountUI.jsx';
import { useAuthStore } from '../store/auth.store.js';
import { libraryService } from '../services/library.service.js';
import { trackService } from '../services/track.service.js';
import { musicService } from '../services/music.service.js';
import { apiMessage } from '../services/api.js';
import {
  canSwitchToAudio,
  canSwitchToVideo,
  getTrackCreator,
  isRealPlayableTrack,
} from '../utils/track.js';
import { useNavigate } from 'react-router-dom';
export function Session() {
  const { id } = useParams();
  const session = useSessionStore();
  const track = usePlayerStore((state) => state.currentTrack);
  const activeEngine = usePlayerStore((state) => state.activeEngine);
  const status = usePlayerStore((state) => state.status);
  const toggle = usePlayerStore((state) => state.toggle);
  const switchToVideo = usePlayerStore((state) => state.switchToVideo);
  const switchToAudio = usePlayerStore((state) => state.switchToAudio);
  const setPresentationMode = usePlayerStore(
    (state) => state.setPresentationMode,
  );
  const setNowPlayingOpen = usePlayerStore((state) => state.setNowPlayingOpen);
  const real = isRealPlayableTrack(track);
  const isVideo = real && activeEngine === 'video';
  const start = useStartSession();
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [trackError, setTrackError] = useState('');
  const [savedTrack, setSavedTrack] = useState('');
  const [savingTrack, setSavingTrack] = useState(false);
  const load = useSessionStore((state) => state.load);
  useEffect(() => {
    if (id) load(id);
  }, [id, load]);
  if (id && id !== session.id)
    return session.busy ? (
      <p role="status">Loading session…</p>
    ) : (
      <EmptyState
        title="Session not available"
        message={
          session.error ||
          'This session is unavailable or belongs to another listener.'
        }
        action={<Button onClick={() => start()}>Start demo session</Button>}
      />
    );
  return (
    <div className="session-page">
      <SessionHeader />
      <Feedback
        error={session.error || trackError}
        notice={savedTrack === track?.id ? 'Track saved to your library.' : ''}
      />
      {session.status === 'ended' ? (
        <EmptyState
          title="A good place to pause"
          message="Your session has ended. Find a new feeling whenever you’re ready."
          action={
            session.persisted ? (
              <Button
                variant="primary"
                disabled={session.busy}
                onClick={session.resume}
              >
                Resume session
              </Button>
            ) : (
              <Button variant="primary" onClick={() => start()}>
                Start a new session
              </Button>
            )
          }
        />
      ) : (
        <>
          <div className="session-grid">
            <div className="listening-column">
              {real ? (
                <section
                  className="youtube-session-card account-panel"
                  aria-label="Active Vibe Session track"
                >
                  <img src={track.artwork} alt="" />
                  <div>
                    <span className="eyebrow">
                      {isVideo
                        ? 'YouTube Video · Active seed track'
                        : 'Authorized Audio · Active seed track'}
                    </span>
                    <h2>{track.title}</h2>
                    <p className="secondary">{getTrackCreator(track)}</p>
                    <p className="caption">
                      {isVideo
                        ? 'Video playback runs in the persistent YouTube player.'
                        : 'Audio plays seamlessly across routes without requiring a video view.'}
                    </p>
                    <div className="account-actions">
                      <Button variant="primary" onClick={toggle}>
                        {status === 'playing' ? 'Pause' : 'Play'}
                      </Button>
                      {!isVideo && canSwitchToVideo(track) && (
                        <Button onClick={() => switchToVideo()}>
                          Switch to video
                        </Button>
                      )}
                      {isVideo && canSwitchToAudio(track) && (
                        <Button onClick={() => switchToAudio()}>
                          Switch to audio
                        </Button>
                      )}
                      <Button
                        onClick={() => {
                          setPresentationMode('standard');
                          setNowPlayingOpen(true);
                        }}
                      >
                        Open Now Playing
                      </Button>
                      <Button
                        onClick={() => {
                          setNowPlayingOpen(true);
                          setPresentationMode('immersive');
                        }}
                      >
                        Immersive Vibe
                      </Button>
                    </div>
                  </div>
                </section>
              ) : (
                <PlayerContainer />
              )}
              <div className="current-song">
                <h2>{track?.title || 'Choose a track'}</h2>
                <p>{getTrackCreator(track)}</p>
                <button
                  className="btn btn-secondary save-track-button"
                  disabled={!track || savingTrack || savedTrack === track.id}
                  onClick={async () => {
                    if (!user) {
                      navigate('/login', {
                        state: { from: id ? '/session/' + id : '/session' },
                      });
                      return;
                    }
                    setSavingTrack(true);
                    setTrackError('');
                    try {
                      const record = real
                        ? await musicService.resolveTrack(
                            track.externalId,
                            track.sourceProvider,
                          )
                        : await trackService.fixture(track.id);
                      await libraryService.save(record._id);
                      setSavedTrack(track.id);
                    } catch (error) {
                      setTrackError(apiMessage(error));
                    } finally {
                      setSavingTrack(false);
                    }
                  }}
                >
                  {savedTrack === track?.id ? 'Track saved' : 'Save track'}
                </button>
              </div>
              <VibeModeSelector />
              <p className="caption">
                Go Deeper means greater immersion, not necessarily a sadder
                mood.{' '}
                {session.persisted
                  ? 'Your mode is saved; trained recommendations arrive in future phases.'
                  : 'These controls update demo state only.'}
              </p>
              <label className="session-mood">
                Selected musical mood
                <select
                  value={session.selectedMood}
                  disabled={session.busy}
                  onChange={(event) => session.selectMood(event.target.value)}
                >
                  <option value="" disabled>
                    Choose a mood
                  </option>
                  {['Warm', 'Dreamy', 'Peaceful', 'Reflective', 'Focused'].map(
                    (mood) => (
                      <option key={mood}>{mood}</option>
                    ),
                  )}
                </select>
              </label>
            </div>
            <RecommendationQueue />
          </div>
          <p className="page-note">
            {real
              ? isVideo
                ? 'Official YouTube embedded playback is active. VYBE does not host audio or compute live AI similarity scores yet.'
                : 'Authorized local HTML5 audio playback is active. Trained AI similarity recommendations arrive in future phases.'
              : 'Real audio and YouTube video playback are available from Discover and Search. Fixture sessions remain illustrative.'}
          </p>
        </>
      )}
    </div>
  );
}
