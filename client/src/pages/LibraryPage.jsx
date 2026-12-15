import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { libraryService } from '../services/library.service.js';
import { playlistService } from '../services/playlist.service.js';
import { sessionService } from '../services/session.service.js';
import { trackService } from '../services/track.service.js';
import { apiMessage } from '../services/api.js';
import { useResource } from '../features/common/useResource.js';
import {
  PageHeading,
  Feedback,
  Pagination,
  ConfirmDialog,
} from '../features/common/AccountUI.jsx';
import { TrackList } from '../features/library/TrackList.jsx';
import { PlaylistForm } from '../features/playlists/PlaylistForm.jsx';
import { tracks } from '../data/mockMusic.js';
import { useSessionStore } from '../store/sessionStore.js';
import { usePlayerStore } from '../store/playerStore.js';
import { useStartSession } from '../hooks/useStartSession.js';
import { isRealPlayableTrack, isTrackPlayable } from '../utils/track.js';

export function LibraryPage() {
  const [tab, setTab] = useState('tracks');
  const [page, setPage] = useState(1);
  const [create, setCreate] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const startSession = useStartSession();
  const loader = useCallback(
    () =>
      tab === 'tracks'
        ? libraryService.list({ page })
        : tab === 'playlists'
          ? playlistService.list({ page })
          : sessionService.list({ page, saved: 'true' }),
    [tab, page],
  );
  const resource = useResource(loader);
  async function action(task) {
    setBusy(true);
    setError('');
    try {
      await task();
      resource.reload();
    } catch (error) {
      setError(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="account-page">
      <PageHeading
        title="Library"
        action={
          <button className="btn btn-primary" onClick={() => setCreate(true)}>
            Create playlist
          </button>
        }
      >
        Your saved music, private playlists and vibe sessions.
      </PageHeading>
      <div className="account-tabs" role="group" aria-label="Library sections">
        {[
          ['tracks', 'Saved tracks'],
          ['playlists', 'Playlists'],
          ['sessions', 'Saved vibe sessions'],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Feedback error={error || resource.error} />
      {resource.error && (
        <button className="btn btn-secondary" onClick={resource.reload}>
          Try again
        </button>
      )}
      {resource.loading && <p role="status">Loading your library…</p>}
      {!resource.loading && resource.data && (
        <>
          {resource.data.items.length === 0 && (
            <section className="account-panel empty-library">
              <h2>
                {tab === 'tracks'
                  ? 'No saved tracks yet'
                  : tab === 'playlists'
                    ? 'No playlists yet'
                    : 'No saved vibe sessions yet'}
              </h2>
              <p>
                {tab === 'tracks'
                  ? 'Search YouTube music or save one of the illustrative tracks below to begin.'
                  : tab === 'playlists'
                    ? 'Create a private playlist for your next listening session.'
                    : 'Save a vibe session to revisit it here.'}
              </p>
              {tab === 'tracks' && (
                <Link className="btn btn-secondary" to="/search">
                  Search YouTube music
                </Link>
              )}
              {tab === 'sessions' && (
                <Link className="btn btn-secondary" to="/session">
                  Explore a vibe session
                </Link>
              )}
            </section>
          )}
          {tab === 'tracks' && (
            <TrackList
              items={resource.data.items}
              actions={(item, normalized) => (
                <>
                  {normalized &&
                    isRealPlayableTrack(normalized) &&
                    isTrackPlayable(normalized) && (
                      <>
                        <button
                          className="btn btn-primary"
                          disabled={busy}
                          onClick={() =>
                            usePlayerStore.getState().playNow(normalized, {
                              source: {
                                type: 'library',
                                label: 'Saved tracks',
                              },
                            })
                          }
                        >
                          Play
                        </button>
                        <button
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={() =>
                            usePlayerStore.getState().addToQueue(normalized)
                          }
                        >
                          Add to queue
                        </button>
                        <button
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={() => startSession(normalized)}
                        >
                          Start Vibe Session
                        </button>
                      </>
                    )}
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      action(() =>
                        libraryService.remove(
                          item.trackId?._id || item.trackId,
                        ),
                      )
                    }
                  >
                    Remove saved track
                  </button>
                </>
              )}
            />
          )}
          {tab === 'playlists' && (
            <div className="playlist-grid">
              {resource.data.items.map((item) => (
                <Link
                  className="playlist-card account-panel"
                  key={item._id}
                  to={'/playlists/' + item._id}
                >
                  <img src="/artwork/home-2.jpg" alt="" />
                  <span className="caption">Private playlist</span>
                  <h2>{item.name}</h2>
                  <p>{item.description || 'A space for your next feeling.'}</p>
                </Link>
              ))}
            </div>
          )}
          {tab === 'sessions' && (
            <div className="saved-sessions">
              {resource.data.items.map((item) => (
                <article className="account-panel" key={item._id}>
                  <h2>{item.name}</h2>
                  <p>
                    {item.selectedMood || 'No mood selected'} ·{' '}
                    {item.recommendationMode === 'stay'
                      ? 'Stay in the Vibe'
                      : 'Go Deeper'}{' '}
                    · {item.status}
                  </p>
                  <div className="account-actions">
                    <button
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() =>
                        action(async () => {
                          if (item.status !== 'active')
                            await sessionService.resume(item._id);
                          navigate('/session/' + item._id);
                        })
                      }
                    >
                      {item.status === 'active'
                        ? 'Open session'
                        : 'Resume session'}
                    </button>
                    <button
                      className="btn btn-secondary"
                      onClick={() => setDeleting(item._id)}
                    >
                      Delete session
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <Pagination data={resource.data} setPage={setPage} />
        </>
      )}
      {tab === 'tracks' && (
        <section className="account-panel">
          <h2>Explore sample tracks</h2>
          <p className="secondary">
            Development fixtures from the design. No verified provider metadata
            or audio.
          </p>
          <div className="fixture-grid">
            {tracks.map((track) => (
              <article key={track.id}>
                <img src={track.artwork} alt="" />
                <h3>{track.title}</h3>
                <p>{track.artist}</p>
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    action(async () => {
                      const saved = await trackService.fixture(track.id);
                      await libraryService.save(saved._id);
                    })
                  }
                >
                  Save {track.title}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {create && (
        <PlaylistForm
          onClose={() => setCreate(false)}
          onSave={async (body) => {
            const playlist = await playlistService.create(body);
            navigate('/playlists/' + playlist._id);
          }}
        />
      )}{' '}
      {deleting && (
        <ConfirmDialog
          title="Delete this session?"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await sessionService.remove(deleting);
            if (useSessionStore.getState().id === deleting)
              useSessionStore.getState().reset();
            resource.reload();
          }}
        >
          The session will be deleted. Any existing history keeps its track
          details.
        </ConfirmDialog>
      )}
    </div>
  );
}
