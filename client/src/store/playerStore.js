import { create } from 'zustand';
import { tracks } from '../data/mockMusic.js';
const initial = {
  currentTrack: tracks[0],
  status: 'paused',
  position: 0,
  duration: tracks[0].duration,
  volume: 70,
  queue: tracks,
  queueIndex: 0,
};
export const usePlayerStore = create((set, get) => ({
  ...initial,
  reset: () => set(initial),
  selectTrack: (index) => {
    const track = get().queue[index];
    if (!track) return;
    set({
      currentTrack: track,
      queueIndex: index,
      position: 0,
      duration: track.duration,
      status: 'paused',
    });
  },
  loadQueue: (queue, index = 0) => {
    if (!queue.length)
      return set({
        queue: [],
        queueIndex: -1,
        currentTrack: null,
        duration: 0,
        position: 0,
        status: 'paused',
      });
    if (!queue[index]) return;
    set({
      queue,
      queueIndex: index,
      currentTrack: queue[index],
      position: 0,
      duration: queue[index].duration,
      status: 'paused',
    });
  },
  toggle: () => {
    if (get().currentTrack)
      set({ status: get().status === 'playing' ? 'paused' : 'playing' });
  },
  pause: () => set({ status: 'paused' }),
  next: () => get().selectTrack(get().queueIndex + 1),
  previous: () => get().selectTrack(get().queueIndex - 1),
  seek: (position) => {
    if (Number.isFinite(position))
      set({ position: Math.max(0, Math.min(get().duration, position)) });
  },
  setVolume: (volume) => {
    if (Number.isFinite(volume))
      set({ volume: Math.max(0, Math.min(100, volume)) });
  },
}));
