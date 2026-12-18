import { useParams, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { AlertTriangle, AudioLines, Sparkles } from 'lucide-react';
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
import { recommendationApi } from '../services/recommendationApi.js';
import { apiMessage } from '../services/api.js';
import {
  canSwitchToAudio,
  canSwitchToVideo,
  getTrackCreator,
  isRealPlayableTrack,
  normalizeClientTrack,
} from '../utils/track.js';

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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [supportedChoices, setSupportedChoices] = useState([]);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const load = useSessionStore((state) => state.load);

  useEffect(() => {
    if (id && id !== session.id) {
      void load(id);
    }
  }, [id, load, session.id]);

  async function openSupportedPicker() {
    setPickerOpen((prev) => !prev);
    if (supportedChoices.length > 0 || loadingChoices) return;
    setLoadingChoices(true);
    setPickerError('');
    try {
      const res = await recommendationApi.getSupportedTracks({ limit: 8 });
      setSupportedChoices((res.items || []).map(normalizeClientTrack));
    } catch (err) {
      setPickerError(apiMessage(err));
    } finally {
      setLoadingChoices(false);
    }
  }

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

  const anchor = session.anchorState;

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
                        : track.sourceProvider === 'research-audio'
                          ? 'VYBE Supported Research Audio'
                          : 'Authorized Audio · Active seed track'}
                    </span>
                    <h2>{track.title}</h2>
                    <p className="secondary">{getTrackCreator(track)}</p>
                    <p className="caption">
                      {isVideo
                        ? 'Video playback runs in the persistent YouTube player.'
                        : 'Audio plays seamlessly across routes without requiring a video view.'}
                    </p>
                    {!isVideo &&
                      track.sourceProvider === 'research-audio' &&
                      (track.licenseInfo?.attributionText ||
                        track.licenseName) && (
                        <p className="caption track-attribution-note">
                          Attribution:{' '}
                          {track.licenseInfo?.attributionText ||
                            `${track.title} · ${track.licenseName}`}
                        </p>
                      )}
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
                <div className="current-song-actions">
                  <button
                    type="button"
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
                              track.externalId || track.researchRecordingId,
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
                  {!session.isSupportedSeed && real && (
                    <Button onClick={openSupportedPicker}>
                      <AudioLines size={15} />
                      Switch to VYBE Supported Track
                    </Button>
                  )}
                </div>
              </div>

              {!session.isSupportedSeed && (real || pickerOpen) && (
                <section
                  className="unsupported-seed-banner"
                  aria-label="Recommendation corpus coverage notice"
                >
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div className="unsupported-seed-body">
                    <strong>
                      Algorithmic recommendations unavailable for this source
                    </strong>
                    <p className="caption">
                      {session.unsupportedReason ||
                        'External YouTube or synthetic demo tracks do not have acoustic/emotion vectors in VYBE’s 2,797-track research catalog.'}
                    </p>
                    <Button onClick={openSupportedPicker}>
                      {pickerOpen
                        ? 'Hide supported tracks'
                        : 'Browse supported CC tracks'}
                    </Button>
                    {pickerOpen && (
                      <div className="supported-picker-list">
                        {loadingChoices && (
                          <p className="caption">Loading supported tracks…</p>
                        )}
                        {pickerError && (
                          <p className="caption">{pickerError}</p>
                        )}
                        {supportedChoices.map((choice) => (
                          <button
                            key={choice.id}
                            type="button"
                            className="supported-picker-item"
                            onClick={() => void session.reseedSession(choice)}
                          >
                            <span>
                              <strong>{choice.title}</strong> · {choice.artist}
                            </span>
                            <span className="caption">Use as seed</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {session.isSupportedSeed && (
                <section
                  className="vibe-anchor-summary"
                  aria-label="Live engine session telemetry"
                >
                  <div className="anchor-summary-head">
                    <span className="eyebrow">
                      <Sparkles size={12} aria-hidden="true" />
                      {session.intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES'
                        ? 'Level 2 · Partial AcousticBrainz CC0'
                        : session.intelligenceLevel === 'LEVEL_3_METADATA'
                          ? 'Level 3 · Music Metadata'
                          : `Live VYBE Engine · ${session.engineVersions?.algorithmVersion || '0.7.0'}`}
                    </span>
                    <span className="caption">
                      {session.intelligenceLevel ===
                        'LEVEL_2_PARTIAL_FEATURES' ||
                      session.intelligenceLevel === 'LEVEL_3_METADATA'
                        ? `${Math.round((session.evidenceCoverage || 0) * 100)}% evidence coverage`
                        : `Rev ${session.stateRevision} · Progression steps: ${session.progressionStepCount}`}
                    </span>
                  </div>
                  {anchor && (
                    <p className="caption">
                      Anchor:{' '}
                      <strong>
                        {anchor.label || anchor.seed_recording_id}
                      </strong>
                      {typeof anchor.predicted_valence === 'number' &&
                      typeof anchor.predicted_arousal === 'number' ? (
                        <>
                          {' '}
                          · Predicted V/A ({anchor.predicted_valence.toFixed(2)}
                          , {anchor.predicted_arousal.toFixed(2)}) · Certainty:{' '}
                          {anchor.reliability_tier}
                        </>
                      ) : session.evidenceGroupsUsed?.length > 0 ? (
                        <>
                          {' '}
                          · Evidence: {session.evidenceGroupsUsed.join(', ')}
                        </>
                      ) : null}
                    </p>
                  )}
                </section>
              )}

              <VibeModeSelector />

              <p className="caption">
                Go Deeper means greater immersion, not necessarily a sadder
                mood.{' '}
                {session.isSupportedSeed
                  ? session.intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES' ||
                    session.intelligenceLevel === 'LEVEL_3_METADATA'
                    ? `${session.recommendationMethodLabel || 'Recommendations active using external evidence'}; Go Deeper emotional progression is disabled because calibrated V/A measurements are unavailable.`
                    : 'Live scoring ranks 2,797 playable Creative Commons tracks using acoustic, transition, and predicted V/A compatibility (excerpt boundaries).'
                  : session.persisted
                    ? 'Your mode preference is saved; select a VYBE Supported Track to generate live algorithm recommendations.'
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
            {session.isSupportedSeed
              ? session.intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES' ||
                session.intelligenceLevel === 'LEVEL_3_METADATA'
                ? 'External provider recommendations are strictly labeled and routed to official playback without fabricating VYBE acoustic or V/A scores.'
                : 'Live VYBE acoustic & emotion ranking active over Creative Commons research audio (non-commercial research demo; no fabricated similarity scores).'
              : real
                ? isVideo
                  ? 'Official YouTube embedded playback is active. Incompatible external tracks remain unmapped rather than fabricating similarity scores.'
                  : 'Authorized local CC0 development audio playback is active.'
                : 'Real supported audio recommendations and YouTube video playback are available from Discover and Search.'}
          </p>
        </>
      )}
    </div>
  );
}
