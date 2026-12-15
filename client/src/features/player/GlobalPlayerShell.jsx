import { useEffect, useRef } from 'react';
import {
  Bookmark,
  FolderPlus,
  Maximize2,
  Minimize2,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  AlertTriangle,
  SkipForward,
  RotateCcw,
} from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { playerManager } from './playerManager.js';
import { PlaybackControls } from '../../components/player/PlaybackControls.jsx';
import { ProgressSlider } from '../../components/player/ProgressSlider.jsx';
import { VibeModeSelector } from '../../components/vibe/VibeModeSelector.jsx';
import { QueuePanel } from '../queue/QueuePanel.jsx';
import { AddToPlaylistModal } from '../music/AddToPlaylistModal.jsx';
import { useTrackActions } from '../music/useTrackActions.js';
import { Button } from '../../components/common/Button.jsx';
import { Feedback } from '../common/AccountUI.jsx';
import { getTrackCreator, isYouTubeTrack } from '../../utils/track.js';

export function GlobalPlayerShell() {
  const hostRef = useRef(null);
  const {
    currentTrack,
    status,
    presentationMode,
    nowPlayingOpen,
    playerError,
    complianceNotice,
    volume,
    muted,
    setPresentationMode,
    setNowPlayingOpen,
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

  const yt = isYouTubeTrack(currentTrack);
  const visible = yt && (nowPlayingOpen || presentationMode !== 'standard');

  // Mount the single persistent YouTube IFrame Player API host once at layout level.
  useEffect(() => {
    const callbacks = {
      onReady: () => usePlayerStore.getState().onPlayerReady(),
      onStateChange: (nextStatus, meta) =>
        usePlayerStore.getState().onPlayerStateChange(nextStatus, meta),
      onError: (err) => usePlayerStore.getState().onPlayerError(err),
    };
    playerManager.setCallbacks(callbacks);

    if (yt && hostRef.current && !playerManager.hasPlayer()) {
      playerManager.mount(hostRef.current, callbacks);
    }
  }, [yt]);

  useEffect(() => () => playerManager.pause(), []);

  // Single centralized playback position ticker.
  useEffect(() => {
    if (status !== 'playing') return;
    if (yt) {
      const timer = setInterval(() => {
        const position = playerManager.getCurrentTime();
        const duration = playerManager.getDuration();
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
  }, [status, yt]);

  const creator = getTrackCreator(currentTrack);
  const isSaved = currentTrack ? savedIds.has(currentTrack.id) : false;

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
        aria-label="YouTube Now Playing"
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
            <span className="caption">Official YouTube Player</span>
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
            {presentationMode !== 'expanded' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPresentationMode('expanded')}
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
            <div className="yt-player-frame" data-testid="youtube-player-frame">
              <div ref={hostRef} id="vybe-youtube-player-host" />
            </div>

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
                        selectTrack(queueIndex, { autoplay: true })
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
                  <p className="secondary">{creator} · YouTube</p>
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
                  Mode selection updates session context. Trained recommendation
                  scoring arrives in future phases.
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
