import { useEffect, useRef } from 'react';
import {
  Bookmark,
  FolderPlus,
  Maximize2,
  Minimize2,
  Music2,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
  X,
  AlertTriangle,
  SkipForward,
  RotateCcw,
} from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { playbackManager } from './playbackManager.js';
import { PlaybackControls } from '../../components/player/PlaybackControls.jsx';
import { ProgressSlider } from '../../components/player/ProgressSlider.jsx';
import { VibeModeSelector } from '../../components/vibe/VibeModeSelector.jsx';
import { QueuePanel } from '../queue/QueuePanel.jsx';
import { AddToPlaylistModal } from '../music/AddToPlaylistModal.jsx';
import { useTrackActions } from '../music/useTrackActions.js';
import { Button } from '../../components/common/Button.jsx';
import { Feedback } from '../common/AccountUI.jsx';
import {
  canSwitchToAudio,
  canSwitchToVideo,
  getTrackCreator,
  isRealPlayableTrack,
} from '../../utils/track.js';

export function GlobalPlayerShell() {
  const hostRef = useRef(null);
  const {
    currentTrack,
    status,
    activeEngine,
    playbackMode,
    presentationMode,
    nowPlayingOpen,
    playerError,
    complianceNotice,
    modeSwitchNotice,
    volume,
    muted,
    setPresentationMode,
    setNowPlayingOpen,
    switchToVideo,
    switchToAudio,
    setVolume,
    toggleMute,
    next,
    selectTrack,
    queueIndex,
    clearError,
  } = usePlayerStore();
  const session = useSessionStore();
  const {
    saveTrack,
    savedIds,
    busyId,
    openAddToPlaylist,
    playlistModalTrack,
    closePlaylistModal,
    ensureResolvedTrackId,
    notice,
    error: actionError,
  } = useTrackActions();

  const real = isRealPlayableTrack(currentTrack);
  const isVideoMode = real && activeEngine === 'video';
  const isAudioMode = real && activeEngine === 'audio';
  const visible = real && (nowPlayingOpen || presentationMode !== 'standard');

  // Bind unified playback callbacks and mount the single YouTube IFrame host only when video mode is used.
  useEffect(() => {
    playbackManager.setCallbacks({
      onReady: (engine) => usePlayerStore.getState().onPlayerReady(engine),
      onStateChange: (nextStatus, meta, sourceEngine) =>
        usePlayerStore
          .getState()
          .onPlayerStateChange(nextStatus, meta, sourceEngine),
      onError: (err, sourceEngine) =>
        usePlayerStore.getState().onPlayerError(err, sourceEngine),
    });

    if (isVideoMode && hostRef.current) {
      playbackManager.mountVideoHost(hostRef.current);
    }
  }, [isVideoMode, currentTrack?.id]);

  // Unmounting the shell only pauses YouTube video (visibility compliance);
  // independent HTML5 audio continues playing uninterrupted across routes.
  useEffect(() => () => playbackManager.pauseVideo(), []);

  // Never pause playback when the tab hides; resync slider immediately on return.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const handleVisibilityChange = () => {
      if (document.hidden) return;
      const store = usePlayerStore.getState();
      if (
        isRealPlayableTrack(store.currentTrack) &&
        store.status === 'playing'
      ) {
        store.onPositionTick(
          playbackManager.getCurrentTime(),
          playbackManager.getDuration(),
        );
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Single centralized playback position ticker.
  useEffect(() => {
    if (status !== 'playing') return;
    if (real) {
      const timer = setInterval(() => {
        const position = playbackManager.getCurrentTime();
        const duration = playbackManager.getDuration();
        usePlayerStore.getState().onPositionTick(position, duration);
      }, 500);
      return () => clearInterval(timer);
    }
    const demoTimer = setInterval(() => {
      const player = usePlayerStore.getState();
      if (player.status !== 'playing') return;
      if (player.position >= player.duration) player.pause();
      else player.seek(player.position + 1);
    }, 1000);
    return () => clearInterval(demoTimer);
  }, [status, real]);

  const creator = getTrackCreator(currentTrack);
  const isSaved = currentTrack ? savedIds.has(currentTrack.id) : false;
  const showSwitchToVideo = isAudioMode && canSwitchToVideo(currentTrack);
  const showSwitchToAudio = isVideoMode && canSwitchToAudio(currentTrack);

  return (
    <>
      {complianceNotice && (
        <div className="compliance-toast" role="status" aria-live="polite">
          <span>{complianceNotice}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              clearError();
              setNowPlayingOpen(true);
            }}
          >
            Show player
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss notice"
            onClick={clearError}
          >
            <X size={16} />
          </button>
        </div>
      )}

      <aside
        className={`global-player-shell mode-${presentationMode} ${visible ? 'is-visible' : 'is-dormant'}`}
        aria-label={isVideoMode ? 'YouTube Now Playing' : 'Now Playing'}
        aria-hidden={!visible}
      >
        <div className="gps-header">
          <div className="gps-title-group">
            <span className="eyebrow">
              {presentationMode === 'immersive'
                ? 'Immersive Vibe'
                : presentationMode === 'expanded'
                  ? 'Expanded Video'
                  : 'Now Playing'}
            </span>
            <span className="caption">
              {isVideoMode
                ? 'Official YouTube Video'
                : currentTrack?.audioSource?.license || 'HTML5 Audio'}
            </span>
          </div>
          <div className="gps-mode-actions">
            {presentationMode !== 'standard' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPresentationMode('standard')}
              >
                <Minimize2 size={15} />
                Standard
              </button>
            )}
            {(isVideoMode || showSwitchToVideo) &&
              presentationMode !== 'expanded' && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    if (!isVideoMode) switchToVideo();
                    setPresentationMode('expanded');
                  }}
                >
                  <Maximize2 size={15} />
                  Expand
                </button>
              )}
            {presentationMode !== 'immersive' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPresentationMode('immersive')}
              >
                <Sparkles size={15} />
                Immersive
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Close Now Playing panel"
              onClick={() => {
                if (presentationMode !== 'standard') {
                  setPresentationMode('standard');
                }
                setNowPlayingOpen(false);
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="gps-body">
          <div className="gps-stage">
            {/* Single persistent video container; hidden when in Audio mode */}
            <div
              className={
                isVideoMode ? 'yt-player-frame' : 'yt-player-frame-dormant'
              }
              data-testid="youtube-player-frame"
              aria-hidden={!isVideoMode}
            >
              <div ref={hostRef} className="yt-player-host" />
            </div>

            {/* Spotify-inspired large square album artwork for audio-first listening */}
            {!isVideoMode && currentTrack && (
              <div className="now-playing-artwork-wrap">
                <img
                  className="now-playing-artwork"
                  src={currentTrack.artwork}
                  alt={`${currentTrack.title} artwork`}
                />
              </div>
            )}

            {/* Spotify-style explicit Switch to video / Switch to audio control right above song title */}
            {(showSwitchToVideo || showSwitchToAudio || isVideoMode) && (
              <div className="mode-switch-bar">
                {showSwitchToVideo && (
                  <Button
                    className="switch-mode-pill"
                    onClick={() => switchToVideo()}
                  >
                    <Video size={15} aria-hidden="true" />
                    Switch to video
                  </Button>
                )}
                {showSwitchToAudio && (
                  <Button
                    className="switch-mode-pill"
                    onClick={() => switchToAudio()}
                  >
                    <Music2 size={15} aria-hidden="true" />
                    Switch to audio
                  </Button>
                )}
                {isVideoMode && !showSwitchToAudio && (
                  <span className="caption">
                    YouTube video track · Audio-only mode unavailable
                  </span>
                )}
              </div>
            )}

            {modeSwitchNotice && (
              <p className="caption" role="status">
                {modeSwitchNotice}
              </p>
            )}

            {playerError && (
              <div className="playback-error-banner" role="alert">
                <AlertTriangle size={18} aria-hidden="true" />
                <div>
                  <strong>Playback unavailable</strong>
                  <p>{playerError.message}</p>
                </div>
                <div className="playback-error-actions">
                  {playerError.retryable && (
                    <Button
                      onClick={() =>
                        selectTrack(queueIndex, {
                          autoplay: true,
                          preferredMode: playbackMode,
                        })
                      }
                    >
                      <RotateCcw size={14} />
                      Retry
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    onClick={() => next({ autoplay: true })}
                  >
                    <SkipForward size={14} />
                    Skip
                  </Button>
                </div>
              </div>
            )}

            {currentTrack && (
              <div className="gps-track-meta">
                <div>
                  <h2>{currentTrack.title}</h2>
                  <p className="secondary">
                    {creator} ·{' '}
                    {isVideoMode ? 'YouTube Video' : 'Authorized Audio'}
                  </p>
                  {!isVideoMode &&
                    currentTrack.sourceProvider === 'research-audio' &&
                    (currentTrack.licenseInfo?.attributionText ||
                      currentTrack.licenseName) && (
                      <p className="caption track-attribution-note">
                        Attribution:{' '}
                        {currentTrack.licenseInfo?.attributionText ||
                          currentTrack.licenseName}
                      </p>
                    )}
                </div>
                <div className="gps-track-actions">
                  <Button
                    disabled={busyId === currentTrack.id}
                    onClick={() => saveTrack(currentTrack)}
                  >
                    <Bookmark
                      size={15}
                      fill={isSaved ? 'currentColor' : 'none'}
                    />
                    {isSaved ? 'Saved' : 'Save'}
                  </Button>
                  <Button onClick={() => openAddToPlaylist(currentTrack)}>
                    <FolderPlus size={15} />
                    Add to playlist
                  </Button>
                </div>
              </div>
            )}

            <Feedback error={actionError} notice={notice} />

            {presentationMode !== 'standard' && (
              <div className="gps-inline-controls">
                <PlaybackControls />
                <ProgressSlider />
                <div className="gps-volume-row">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={muted ? 'Unmute volume' : 'Mute volume'}
                    onClick={toggleMute}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX size={17} />
                    ) : (
                      <Volume2 size={17} />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume"
                    min="0"
                    max="100"
                    value={muted ? 0 : volume}
                    onChange={(event) => setVolume(Number(event.target.value))}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="gps-side-column">
            {(presentationMode === 'standard' ||
              presentationMode === 'immersive') && (
              <div className="gps-vibe-box">
                <div className="gps-vibe-head">
                  <h3>{session.name}</h3>
                  <span className="caption">
                    {session.persisted ? 'Persisted session' : 'Guest session'}
                  </span>
                </div>
                <VibeModeSelector />
                <p className="caption">
                  {session.isSupportedSeed
                    ? session.recommendationStatus === 'loading'
                      ? 'Ranking next tracks from VYBE acoustic and emotion engine…'
                      : session.mode === 'deeper'
                        ? `Go Deeper (${(session.progressionDirection || 'acoustic_immersion').replace('_', ' ')}) · Step ${session.progressionStepCount}`
                        : 'Stay in the Vibe · Preserving your session anchor'
                    : 'Current track is not in VYBE’s 2,797-track recommendation index. Open Vibe Session to pick a supported seed.'}
                </p>
              </div>
            )}
            <QueuePanel compact />
          </div>
        </div>
      </aside>

      {playlistModalTrack && (
        <AddToPlaylistModal
          track={playlistModalTrack}
          resolveTrackId={ensureResolvedTrackId}
          onClose={closePlaylistModal}
        />
      )}
    </>
  );
}
