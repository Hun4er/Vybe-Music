import { Link, useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ChevronUp,
  ListMusic,
  Maximize2,
  PanelRight,
  Pause,
  Play,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { PlaybackControls } from './PlaybackControls.jsx';
import { ProgressSlider } from './ProgressSlider.jsx';
import { getTrackCreator, isYouTubeTrack } from '../../utils/track.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTrackActions } from '../../features/music/useTrackActions.js';

export function PersistentPlayer() {
  const {
    currentTrack,
    status,
    volume,
    muted,
    setVolume,
    toggleMute,
    toggle,
    nowPlayingOpen,
    presentationMode,
    setNowPlayingOpen,
    setPresentationMode,
  } = usePlayerStore();
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const { saveTrack, savedIds, busyId } = useTrackActions();
  const yt = isYouTubeTrack(currentTrack);
  const creator = getTrackCreator(currentTrack);
  const isSaved = currentTrack ? savedIds.has(currentTrack.id) : false;

  if (isMobile) {
    return (
      <footer
        className="persistent-player persistent-player-mobile"
        aria-label={yt ? 'Playback bar' : 'Demo player'}
      >
        <ProgressSlider compact />
        <div className="mobile-mini-row">
          <button
            type="button"
            className="mobile-mini-track"
            aria-label="Open Now Playing view"
            onClick={() => {
              if (yt) {
                setNowPlayingOpen(true);
                setPresentationMode('standard');
              } else {
                navigate('/session');
              }
            }}
          >
            {currentTrack && <img src={currentTrack.artwork} alt="" />}
            <div>
              <strong>{currentTrack?.title || 'No track selected'}</strong>
              <span>
                {creator || 'Start a session'}{' '}
                <small>· {yt ? 'YouTube' : 'Demo · No audio'}</small>
              </span>
            </div>
          </button>
          <div className="mobile-mini-actions">
            {yt && (
              <button
                type="button"
                className="icon-button"
                aria-label="Expand Now Playing"
                onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
              >
                <ChevronUp size={19} />
              </button>
            )}
            <button
              type="button"
              className="icon-button play-button"
              aria-label={
                yt
                  ? status === 'playing'
                    ? 'Pause'
                    : 'Play'
                  : status === 'playing'
                    ? 'Pause demo playback'
                    : 'Simulate playback'
              }
              disabled={!currentTrack}
              onClick={toggle}
            >
              {status === 'playing' ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" />
              )}
            </button>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer
      className="persistent-player"
      aria-label={yt ? 'Playback bar' : 'Demo player'}
    >
      <div className="now-track-cluster">
        <Link to={yt ? '/now-playing' : '/session'} className="now-track">
          {currentTrack && <img src={currentTrack.artwork} alt="" />}
          <div>
            <strong>{currentTrack?.title || 'No track selected'}</strong>
            <span>
              {creator || 'Start a session'}{' '}
              <small>
                · {yt ? 'YouTube' : 'Demo · No audio'}
                {yt && status === 'buffering' ? ' · Buffering' : ''}
                {yt && status === 'error' ? ' · Unavailable' : ''}
              </small>
            </span>
          </div>
        </Link>
        {yt && currentTrack && (
          <button
            type="button"
            className={`icon-button ${isSaved ? 'active-toggle' : ''}`}
            disabled={busyId === currentTrack.id}
            aria-label={isSaved ? 'Track saved' : 'Save current track'}
            aria-pressed={isSaved}
            onClick={() => saveTrack(currentTrack)}
          >
            <Bookmark size={16} fill={isSaved ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      <div className="player-center">
        <PlaybackControls />
        <ProgressSlider />
      </div>

      <div className="player-extras">
        <Link
          to="/queue"
          aria-label="View upcoming music"
          className="icon-button"
        >
          <ListMusic size={19} />
        </Link>
        <button
          type="button"
          className="icon-button"
          aria-label={muted || volume === 0 ? 'Unmute volume' : 'Mute volume'}
          aria-pressed={muted}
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
          aria-label={yt ? 'Volume' : 'Demo volume'}
          min="0"
          max="100"
          value={muted ? 0 : volume}
          onChange={(event) => setVolume(Number(event.target.value))}
        />
        {yt && (
          <>
            <button
              type="button"
              className={`icon-button ${nowPlayingOpen && presentationMode === 'standard' ? 'active-toggle' : ''}`}
              aria-label="Toggle Now Playing panel"
              aria-pressed={nowPlayingOpen && presentationMode === 'standard'}
              onClick={() => {
                if (presentationMode !== 'standard') {
                  setPresentationMode('standard');
                  setNowPlayingOpen(true);
                } else {
                  setNowPlayingOpen(!nowPlayingOpen);
                }
              }}
            >
              <PanelRight size={18} />
            </button>
            <button
              type="button"
              className={`icon-button ${presentationMode === 'expanded' ? 'active-toggle' : ''}`}
              aria-label="Expanded video mode"
              aria-pressed={presentationMode === 'expanded'}
              onClick={() =>
                setPresentationMode(
                  presentationMode === 'expanded' ? 'standard' : 'expanded',
                )
              }
            >
              <Maximize2 size={17} />
            </button>
            <button
              type="button"
              className={`icon-button ${presentationMode === 'immersive' ? 'active-toggle' : ''}`}
              aria-label="Immersive Vibe mode"
              aria-pressed={presentationMode === 'immersive'}
              onClick={() =>
                setPresentationMode(
                  presentationMode === 'immersive' ? 'standard' : 'immersive',
                )
              }
            >
              <Sparkles size={17} />
            </button>
          </>
        )}
      </div>
    </footer>
  );
}
