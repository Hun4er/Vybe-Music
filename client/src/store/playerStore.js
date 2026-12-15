import { create } from 'zustand';
import { tracks } from '../data/mockMusic.js';
import { playerManager } from '../features/player/playerManager.js';
import { musicService } from '../services/music.service.js';
import { useAuthStore } from './auth.store.js';
import {
  isTrackPlayable,
  isYouTubeTrack,
  normalizeClientTrack,
} from '../utils/track.js';

let queueItemSeq = 1;
let instanceSeq = 1;
let eventSeq = 1;
const resolvedTrackIds = new Map();
let activeSessionGetter = () => null;

export function registerSessionContextGetter(fn) {
  activeSessionGetter = fn;
}

function withQueueId(rawTrack) {
  const track = normalizeClientTrack(rawTrack);
  if (!track) return null;
  return {
    ...track,
    queueItemId: rawTrack.queueItemId || `qi-${track.id}-${queueItemSeq++}`,
  };
}

function nextPlaybackInstanceId() {
  return `pb-${Date.now()}-${instanceSeq++}`;
}

function shuffleArray(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function resolveDbTrackId(track) {
  if (!isYouTubeTrack(track)) return null;
  if (track.dbId) return track.dbId;
  const cached = resolvedTrackIds.get(track.externalId);
  if (cached) return cached;
  const record = await musicService.resolveTrack(track.externalId);
  if (record?._id) {
    resolvedTrackIds.set(track.externalId, record._id);
    return record._id;
  }
  return null;
}

async function emitListeningEvent(
  eventType,
  track,
  position,
  playbackInstanceId,
) {
  const user = useAuthStore.getState().user;
  if (!user || !isYouTubeTrack(track) || !playbackInstanceId) return;
  try {
    const dbTrackId = await resolveDbTrackId(track);
    if (!dbTrackId) return;
    const sessionId = activeSessionGetter?.() || undefined;
    const listenedDurationSeconds = Math.max(
      0,
      Math.round(playerManager.getObservedListeningSeconds()),
    );
    await musicService.recordListeningEvent({
      trackId: dbTrackId,
      ...(sessionId ? { sessionId } : {}),
      playbackInstanceId,
      eventType,
      playbackPositionSeconds: Math.max(0, Math.round(position || 0)),
      listenedDurationSeconds,
      clientEventId: `${playbackInstanceId}-${eventType}-${eventSeq++}`,
      occurredAt: new Date().toISOString(),
    });
  } catch {
    /* Listening activity logging never interrupts playback. */
  }
}

const initialQueue = tracks.map(withQueueId);
const initial = {
  currentTrack: initialQueue[0],
  status: 'paused',
  position: 0,
  duration: initialQueue[0].duration,
  volume: 70,
  muted: false,
  queue: initialQueue,
  originalQueue: initialQueue,
  queueHistory: [],
  queueIndex: 0,
  queueSource: { type: 'fixture', label: 'Illustrative session' },
  shuffle: false,
  repeatMode: 'off',
  playerReady: false,
  playerError: null,
  presentationMode: 'standard',
  nowPlayingOpen: false,
  queueOpen: false,
  playbackInstanceId: null,
  hasStartedCurrentInstance: false,
  completedInstanceId: null,
  consecutiveFailures: 0,
  complianceNotice: '',
};

export const usePlayerStore = create((set, get) => ({
  ...initial,

  reset: () => {
    playerManager.pause();
    playerManager.resetListeningDuration();
    const freshQueue = tracks.map(withQueueId);
    set({
      ...initial,
      queue: freshQueue,
      originalQueue: freshQueue,
      currentTrack: freshQueue[0],
      duration: freshQueue[0].duration,
    });
  },

  clearError: () => set({ playerError: null, complianceNotice: '' }),

  setPresentationMode: (mode) => {
    if (!['standard', 'expanded', 'immersive'].includes(mode)) return;
    set((state) => ({
      presentationMode: mode,
      nowPlayingOpen: mode === 'standard' ? state.nowPlayingOpen : true,
      complianceNotice: '',
    }));
  },

  setNowPlayingOpen: (open) => {
    const state = get();
    if (
      !open &&
      state.presentationMode === 'standard' &&
      isYouTubeTrack(state.currentTrack) &&
      (state.status === 'playing' || state.status === 'buffering')
    ) {
      playerManager.pause();
      set({
        nowPlayingOpen: false,
        status: 'paused',
        complianceNotice:
          'Playback paused because the official YouTube video player must remain visible while playing.',
      });
      return;
    }
    set({ nowPlayingOpen: Boolean(open), complianceNotice: '' });
  },

  setQueueOpen: (open) => set({ queueOpen: Boolean(open) }),

  selectTrack: (index, options = {}) => {
    const state = get();
    const track = state.queue[index];
    if (!track) return;
    const { autoplay = false, reason = 'select' } = options;

    if (
      reason === 'skip' &&
      state.currentTrack &&
      isYouTubeTrack(state.currentTrack) &&
      state.hasStartedCurrentInstance
    ) {
      void emitListeningEvent(
        'skip',
        state.currentTrack,
        state.position,
        state.playbackInstanceId,
      );
    }

    const prevHistory = state.currentTrack
      ? [state.currentTrack, ...state.queueHistory].slice(0, 25)
      : state.queueHistory;

    const yt = isYouTubeTrack(track);
    if (!yt && isYouTubeTrack(state.currentTrack)) {
      playerManager.pause();
      playerManager.resetListeningDuration();
    }

    if (yt && !isTrackPlayable(track)) {
      const nextFailures = state.consecutiveFailures + 1;
      set({
        currentTrack: track,
        queueIndex: index,
        queueHistory: prevHistory,
        position: 0,
        duration: track.duration || 0,
        status: 'error',
        playerError: {
          code: 'YOUTUBE_EMBED_RESTRICTED',
          message: 'This track is unavailable or cannot be embedded.',
          retryable: false,
        },
        nowPlayingOpen: true,
        consecutiveFailures: nextFailures,
        playbackInstanceId: null,
        hasStartedCurrentInstance: false,
      });
      return;
    }

    const instanceId = yt ? nextPlaybackInstanceId() : null;
    set({
      currentTrack: track,
      queueIndex: index,
      queueHistory:
        state.currentTrack && index !== state.queueIndex
          ? prevHistory
          : state.queueHistory,
      position: 0,
      duration: track.duration || 0,
      status: yt && autoplay ? 'loading' : 'paused',
      playerError: null,
      complianceNotice: '',
      nowPlayingOpen: yt ? true : state.nowPlayingOpen,
      playbackInstanceId: instanceId,
      hasStartedCurrentInstance: false,
      completedInstanceId: null,
    });

    if (yt) {
      playerManager.loadVideo(track.externalId, { autoplay });
      playerManager.setVolume(state.volume);
      playerManager.setMuted(state.muted);
    }
  },

  loadQueue: (rawQueue, index = 0, options = {}) => {
    const { autoplay = false, source } = options;
    const normalized = (rawQueue || []).map(withQueueId).filter(Boolean);
    if (!normalized.length) {
      playerManager.pause();
      playerManager.resetListeningDuration();
      return set({
        queue: [],
        originalQueue: [],
        queueIndex: -1,
        currentTrack: null,
        duration: 0,
        position: 0,
        status: 'paused',
        playerError: null,
        playbackInstanceId: null,
        hasStartedCurrentInstance: false,
      });
    }
    if (!normalized[index]) return;
    const active = normalized[index];
    const yt = isYouTubeTrack(active);
    if (!yt && isYouTubeTrack(get().currentTrack)) {
      playerManager.pause();
      playerManager.resetListeningDuration();
    }
    const instanceId = yt ? nextPlaybackInstanceId() : null;
    set({
      queue: normalized,
      originalQueue: normalized,
      queueIndex: index,
      currentTrack: active,
      position: 0,
      duration: active.duration || 0,
      status: yt && autoplay ? 'loading' : 'paused',
      playerError: null,
      complianceNotice: '',
      shuffle: false,
      queueSource:
        source ||
        (yt
          ? { type: 'youtube', label: 'YouTube Queue' }
          : { type: 'fixture', label: 'Illustrative session' }),
      nowPlayingOpen: yt ? true : get().nowPlayingOpen,
      playbackInstanceId: instanceId,
      hasStartedCurrentInstance: false,
      completedInstanceId: null,
      consecutiveFailures: 0,
    });

    if (yt) {
      playerManager.loadVideo(active.externalId, { autoplay });
      playerManager.setVolume(get().volume);
      playerManager.setMuted(get().muted);
    }
  },

  playNow: (rawTrack, options = {}) => {
    const track = withQueueId(rawTrack);
    if (!track) return;
    const { queue: customQueue, index, source } = options;
    if (Array.isArray(customQueue) && customQueue.length > 0) {
      const targetIndex =
        typeof index === 'number'
          ? index
          : Math.max(
              0,
              customQueue.findIndex(
                (item) =>
                  (item.externalId || item.id) ===
                  (track.externalId || track.id),
              ),
            );
      get().loadQueue(customQueue, targetIndex, { autoplay: true, source });
      return;
    }
    get().loadQueue([track], 0, {
      autoplay: true,
      source: source || {
        type: isYouTubeTrack(track) ? 'youtube' : 'fixture',
        label: isYouTubeTrack(track) ? 'Now Playing' : 'Illustrative session',
      },
    });
  },

  playNext: (rawTrack) => {
    const item = withQueueId(rawTrack);
    if (!item) return;
    const state = get();
    if (!state.queue.length || state.queueIndex < 0) {
      get().loadQueue([item], 0, {
        autoplay: false,
        source: { type: 'queue', label: 'User Queue' },
      });
      return;
    }
    const insertAt = state.queueIndex + 1;
    const nextQueue = [
      ...state.queue.slice(0, insertAt),
      item,
      ...state.queue.slice(insertAt),
    ];
    set({
      queue: nextQueue,
      originalQueue: [...state.originalQueue, item],
    });
  },

  addToQueue: (rawTrack) => {
    const item = withQueueId(rawTrack);
    if (!item) return;
    const state = get();
    if (!state.queue.length || state.queueIndex < 0) {
      get().loadQueue([item], 0, {
        autoplay: false,
        source: { type: 'queue', label: 'User Queue' },
      });
      return;
    }
    set({
      queue: [...state.queue, item],
      originalQueue: [...state.originalQueue, item],
    });
  },

  removeFromQueue: (queueItemId) => {
    const state = get();
    const removeIdx = state.queue.findIndex(
      (item) => item.queueItemId === queueItemId,
    );
    if (removeIdx === -1) return;

    const nextQueue = state.queue.filter((_, i) => i !== removeIdx);
    const nextOriginal = state.originalQueue.filter(
      (item) => item.queueItemId !== queueItemId,
    );

    if (!nextQueue.length) {
      playerManager.pause();
      playerManager.resetListeningDuration();
      set({
        queue: [],
        originalQueue: [],
        queueIndex: -1,
        currentTrack: null,
        status: 'paused',
        position: 0,
        duration: 0,
      });
      return;
    }

    if (removeIdx < state.queueIndex) {
      set({
        queue: nextQueue,
        originalQueue: nextOriginal,
        queueIndex: state.queueIndex - 1,
      });
      return;
    }

    if (removeIdx === state.queueIndex) {
      const nextIdx = Math.min(removeIdx, nextQueue.length - 1);
      set({ queue: nextQueue, originalQueue: nextOriginal });
      get().selectTrack(nextIdx, {
        autoplay: state.status === 'playing',
        reason: 'skip',
      });
      return;
    }

    set({ queue: nextQueue, originalQueue: nextOriginal });
  },

  reorderQueue: (fromIndex, toIndex) => {
    const state = get();
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.queue.length ||
      toIndex >= state.queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const nextQueue = [...state.queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);
    const currentId = state.currentTrack?.queueItemId;
    const nextIndex = currentId
      ? nextQueue.findIndex((item) => item.queueItemId === currentId)
      : state.queueIndex;
    set({ queue: nextQueue, queueIndex: nextIndex });
  },

  clearUpcoming: () => {
    const state = get();
    if (state.queueIndex < 0) return;
    const kept = state.queue.slice(0, state.queueIndex + 1);
    set({
      queue: kept,
      originalQueue: kept,
    });
  },

  toggleShuffle: () => {
    const state = get();
    if (!state.queue.length) {
      set({ shuffle: !state.shuffle });
      return;
    }
    if (!state.shuffle) {
      const current = state.queue[state.queueIndex];
      const before = state.queue.slice(0, Math.max(0, state.queueIndex));
      const after = shuffleArray(state.queue.slice(state.queueIndex + 1));
      set({
        shuffle: true,
        originalQueue: state.queue,
        queue: current
          ? [...before, current, ...after]
          : shuffleArray(state.queue),
      });
    } else {
      const currentId = state.currentTrack?.queueItemId;
      const restored = state.originalQueue.length
        ? state.originalQueue
        : state.queue;
      const nextIndex = currentId
        ? Math.max(
            0,
            restored.findIndex((item) => item.queueItemId === currentId),
          )
        : 0;
      set({
        shuffle: false,
        queue: restored,
        queueIndex: nextIndex,
      });
    }
  },

  cycleRepeat: () => {
    const order = ['off', 'queue', 'one'];
    const current = get().repeatMode;
    set({ repeatMode: order[(order.indexOf(current) + 1) % order.length] });
  },

  toggle: () => {
    const state = get();
    if (!state.currentTrack) return;
    if (!isYouTubeTrack(state.currentTrack)) {
      set({ status: state.status === 'playing' ? 'paused' : 'playing' });
      return;
    }

    if (state.status === 'playing' || state.status === 'buffering') {
      playerManager.pause();
      return;
    }

    if (!state.nowPlayingOpen && state.presentationMode === 'standard') {
      set({ nowPlayingOpen: true, complianceNotice: '' });
    }
    if (state.status === 'error' || !state.playbackInstanceId) {
      get().selectTrack(state.queueIndex, { autoplay: true });
      return;
    }
    set({ status: 'loading', playerError: null, complianceNotice: '' });
    playerManager.play();
  },

  pause: () => {
    const state = get();
    if (isYouTubeTrack(state.currentTrack)) {
      playerManager.pause();
    }
    set({ status: 'paused' });
  },

  next: (options = {}) => {
    const state = get();
    if (!state.queue.length) return;
    const autoplay =
      options.autoplay ??
      (isYouTubeTrack(state.currentTrack) &&
        ['playing', 'buffering', 'loading', 'ended'].includes(state.status));
    const reason = options.reason ?? 'skip';

    if (state.queueIndex + 1 < state.queue.length) {
      get().selectTrack(state.queueIndex + 1, { autoplay, reason });
    } else if (state.repeatMode === 'queue') {
      get().selectTrack(0, { autoplay, reason });
    }
  },

  previous: () => {
    const state = get();
    if (!state.queue.length) return;
    if (isYouTubeTrack(state.currentTrack) && state.position > 5) {
      get().seek(0);
      return;
    }
    const autoplay =
      isYouTubeTrack(state.currentTrack) &&
      ['playing', 'buffering', 'loading'].includes(state.status);
    if (state.queueIndex > 0) {
      get().selectTrack(state.queueIndex - 1, { autoplay, reason: 'skip' });
    } else if (state.repeatMode === 'queue') {
      get().selectTrack(state.queue.length - 1, { autoplay, reason: 'skip' });
    }
  },

  seek: (position) => {
    if (!Number.isFinite(position)) return;
    const state = get();
    const clamped = Math.max(0, Math.min(state.duration || 0, position));
    if (isYouTubeTrack(state.currentTrack)) {
      playerManager.seekTo(clamped, true);
    }
    set({ position: clamped });
  },

  setVolume: (volume) => {
    if (!Number.isFinite(volume)) return;
    const bounded = Math.max(0, Math.min(100, volume));
    playerManager.setVolume(bounded);
    if (bounded > 0 && get().muted) {
      playerManager.setMuted(false);
      set({ volume: bounded, muted: false });
      return;
    }
    set({ volume: bounded });
  },

  toggleMute: () => {
    const nextMuted = !get().muted;
    playerManager.setMuted(nextMuted);
    set({ muted: nextMuted });
  },

  onPlayerReady: () => {
    const state = get();
    playerManager.setVolume(state.volume);
    playerManager.setMuted(state.muted);
    set({ playerReady: true });
  },

  onPositionTick: (position, duration) => {
    set((state) => ({
      position: Number.isFinite(position) ? position : state.position,
      duration:
        Number.isFinite(duration) && duration > 0 ? duration : state.duration,
    }));
  },

  onPlayerStateChange: (nextStatus, meta = {}) => {
    const state = get();
    if (!isYouTubeTrack(state.currentTrack)) return;

    const duration =
      Number.isFinite(meta.duration) && meta.duration > 0
        ? meta.duration
        : state.duration;
    const position = Number.isFinite(meta.position)
      ? meta.position
      : state.position;

    if (nextStatus === 'playing') {
      if (state.presentationMode === 'standard' && !state.nowPlayingOpen) {
        set({ nowPlayingOpen: true, complianceNotice: '' });
      }
      const isFirstPlay = !state.hasStartedCurrentInstance;
      set({
        status: 'playing',
        position,
        duration,
        playerError: null,
        consecutiveFailures: 0,
        hasStartedCurrentInstance: true,
      });
      void emitListeningEvent(
        isFirstPlay ? 'play' : 'resume',
        state.currentTrack,
        position,
        state.playbackInstanceId,
      );
      return;
    }

    if (nextStatus === 'paused') {
      const shouldEmit =
        state.status === 'playing' && state.hasStartedCurrentInstance;
      set({ status: 'paused', position, duration });
      if (shouldEmit) {
        void emitListeningEvent(
          'pause',
          state.currentTrack,
          position,
          state.playbackInstanceId,
        );
      }
      return;
    }

    if (nextStatus === 'buffering') {
      set({ status: 'buffering', position, duration });
      return;
    }

    if (nextStatus === 'ended') {
      if (state.completedInstanceId === state.playbackInstanceId) return;
      set({
        status: 'ended',
        position: duration,
        duration,
        completedInstanceId: state.playbackInstanceId,
      });
      get().handleTrackEnded();
      return;
    }

    if (nextStatus === 'ready') {
      set({
        status: state.status === 'playing' ? 'playing' : 'ready',
        duration,
      });
    }
  },

  handleTrackEnded: () => {
    const state = get();
    if (!state.currentTrack) return;
    if (isYouTubeTrack(state.currentTrack) && state.hasStartedCurrentInstance) {
      void emitListeningEvent(
        'complete',
        state.currentTrack,
        state.duration,
        state.playbackInstanceId,
      );
    }

    if (state.repeatMode === 'one') {
      playerManager.resetListeningDuration();
      const instanceId = isYouTubeTrack(state.currentTrack)
        ? nextPlaybackInstanceId()
        : null;
      set({
        position: 0,
        status: isYouTubeTrack(state.currentTrack) ? 'loading' : 'playing',
        playbackInstanceId: instanceId,
        hasStartedCurrentInstance: false,
        completedInstanceId: null,
      });
      if (isYouTubeTrack(state.currentTrack)) {
        playerManager.loadVideo(state.currentTrack.externalId, {
          autoplay: true,
          startSeconds: 0,
        });
      }
      return;
    }

    if (
      state.queueIndex + 1 < state.queue.length ||
      state.repeatMode === 'queue'
    ) {
      get().next({ autoplay: true, reason: 'complete' });
    }
  },

  onPlayerError: (errorInfo) => {
    const state = get();
    const failures = state.consecutiveFailures + 1;
    set({
      status: 'error',
      playerError: errorInfo,
      consecutiveFailures: failures,
    });
    const maxFailures = Math.min(state.queue.length, 5);
    const hasMore =
      state.queueIndex + 1 < state.queue.length || state.repeatMode === 'queue';
    if (
      hasMore &&
      failures < maxFailures &&
      state.queue.length > 1 &&
      !errorInfo?.retryable
    ) {
      get().next({ autoplay: true, reason: 'error_skip' });
    }
  },
}));
