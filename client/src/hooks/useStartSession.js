import { useNavigate } from 'react-router-dom';
import { useSessionStore } from '../store/sessionStore.js';
import { usePlayerStore } from '../store/playerStore.js';
import { tracks } from '../data/mockMusic.js';
import { useAuthStore } from '../store/auth.store.js';
export function useStartSession() {
  const navigate = useNavigate();
  return async (track = tracks[0]) => {
    const queue = [track, ...tracks.filter((item) => item.id !== track.id)];
    usePlayerStore.getState().loadQueue(queue);
    useSessionStore.getState().start(track.id);
    if (useAuthStore.getState().user) {
      useSessionStore
        .getState()
        .selectMode(useAuthStore.getState().user.preferences.defaultMode);
      const ok = await useSessionStore.getState().createPersistent();
      navigate(ok ? '/session/' + useSessionStore.getState().id : '/session');
      return;
    }
    navigate('/session');
  };
}
