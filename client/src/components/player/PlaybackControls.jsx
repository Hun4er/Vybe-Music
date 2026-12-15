import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { IconButton } from '../common/Button.jsx';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
export function PlaybackControls() {
  const { status, toggle, previous, next, queueIndex, queue, currentTrack } =
    usePlayerStore();
  const ended = useSessionStore((state) => state.status === 'ended');
  return (
    <div className="transport">
      <IconButton
        label="Previous demo track"
        onClick={previous}
        disabled={ended || queueIndex <= 0}
      >
        <SkipBack size={19} />
      </IconButton>
      <IconButton
        label={
          status === 'playing' ? 'Pause demo playback' : 'Simulate playback'
        }
        className="play-button"
        onClick={toggle}
        disabled={ended || !currentTrack}
      >
        {status === 'playing' ? (
          <Pause size={21} fill="currentColor" />
        ) : (
          <Play size={21} fill="currentColor" />
        )}
      </IconButton>
      <IconButton
        label="Next demo track"
        onClick={next}
        disabled={ended || queueIndex >= queue.length - 1}
      >
        <SkipForward size={19} />
      </IconButton>
    </div>
  );
}
