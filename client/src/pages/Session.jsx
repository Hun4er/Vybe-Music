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
import { apiMessage } from '../services/api.js';
import { useNavigate } from 'react-router-dom';
export function Session() {
  const { id } = useParams();
  const session = useSessionStore();
  const track = usePlayerStore((state) => state.currentTrack);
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
              <PlayerContainer />
              <div className="current-song">
                <h2>{track?.title || 'Choose a track'}</h2>
                <p>{track?.artist}</p>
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
                      const record = await trackService.fixture(track.id);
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
                  ? 'Your mode is saved; recommendations remain illustrative.'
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
            YouTube embedded playback is planned. No audio is streamed or hosted
            by this prototype.
          </p>
        </>
      )}
    </div>
  );
}
