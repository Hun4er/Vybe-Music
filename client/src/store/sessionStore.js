import { create } from 'zustand';
import { sessionService } from '../services/session.service.js';
import { apiMessage } from '../services/api.js';
import { useAuthStore } from './auth.store.js';
import { trackService } from '../services/track.service.js';
import { tracks, recentTracks } from '../data/mockMusic.js';
import { usePlayerStore } from './playerStore.js';
let operation = 0;
const fixtureTracks = [...tracks, ...recentTracks];
export const initialSession = {
  id: 'demo-evening-drift',
  name: 'Evening Drift',
  seedTrackId: 'sunset-lover',
  mode: 'stay',
  status: 'active',
  progression: 'Warm flow',
  saved: false,
  persisted: false,
  selectedMood: '',
  busy: false,
  error: '',
};
const fromRecord = (record) => ({
  id: record._id,
  name: record.name,
  seedTrackId: record.seedTrackId,
  mode: record.recommendationMode,
  status: record.status === 'completed' ? 'ended' : record.status,
  saved: Boolean(record.savedAt),
  selectedMood: record.selectedMood || '',
  persisted: true,
});
export const useSessionStore = create((set, get) => ({
  ...initialSession,
  reset: () => {
    operation++;
    set(initialSession);
  },
  start: (seedTrackId = 'sunset-lover') => {
    operation++;
    set({ ...initialSession, seedTrackId });
  },
  rename: (name) => {
    if (name.trim()) {
      if (get().persisted)
        return get().mutate(() =>
          sessionService.update(get().id, { name: name.trim().slice(0, 60) }),
        );
      set({ name: name.trim().slice(0, 60) });
    }
  },
  selectMode: (mode) => {
    if (['stay', 'deeper'].includes(mode)) {
      if (get().persisted)
        return get().mutate(() =>
          sessionService.update(get().id, { recommendationMode: mode }),
        );
      set({ mode });
    }
  },
  save: () =>
    get().persisted
      ? get().mutate(() => sessionService.save(get().id))
      : set({ saved: true }),
  end: () =>
    get().persisted
      ? get().mutate(() => sessionService.end(get().id))
      : set({ status: 'ended' }),
  selectMood: (selectedMood) =>
    get().persisted
      ? get().mutate(() => sessionService.update(get().id, { selectedMood }))
      : set({ selectedMood }),
  async mutate(task) {
    if (get().busy) return false;
    const userId = useAuthStore.getState().user?.id;
    const version = ++operation;
    set({ busy: true, error: '' });
    try {
      const record = await task();
      if (useAuthStore.getState().user?.id !== userId || version !== operation)
        return false;
      set({ ...fromRecord(record), busy: false });
      return true;
    } catch (error) {
      if (useAuthStore.getState().user?.id === userId && version === operation)
        set({ busy: false, error: apiMessage(error) });
      return false;
    }
  },
  async load(id) {
    const version = ++operation;
    const userId = useAuthStore.getState().user?.id;
    set({ busy: true, error: '' });
    try {
      const record = await sessionService.get(id);
      if (version !== operation || useAuthStore.getState().user?.id !== userId)
        return;
      set({ ...fromRecord(record), busy: false });
      const seed =
        fixtureTracks.find(
          (track) => track.id === record.seedTrackId?.externalId,
        ) || tracks[0];
      usePlayerStore
        .getState()
        .loadQueue([seed, ...tracks.filter((track) => track.id !== seed.id)]);
    } catch (error) {
      if (version === operation && useAuthStore.getState().user?.id === userId)
        set({ busy: false, error: apiMessage(error) });
    }
  },
  createPersistent: () => {
    const state = get();
    return state.mutate(async () => {
      const seed = fixtureTracks.some((track) => track.id === state.seedTrackId)
        ? await trackService.fixture(state.seedTrackId)
        : null;
      return sessionService.create({
        name: state.name,
        recommendationMode: state.mode,
        ...(seed ? { seedTrackId: seed._id } : {}),
        ...(state.selectedMood ? { selectedMood: state.selectedMood } : {}),
      });
    });
  },
  resume: () => get().mutate(() => sessionService.resume(get().id)),
}));
// The music state owns cleanup; authentication transport stays domain-independent.
useAuthStore.subscribe((current, previous) => {
  if (previous.user?.id && current.user?.id !== previous.user.id) {
    useSessionStore.getState().reset();
    usePlayerStore.getState().reset();
  }
});
