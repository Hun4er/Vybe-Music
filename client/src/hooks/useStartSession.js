import { useNavigate } from 'react-router-dom';
import { useSessionStore } from '../store/sessionStore.js';
import { usePlayerStore } from '../store/playerStore.js';
import { tracks } from '../data/mockMusic.js';
import { useAuthStore } from '../store/auth.store.js';
import {
  isRealPlayableTrack,
  isSupportedRecommendationSeed,
  normalizeClientTrack,
} from '../utils/track.js';

export function useStartSession() {
  const navigate = useNavigate();
  return async (rawTrack = tracks[0], options = {}) => {
    const track = normalizeClientTrack(rawTrack);

    if (isSupportedRecommendationSeed(track)) {
      const result = await useSessionStore
        .getState()
        .startSupportedSession(track, options);
      navigate(result?.id ? '/session/' + result.id : '/session');
      return;
    }

    const real = isRealPlayableTrack(track);

    if (real) {
      usePlayerStore.getState().playNow(track, {
        source: { type: 'session', label: options.name || track.title },
      });
      useSessionStore.getState().start(track.externalId, track);
    } else {
      const queue = [track, ...tracks.filter((item) => item.id !== track.id)];
      usePlayerStore.getState().loadQueue(queue);
      useSessionStore.getState().start(track.id, null);
    }

    const user = useAuthStore.getState().user;
    if (user) {
      await useSessionStore
        .getState()
        .selectMode(user.preferences?.defaultMode || 'stay');
      const ok = await useSessionStore.getState().createPersistent();
      navigate(ok ? '/session/' + useSessionStore.getState().id : '/session');
      return;
    }
    navigate('/session');
  };
}
