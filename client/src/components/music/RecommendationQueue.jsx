import { usePlayerStore } from '../../store/playerStore.js';
import { EmptyState } from '../common/States.jsx';
export function RecommendationQueue() {
  const { queue, queueIndex, selectTrack } = usePlayerStore();
  const upcoming = queue
    .map((track, index) => ({ track, index }))
    .filter((item) => item.index > queueIndex);
  return (
    <aside
      className="recommendation-queue"
      aria-label="Upcoming recommendations"
    >
      <h2>Upcoming recommendations</h2>
      <p className="caption">Illustrative session · Sample recommendations</p>
      {upcoming.length ? (
        <ol>
          {upcoming.map(({ track, index }) => (
            <li key={track.id}>
              <button
                className="recommendation-card"
                aria-label={`Select ${track.title} by ${track.artist}`}
                onClick={() => selectTrack(index)}
              >
                <div className="queue-art">
                  <img src={track.artwork} alt="" />
                  <span>{index - queueIndex}</span>
                </div>
                <div>
                  <h3>
                    {track.title} <span>— {track.artist}</span>
                  </h3>
                  <p>{track.reason || 'A sample track for this session.'}</p>
                </div>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          title="You’ve reached the end"
          message="Start a new demo session to explore again."
        />
      )}
    </aside>
  );
}
