import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { libraryService } from '../services/library.service.js';
import { useResource } from '../features/common/useResource.js';
import {
  PageHeading,
  Feedback,
  ConfirmDialog,
  Pagination,
} from '../features/common/AccountUI.jsx';
export function HistoryPage() {
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState(false);
  const loader = useCallback(() => libraryService.history({ page }), [page]);
  const resource = useResource(loader);
  return (
    <div className="account-page">
      <PageHeading
        title="Listening history"
        action={
          <button
            className="btn btn-secondary"
            disabled={!resource.data?.total}
            onClick={() => setConfirm(true)}
          >
            Clear history
          </button>
        }
      >
        Private playback activity observed from the YouTube player and
        development fixtures. Simulated demo controls are not recorded.
      </PageHeading>
      <Feedback error={resource.error} />
      {resource.error && (
        <button className="btn btn-secondary" onClick={resource.reload}>
          Try again
        </button>
      )}
      {resource.loading && <p role="status">Loading history…</p>}
      {resource.data?.total === 0 && (
        <section className="account-panel empty-library">
          <h2>No listening history yet</h2>
          <p>
            Play tracks from YouTube Search or your library to record private
            listening activity.
          </p>
          <Link className="btn btn-secondary" to="/search">
            Explore music
          </Link>
        </section>
      )}
      <ol className="history-list">
        {resource.data?.items.map((event) => {
          const isAudio = event.source === 'html5-audio-player';
          const isVideo = event.source === 'youtube-iframe-player';
          const isReal = isAudio || isVideo;
          const sourceLabel = isAudio
            ? 'HTML5 Audio'
            : isVideo
              ? 'YouTube player'
              : 'Development fixture';
          const creator =
            event.trackId?.artists?.join(', ') ||
            event.trackId?.channelTitle ||
            'Unknown creator';
          return (
            <li className="account-panel" key={event._id}>
              <img
                src={event.trackId?.artworkUrl || '/artwork/home-6.jpg'}
                alt=""
              />
              <div>
                <h2>{event.trackId?.title || 'Track unavailable'}</h2>
                <p>{creator}</p>
                <p className="caption">
                  {sourceLabel} · {event.eventType}
                  {isReal && event.listenedDurationSeconds > 0
                    ? ` · ${event.listenedDurationSeconds}s listened`
                    : ''}{' '}
                  · {new Date(event.occurredAt).toLocaleString()}
                </p>
                {event.sessionId && (
                  <Link
                    className="text-link"
                    to={'/session/' + event.sessionId._id}
                  >
                    {event.sessionId.name}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <Pagination data={resource.data} setPage={setPage} />
      {confirm && (
        <ConfirmDialog
          title="Clear your listening history?"
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await libraryService.clearHistory();
            setPage(1);
            resource.reload();
          }}
        >
          This removes your activity records. Saved tracks, playlists and
          sessions remain.
        </ConfirmDialog>
      )}
    </div>
  );
}
