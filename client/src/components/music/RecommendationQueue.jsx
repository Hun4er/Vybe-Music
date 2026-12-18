import { RefreshCw, X, AlertTriangle, Sparkles } from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore.js';
import { useSessionStore } from '../../store/sessionStore.js';
import { EmptyState, LoadingSkeleton } from '../common/States.jsx';
import { Button } from '../common/Button.jsx';
import {
  getTrackCreator,
  hasAuthorizedAudio,
  isRealPlayableTrack,
  isYouTubeTrack,
} from '../../utils/track.js';

export function RecommendationQueue() {
  const {
    queue,
    queueIndex,
    manualQueue,
    recommendationQueue,
    selectTrack,
    removeFromQueue,
    currentTrack,
    queueSource,
  } = usePlayerStore();
  const {
    mode,
    progressionDirection,
    isSupportedSeed,
    intelligenceLevel,
    recommendationMethodLabel,
    recommendationStatus,
    recommendationError,
    refreshRecommendations,
    selectMode,
  } = useSessionStore();

  const indexedUpcoming = queue
    .map((track, index) => ({ track, index }))
    .filter((item) => item.index > queueIndex);

  const manualItems = isSupportedSeed
    ? indexedUpcoming.filter(
        (item) => item.track.queueOrigin !== 'recommendation',
      )
    : [];
  const recItems = isSupportedSeed
    ? indexedUpcoming.filter(
        (item) => item.track.queueOrigin === 'recommendation',
      )
    : indexedUpcoming;

  const real = isRealPlayableTrack(currentTrack);
  const loading = isSupportedSeed && recommendationStatus === 'loading';
  const modeTitle =
    mode === 'deeper'
      ? `Go Deeper · ${(progressionDirection || 'acoustic_immersion').replace('_', ' ')}`
      : 'Stay in the Vibe';
  const isExternalLevel =
    intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES' ||
    intelligenceLevel === 'LEVEL_3_METADATA';

  return (
    <aside
      className="recommendation-queue"
      aria-label="Upcoming recommendations"
    >
      <div className="rec-queue-head">
        <div>
          <h2>
            {isSupportedSeed
              ? 'Recommended next'
              : real
                ? 'Up next in queue'
                : 'Upcoming recommendations'}
          </h2>
          <p className="caption">
            {isSupportedSeed
              ? `${modeTitle} · ${recommendationQueue.length} ${isExternalLevel && recommendationMethodLabel ? recommendationMethodLabel.toLowerCase() : 'algorithm tracks'} queued`
              : real
                ? `${queueSource?.label || 'Active queue'} · Unmapped external track`
                : 'Illustrative session · Sample recommendations'}
          </p>
        </div>
        {isSupportedSeed && (
          <Button
            onClick={() => void refreshRecommendations()}
            disabled={loading}
            aria-label="Refresh recommendation queue"
          >
            <RefreshCw size={14} className={loading ? 'vybe-spin' : ''} />
            Refresh
          </Button>
        )}
      </div>

      {isSupportedSeed &&
        (recommendationStatus === 'degraded' ||
          recommendationStatus === 'error') && (
          <div className="rec-degraded-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <div>
              <strong>Recommendation engine degraded</strong>
              <p>
                {recommendationError ||
                  'Unable to reach the recommendation service. Audio playback and manual queue remain active.'}
              </p>
            </div>
            <Button onClick={() => void selectMode(mode)}>Retry</Button>
          </div>
        )}

      {manualItems.length > 0 && (
        <div className="rec-subsection" aria-label="Manual user queue">
          <h3 className="rec-subhead">
            Up next in your queue ({manualQueue.length})
          </h3>
          <ol>
            {manualItems.map(({ track, index }) => (
              <li
                key={track.queueItemId || track.id}
                className="rec-queue-item-wrap"
              >
                <button
                  type="button"
                  className="recommendation-card"
                  aria-label={`Select ${track.title} by ${getTrackCreator(track)}`}
                  onClick={() => selectTrack(index, { autoplay: true })}
                >
                  <div className="queue-art">
                    <img src={track.artwork} alt="" />
                    <span>{index - queueIndex}</span>
                  </div>
                  <div>
                    <h3>
                      {track.title} <span>— {getTrackCreator(track)}</span>
                    </h3>
                    <p>Added manually · Preserved across mode changes</p>
                  </div>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {loading && recItems.length === 0 ? (
        <div className="search-skeletons" aria-label="Loading recommendations">
          <LoadingSkeleton />
          <LoadingSkeleton />
          <LoadingSkeleton />
        </div>
      ) : recItems.length ? (
        <ol data-testid="algorithm-recommendation-list">
          {recItems.map(({ track, index }, pos) => {
            const meta = track.recommendationMeta;
            const pct =
              meta && typeof meta.modeCompatibilityScore === 'number'
                ? `${Math.round(meta.modeCompatibilityScore * 100)}% fit`
                : null;
            const lowConf = meta?.predictionUncertainty === 'low';
            return (
              <li
                key={track.queueItemId || track.id}
                className="rec-queue-item-wrap"
              >
                <button
                  type="button"
                  className="recommendation-card"
                  aria-label={`Select ${track.title} by ${getTrackCreator(track)}`}
                  onClick={() => selectTrack(index, { autoplay: real })}
                >
                  <div className="queue-art">
                    <img src={track.artwork} alt="" />
                    <span>
                      {isSupportedSeed ? pos + 1 : index - queueIndex}
                    </span>
                  </div>
                  <div className="rec-card-body">
                    <div className="rec-card-topline">
                      <h3>
                        {track.title} <span>— {getTrackCreator(track)}</span>
                      </h3>
                      {pct && (
                        <span className="rec-score-pill">
                          <Sparkles size={11} aria-hidden="true" />
                          {pct}
                        </span>
                      )}
                    </div>
                    <p>
                      {track.reason ||
                        (hasAuthorizedAudio(track)
                          ? 'Queued authorized audio track.'
                          : isYouTubeTrack(track)
                            ? 'Queued YouTube track.'
                            : 'A sample track for this session.')}
                    </p>
                    {lowConf && (
                      <small className="caption rec-uncertainty-note">
                        Acoustic-weighted match (low emotion prediction
                        certainty)
                      </small>
                    )}
                  </div>
                </button>
                {isSupportedSeed && track.queueItemId && (
                  <button
                    type="button"
                    className="icon-button rec-remove-btn"
                    aria-label={`Remove ${track.title} from recommendations`}
                    onClick={() => removeFromQueue(track.queueItemId)}
                  >
                    <X size={15} />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyState
          title="You’ve reached the end"
          message={
            isSupportedSeed
              ? 'Refresh recommendations or select Stay in the Vibe / Go Deeper to repopulate your queue.'
              : real
                ? 'Discover or search more tracks to add them to your queue.'
                : 'Start a new demo session to explore again.'
          }
        />
      )}
    </aside>
  );
}
