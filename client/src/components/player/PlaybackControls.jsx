import {
  LoaderCircle,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { IconButton } from '../common/Button.jsx';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { isRealPlayableTrack } from '../../utils/track.js';

export function PlaybackControls({ showModeControls = true }) {
  const {
    status,
    toggle,
    previous,
    next,
    queueIndex,
    queue,
    currentTrack,
    shuffle,
    repeatMode,
    toggleShuffle,
    cycleRepeat,
  } = usePlayerStore();
  const ended = useSessionStore((state) => state.status === 'ended');
  const real = isRealPlayableTrack(currentTrack);
  const fixtureEnded = !real && ended;
  const isBusy = real && (status === 'loading' || status === 'buffering');
  const isPlaying = status === 'playing';
  const prevDisabled =
    fixtureEnded || (queueIndex <= 0 && repeatMode !== 'queue');
  const nextDisabled =
    fixtureEnded || (queueIndex >= queue.length - 1 && repeatMode !== 'queue');

  return (
    <div className="transport">
      {showModeControls && (
        <IconButton
          label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
          className={`transport-secondary ${shuffle ? 'active-toggle' : ''}`}
          aria-pressed={shuffle}
          disabled={!queue.length}
          onClick={toggleShuffle}
        >
          <Shuffle size={16} />
        </IconButton>
      )}
      <IconButton
        label={real ? 'Previous track' : 'Previous demo track'}
        onClick={previous}
        disabled={prevDisabled}
      >
        <SkipBack size={19} />
      </IconButton>
      <IconButton
        label={
          real
            ? isPlaying
              ? 'Pause'
              : 'Play'
            : isPlaying
              ? 'Pause demo playback'
              : 'Simulate playback'
        }
        className="play-button"
        onClick={toggle}
        disabled={fixtureEnded || !currentTrack}
      >
        {isBusy ? (
          <LoaderCircle size={20} className="spin" />
        ) : isPlaying ? (
          <Pause size={21} fill="currentColor" />
        ) : (
          <Play size={21} fill="currentColor" />
        )}
      </IconButton>
      <IconButton
        label={real ? 'Next track' : 'Next demo track'}
        onClick={() => next()}
        disabled={nextDisabled}
      >
        <SkipForward size={19} />
      </IconButton>
      {showModeControls && (
        <IconButton
          label={`Repeat mode: ${repeatMode}`}
          className={`transport-secondary ${repeatMode !== 'off' ? 'active-toggle' : ''}`}
          aria-pressed={repeatMode !== 'off'}
          disabled={!queue.length}
          onClick={cycleRepeat}
        >
          {repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        </IconButton>
      )}
    </div>
  );
}
