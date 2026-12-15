import { usePlayerStore } from '../../store/playerStore.js';
import { EmptyState } from '../common/States.jsx';
import {
  getTrackCreator,
  hasAuthorizedAudio,
  isRealPlayableTrack,
  isYouTubeTrack,
} from '../../utils/track.js';

export function RecommendationQueue() {
  const { queue, queueIndex, selectTrack, currentTrack, queueSource } =
    usePlayerStore();
  const upcoming = queue
    .map((track, index) => ({ track, index }))
    .filter((item) => item.index > queueIndex);
  const real = isRealPlayableTrack(currentTrack);

  return (
    <aside
      className="recommendation-queue"
      aria-label="Upcoming recommendations"
    >
      <h2>{real ? 'Up next in queue' : 'Upcoming recommendations'}</h2>
      <p className="caption">
        {real
          ? `${queueSource?.label || 'Active queue'} · Trained AI ranking arrives in future phases`
          : 'Illustrative session · Sample recommendations'}
      </p>
      {upcoming.length ? (
        <ol>
          {upcoming.map(({ track, index }) => (
            <li key={track.queueItemId || track.id}>
              <button
                className="recommendation-card"
                aria-label={`Select ${track.title} by ${getTrackCreator(track)}`}
                onClick={() => selectTrack(index, { autoplay: real })}
              >
                <div className="queue-art">
                  <img src={track.artwork} alt="" />
                  <span>{index - queueIndex}</span>
                </div>
                <div>
                  <h3>
                    {track.title} <span>— {getTrackCreator(track)}</span>
                  </h3>
                  <p>
                    {track.reason ||
                      (hasAuthorizedAudio(track)
                        ? 'Queued authorized audio track.'
                        : isYouTubeTrack(track)
                          ? 'Queued YouTube track.'
                          : 'A sample track for this session.')}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          title="You’ve reached the end"
          message={
            real
              ? 'Discover or search more tracks to add them to your queue.'
              : 'Start a new demo session to explore again.'
          }
        />
      )}
    </aside>
  );
}
