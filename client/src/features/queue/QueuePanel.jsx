import {
  ArrowDown,
  ArrowUp,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { EmptyState } from '../../components/common/States.jsx';
import { Button } from '../../components/common/Button.jsx';
import { formatTime } from '../../utils/time.js';
import {
  getTrackCreator,
  hasAuthorizedAudio,
  isYouTubeTrack,
} from '../../utils/track.js';

export function QueuePanel({ compact = false }) {
  const {
    queue,
    queueIndex,
    queueHistory,
    queueSource,
    currentTrack,
    shuffle,
    repeatMode,
    selectTrack,
    removeFromQueue,
    reorderQueue,
    clearUpcoming,
    toggleShuffle,
    cycleRepeat,
  } = usePlayerStore();

  const upcoming = queue
    .map((track, index) => ({ track, index }))
    .filter((entry) => entry.index > queueIndex);
  const manualUpcoming = upcoming.filter(
    (entry) => entry.track.queueOrigin !== 'recommendation',
  );
  const recUpcoming = upcoming.filter(
    (entry) => entry.track.queueOrigin === 'recommendation',
  );

  const renderQueueRow = ({ track, index }, pos, groupLen) => (
    <li key={track.queueItemId} className="queue-item">
      <button
        type="button"
        className="queue-item-play"
        aria-label={`Play ${track.title} from queue`}
        onClick={() => selectTrack(index, { autoplay: true })}
      >
        <img src={track.artwork} alt="" />
        <div className="queue-meta">
          <strong>{track.title}</strong>
          <span>
            {getTrackCreator(track)} ·{' '}
            {track.queueOrigin === 'recommendation'
              ? track.recommendationMeta?.mode === 'deeper'
                ? 'Go Deeper'
                : 'Stay in Vibe'
              : hasAuthorizedAudio(track)
                ? 'Audio'
                : isYouTubeTrack(track)
                  ? 'YouTube'
                  : 'Demo'}
          </span>
        </div>
        <Play size={14} aria-hidden="true" />
      </button>
      <div className="queue-item-actions">
        {!compact && (
          <>
            <button
              type="button"
              className="icon-button"
              disabled={pos === 0}
              aria-label={`Move ${track.title} up in queue`}
              onClick={() => reorderQueue(index, index - 1)}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={pos >= groupLen - 1 && index >= queue.length - 1}
              aria-label={`Move ${track.title} down in queue`}
              onClick={() => reorderQueue(index, index + 1)}
            >
              <ArrowDown size={15} />
            </button>
          </>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={`Remove ${track.title} from queue`}
          onClick={() => removeFromQueue(track.queueItemId)}
        >
          {compact ? <X size={15} /> : <Trash2 size={15} />}
        </button>
      </div>
    </li>
  );

  return (
    <section
      className={`queue-panel ${compact ? 'queue-panel-compact' : ''}`}
      aria-label="Playback queue"
    >
      <div className="queue-panel-header">
        <div>
          <h2>Queue</h2>
          <p className="caption">
            {queueSource?.label || 'Active queue'} · {upcoming.length} upcoming
          </p>
        </div>
        <div className="queue-toolbar">
          <button
            type="button"
            className={`icon-button ${shuffle ? 'active-toggle' : ''}`}
            aria-pressed={shuffle}
            aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
            onClick={toggleShuffle}
          >
            <Shuffle size={17} />
          </button>
          <button
            type="button"
            className={`icon-button ${repeatMode !== 'off' ? 'active-toggle' : ''}`}
            aria-label={`Repeat mode: ${repeatMode}`}
            onClick={cycleRepeat}
          >
            {repeatMode === 'one' ? (
              <Repeat1 size={17} />
            ) : (
              <Repeat size={17} />
            )}
          </button>
          {upcoming.length > 0 && (
            <Button onClick={clearUpcoming}>Clear upcoming</Button>
          )}
        </div>
      </div>

      {currentTrack ? (
        <div className="queue-section">
          <h3>Now playing</h3>
          <div className="queue-current-card">
            <img src={currentTrack.artwork} alt="" />
            <div className="queue-meta">
              <strong>{currentTrack.title}</strong>
              <span>
                {getTrackCreator(currentTrack)} ·{' '}
                {hasAuthorizedAudio(currentTrack)
                  ? 'Audio'
                  : isYouTubeTrack(currentTrack)
                    ? 'YouTube'
                    : 'Demo'}
              </span>
            </div>
            <span className="caption">
              {formatTime(currentTrack.duration || 0)}
            </span>
          </div>
        </div>
      ) : (
        <EmptyState
          title="Queue is empty"
          message="Search for a song or start a Vibe Session with a supported track to begin."
        />
      )}

      {manualUpcoming.length > 0 && (
        <div className="queue-section">
          <h3>
            {recUpcoming.length > 0 ? 'Next in queue (Manual)' : 'Next up'}
          </h3>
          <ol className="queue-list">
            {manualUpcoming.map((entry, pos) =>
              renderQueueRow(entry, pos, manualUpcoming.length),
            )}
          </ol>
        </div>
      )}

      {recUpcoming.length > 0 && (
        <div className="queue-section">
          <h3>Recommended next</h3>
          <ol className="queue-list">
            {recUpcoming.map((entry, pos) =>
              renderQueueRow(entry, pos, recUpcoming.length),
            )}
          </ol>
        </div>
      )}

      {upcoming.length === 0 && (
        <div className="queue-section">
          <h3>Next up</h3>
          <p className="caption">
            No upcoming tracks queued. Use “Add to queue”, “Play next”, or
            choose Stay in the Vibe / Go Deeper in a supported session.
          </p>
        </div>
      )}

      {!compact && queueHistory.length > 0 && (
        <div className="queue-section">
          <h3>Recently in queue</h3>
          <ul className="queue-history-list">
            {queueHistory.slice(0, 6).map((item, idx) => (
              <li key={`${item.queueItemId || item.id}-hist-${idx}`}>
                <span>{item.title}</span>
                <span className="caption">{getTrackCreator(item)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
