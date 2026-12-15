import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Modal } from '../../components/common/Modal.jsx';
import { Button } from '../../components/common/Button.jsx';
import { Feedback } from '../common/AccountUI.jsx';
import { playlistService } from '../../services/playlist.service.js';
import { apiMessage } from '../../services/api.js';
import { getTrackCreator } from '../../utils/track.js';

export function AddToPlaylistModal({
  track,
  resolveTrackId,
  onClose,
  onAdded,
}) {
  const [playlists, setPlaylists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await playlistService.list({ page: 1, limit: 50 });
        if (!cancelled) setPlaylists(res.items || []);
      } catch (err) {
        if (!cancelled) setError(apiMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function addToPlaylist(playlist) {
    setBusy(true);
    setError('');
    try {
      const dbTrackId = await resolveTrackId(track);
      await playlistService.addTrack(playlist._id, dbTrackId);
      onAdded?.(`Added "${track.title}" to "${playlist.name}".`);
      onClose();
    } catch (err) {
      setError(apiMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function createAndAdd(event) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setBusy(true);
    setError('');
    try {
      const dbTrackId = await resolveTrackId(track);
      const playlist = await playlistService.create({ name: trimmed });
      await playlistService.addTrack(playlist._id, dbTrackId);
      onAdded?.(`Created "${playlist.name}" and added "${track.title}".`);
      onClose();
    } catch (err) {
      setError(apiMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add to playlist" onClose={onClose}>
      <p className="caption">
        {track.title} · {getTrackCreator(track)}
      </p>
      <Feedback error={error} />
      {loading && <p role="status">Loading your playlists…</p>}
      {!loading && playlists.length > 0 && (
        <ul className="playlist-picker-list">
          {playlists.map((playlist) => (
            <li key={playlist._id}>
              <button
                type="button"
                className="btn btn-secondary playlist-picker-item"
                disabled={busy}
                onClick={() => addToPlaylist(playlist)}
              >
                <span>{playlist.name}</span>
                <Plus size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && playlists.length === 0 && (
        <p className="caption">
          You don’t have any playlists yet. Create one below.
        </p>
      )}
      <form className="playlist-quick-create" onSubmit={createAndAdd}>
        <label htmlFor="quick-playlist-name">New private playlist</label>
        <div className="quick-create-row">
          <input
            id="quick-playlist-name"
            placeholder="Playlist name…"
            maxLength={100}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !newName.trim()}
          >
            Create &amp; add
          </Button>
        </div>
      </form>
      <div className="modal-actions">
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}
