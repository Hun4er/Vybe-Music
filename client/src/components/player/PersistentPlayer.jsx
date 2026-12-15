import { Link } from 'react-router-dom';
import { Volume2, ListMusic } from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { PlaybackControls } from './PlaybackControls.jsx';
import { formatTime } from '../../utils/time.js';
export function PersistentPlayer() {
  const { currentTrack, position, duration, seek, volume, setVolume } =
    usePlayerStore();
  return (
    <footer className="persistent-player" aria-label="Demo player">
      <Link to="/session" className="now-track">
        {currentTrack && <img src={currentTrack.artwork} alt="" />}
        <div>
          <strong>{currentTrack?.title || 'No track selected'}</strong>
          <span>
            {currentTrack?.artist || 'Start a session'}{' '}
            <small>· Demo · No audio</small>
          </span>
        </div>
      </Link>
      <div className="player-center">
        <PlaybackControls />
        <div className="seek-row">
          <span>{formatTime(position)}</span>
          <input
            aria-label="Demo playback position"
            type="range"
            min="0"
            max={duration || 1}
            value={position}
            disabled={!currentTrack}
            onChange={(event) => seek(Number(event.target.value))}
          />
          <span>{formatTime(duration)}</span>
        </div>
      </div>
      <div className="player-extras">
        <Volume2 size={17} />
        <input
          type="range"
          aria-label="Demo volume"
          min="0"
          max="100"
          value={volume}
          onChange={(event) => setVolume(Number(event.target.value))}
        />
        <Link
          to="/queue"
          aria-label="View upcoming music"
          className="icon-button"
        >
          <ListMusic size={21} />
        </Link>
      </div>
    </footer>
  );
}
