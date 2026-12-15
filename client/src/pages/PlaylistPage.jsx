import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react';
import { playlistService } from '../services/playlist.service.js';
import { trackService } from '../services/track.service.js';
import { apiMessage } from '../services/api.js';
import { tracks } from '../data/mockMusic.js';
import { useResource } from '../features/common/useResource.js';
import { TrackList } from '../features/library/TrackList.jsx';
import { PlaylistForm } from '../features/playlists/PlaylistForm.jsx';
import {
  Feedback,
  ConfirmDialog,
  Pagination,
} from '../features/common/AccountUI.jsx';
export function PlaylistPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loader = useCallback(
    () => playlistService.get(id, { page }),
    [id, page],
  );
  const resource = useResource(loader);
  const playlist = resource.data;
  async function action(task) {
    setBusy(true);
    setError('');
    try {
      await task();
      resource.reload();
    } catch (error) {
      setError(apiMessage(error));
      resource.reload();
    } finally {
      setBusy(false);
    }
  }
  if (resource.loading) return <p role="status">Loading playlist…</p>;
  if (!playlist)
    return (
      <div className="account-page">
        <Feedback error={resource.error} />
        <button className="btn btn-secondary" onClick={resource.reload}>
          Try again
        </button>
      </div>
    );
  return (
    <div className="account-page">
      <header className="playlist-hero">
        <img src="/artwork/home-2.jpg" alt="Illustrative playlist artwork" />
        <div>
          <span className="eyebrow">Private playlist</span>
          <h1>{playlist.name}</h1>
          <p>
            {playlist.description || 'Your own collection of musical moments.'}
          </p>
          <p className="caption">
            {playlist.tracks.total} tracks · Development fixtures · No audio
          </p>
          <div className="account-actions">
            <button className="btn btn-secondary" onClick={() => setEdit(true)}>
              Edit playlist
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => setConfirm(true)}
            >
              Delete playlist
            </button>
          </div>
        </div>
      </header>
      <Feedback error={error} />
      {!playlist.tracks.total && (
        <section className="account-panel empty-library">
          <h2>Your playlist starts here</h2>
          <p>Add an illustrative track below.</p>
        </section>
      )}
      <TrackList
        items={playlist.tracks.items}
        actions={(item) => (
          <>
            <button
              className="icon-button"
              aria-label={'Move up ' + (item.trackId?.title || 'track')}
              disabled={busy || item.position === 0}
              onClick={() =>
                action(() =>
                  playlistService.reorder(
                    id,
                    item._id,
                    item.position - 1,
                    playlist.revision,
                  ),
                )
              }
            >
              <ArrowUp size={18} />
            </button>
            <button
              className="icon-button"
              aria-label={'Move down ' + (item.trackId?.title || 'track')}
              disabled={busy || item.position >= playlist.tracks.total - 1}
              onClick={() =>
                action(() =>
                  playlistService.reorder(
                    id,
                    item._id,
                    item.position + 1,
                    playlist.revision,
                  ),
                )
              }
            >
              <ArrowDown size={18} />
            </button>
            <button
              className="icon-button"
              aria-label={
                'Remove ' + (item.trackId?.title || 'unavailable track')
              }
              disabled={busy}
              onClick={() =>
                action(() => playlistService.removeTrack(id, item._id))
              }
            >
              <Trash2 size={18} />
            </button>
          </>
        )}
      />
      <Pagination data={playlist.tracks} setPage={setPage} />
      <section className="account-panel">
        <h2>Add a sample track</h2>
        <p className="secondary">
          Illustrative fixtures only. Duplicate tracks are not added twice.
        </p>
        <div className="account-actions">
          {tracks.map((track) => (
            <button
              key={track.id}
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                action(async () => {
                  const record = await trackService.fixture(track.id);
                  await playlistService.addTrack(id, record._id);
                })
              }
            >
              Add {track.title}
            </button>
          ))}
        </div>
      </section>
      {edit && (
        <PlaylistForm
          playlist={playlist}
          onClose={() => setEdit(false)}
          onSave={async (body) => {
            await playlistService.update(id, body);
            resource.reload();
          }}
        />
      )}{' '}
      {confirm && (
        <ConfirmDialog
          title="Delete this playlist?"
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await playlistService.remove(id);
            navigate('/library');
          }}
        >
          The playlist and its items will be removed. Your saved tracks will
          remain.
        </ConfirmDialog>
      )}
    </div>
  );
}
