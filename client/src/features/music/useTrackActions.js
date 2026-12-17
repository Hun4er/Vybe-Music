import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store.js';
import { usePlayerStore } from '../../store/playerStore.js';
import { useStartSession } from '../../hooks/useStartSession.js';
import { musicService } from '../../services/music.service.js';
import { libraryService } from '../../services/library.service.js';
import { trackService } from '../../services/track.service.js';
import { apiMessage } from '../../services/api.js';
import {
  isRealPlayableTrack,
  normalizeClientTrack,
} from '../../utils/track.js';

export function useTrackActions() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const startSession = useStartSession();
  const [busyId, setBusyId] = useState(null);
  const [savedIds, setSavedIds] = useState(() => new Set());
  const [playlistModalTrack, setPlaylistModalTrack] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const ensureResolvedTrackId = useCallback(async (rawTrack) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track) return null;
    if (track.dbId) return track.dbId;
    if (isRealPlayableTrack(track)) {
      const resolved = await musicService.resolveTrack(
        track.externalId || track.researchRecordingId,
        track.sourceProvider,
      );
      return resolved._id;
    }
    const fixture = await trackService.fixture(track.id);
    return fixture._id;
  }, []);

  const saveTrack = useCallback(
    async (rawTrack) => {
      const track = normalizeClientTrack(rawTrack);
      if (!track) return false;
      if (!user) {
        navigate('/login');
        return false;
      }
      setBusyId(track.id);
      setError('');
      setNotice('');
      try {
        const dbId = await ensureResolvedTrackId(track);
        await libraryService.save(dbId);
        setSavedIds((prev) => new Set(prev).add(track.id));
        setNotice(`Saved "${track.title}" to your library.`);
        return true;
      } catch (err) {
        setError(apiMessage(err));
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [ensureResolvedTrackId, navigate, user],
  );

  const playTrack = useCallback((rawTrack, options = {}) => {
    usePlayerStore.getState().playNow(rawTrack, options);
  }, []);

  const playNext = useCallback((rawTrack) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track) return;
    usePlayerStore.getState().playNext(track);
    setNotice(`"${track.title}" will play next.`);
  }, []);

  const addToQueue = useCallback((rawTrack) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track) return;
    usePlayerStore.getState().addToQueue(track);
    setNotice(`Added "${track.title}" to queue.`);
  }, []);

  const openAddToPlaylist = useCallback(
    (rawTrack) => {
      if (!user) {
        navigate('/login');
        return;
      }
      setPlaylistModalTrack(normalizeClientTrack(rawTrack));
    },
    [navigate, user],
  );

  return {
    busyId,
    savedIds,
    notice,
    error,
    clearMessages: () => {
      setNotice('');
      setError('');
    },
    playlistModalTrack,
    closePlaylistModal: () => setPlaylistModalTrack(null),
    ensureResolvedTrackId,
    playTrack,
    playNext,
    addToQueue,
    saveTrack,
    openAddToPlaylist,
    startVibeSession: startSession,
  };
}
