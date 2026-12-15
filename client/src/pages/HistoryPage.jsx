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
        Development fixture activity only. Simulated playback is not recorded.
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
            Real playback tracking will arrive with the official player. Your
            demo controls do not create listening records.
          </p>
          <Link className="btn btn-secondary" to="/">
            Explore music
          </Link>
        </section>
      )}
      <ol className="history-list">
        {resource.data?.items.map((event) => (
          <li className="account-panel" key={event._id}>
            <img
              src={event.trackId?.artworkUrl || '/artwork/home-6.jpg'}
              alt=""
            />
            <div>
              <h2>{event.trackId?.title || 'Track unavailable'}</h2>
              <p>{event.trackId?.artists?.join(', ')}</p>
              <p className="caption">
                Development fixture · {event.eventType} ·{' '}
                {new Date(event.occurredAt).toLocaleString()}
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
        ))}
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
