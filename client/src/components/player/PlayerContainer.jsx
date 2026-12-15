import { Play, Pause, Video } from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { formatTime } from '../../utils/time.js';
import { EmptyState } from '../common/States.jsx';
export function PlayerContainer() {
  const { currentTrack, status, toggle, position, duration, seek } =
    usePlayerStore();
  const ended = useSessionStore((state) => state.status === 'ended');
  if (!currentTrack)
    return (
      <EmptyState
        title="Choose a starting track"
        message="Start a demo session from Discover."
      />
    );
  return (
    <div
      className="video-placeholder"
      aria-label="Visible YouTube player placeholder"
    >
      <img src={currentTrack.scene} alt="Sunset across a quiet ocean" />
      <div className="video-top">
        <span>
          {currentTrack.title} — {currentTrack.artist}
        </span>
        <span>
          <Video size={18} color="#ff5757" />
          YouTube
        </span>
      </div>
      <button
        className="video-play"
        disabled={ended}
        aria-label={
          status === 'playing' ? 'Pause simulation' : 'Start simulation'
        }
        onClick={toggle}
      >
        {status === 'playing' ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <div className="video-bottom">
        <span className="demo-badge">Player placeholder · No audio</span>
        <input
          type="range"
          aria-label="Demo video position"
          min="0"
          max={duration}
          value={position}
          onChange={(event) => seek(Number(event.target.value))}
          disabled={ended}
        />
        <div>
          <span>
            {formatTime(position)} / {formatTime(duration)}
          </span>
          <span>Simulated controls · YouTube integration planned</span>
        </div>
      </div>
    </div>
  );
}
