import { usePlayerStore } from '../../store/playerStore.js';
import { formatTime } from '../../utils/time.js';
import { isRealPlayableTrack } from '../../utils/track.js';

export function ProgressSlider({ compact = false }) {
  const position = usePlayerStore((state) => state.position);
  const duration = usePlayerStore((state) => state.duration);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const seek = usePlayerStore((state) => state.seek);
  const real = isRealPlayableTrack(currentTrack);

  if (compact) {
    const pct =
      duration > 0 ? Math.min(100, Math.round((position / duration) * 100)) : 0;
    return (
      <div className="mini-progress-track" aria-hidden="true">
        <div className="mini-progress-fill" style={{ width: `${pct}%` }} />
      </div>
    );
  }

  return (
    <div className="seek-row">
      <span>{formatTime(position)}</span>
      <input
        aria-label={real ? 'Playback position' : 'Demo playback position'}
        type="range"
        min="0"
        max={duration || 1}
        value={Math.min(position, duration || 1)}
        disabled={!currentTrack || duration <= 0}
        onChange={(event) => seek(Number(event.target.value))}
      />
      <span>{formatTime(duration)}</span>
    </div>
  );
}
