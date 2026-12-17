import { create } from 'zustand';
import { tracks } from '../data/mockMusic.js';
import { playbackManager } from '../features/player/playbackManager.js';
import { musicService } from '../services/music.service.js';
import { useAuthStore } from './auth.store.js';
import {
  canSwitchToVideo,
  hasAuthorizedAudio,
  hasVerifiedVideo,
  isRealPlayableTrack,
  isTrackPlayable,
  normalizeClientTrack,
} from '../utils/track.js';

let queueItemSeq = 1;
let instanceSeq = 1;
let occurrenceSeq = 1;
let eventSeq = 1;
const resolvedTrackIds = new Map();
let activeSessionGetter = () => null;
let sessionEventReporter = null;
let sessionQueueRefiller = null;

export function registerSessionContextGetter(fn) {
  activeSessionGetter = fn;
}

export function registerSessionEventReporter(fn) {
  sessionEventReporter = fn;
}

export function registerSessionQueueRefiller(fn) {
  sessionQueueRefiller = fn;
}

function withQueueId(rawTrack, originOverride) {
  const track = normalizeClientTrack(rawTrack);
  if (!track) return null;
  const origin = originOverride || track.queueOrigin || 'manual';
  return {
    ...track,
    queueOrigin: origin,
    queueItemId: rawTrack.queueItemId || `qi-${track.id}-${queueItemSeq++}`,
  };
}

function nextPlaybackInstanceId() {
  return `pb-${Date.now()}-${instanceSeq++}`;
}

function nextPlaybackOccurrenceId(track) {
  const slug =
    track?.researchRecordingId || track?.externalId || track?.id || 'trk';
  return `occ-${slug}-${Date.now()}-${occurrenceSeq++}`;
}

function partitionUpcoming(queue = [], queueIndex = -1) {
  const upcoming = queueIndex >= 0 ? queue.slice(queueIndex + 1) : [];
  const manualQueue = upcoming.filter(
    (t) => t.queueOrigin !== 'recommendation',
  );
  const recommendationQueue = upcoming.filter(
    (t) => t.queueOrigin === 'recommendation',
  );
  return { manualQueue, recommendationQueue };
}

function composeQueue(
  prefix = [],
  current = null,
  manualQueue = [],
  recommendationQueue = [],
) {
  const next = [
    ...prefix,
    ...(current ? [current] : []),
    ...manualQueue,
    ...recommendationQueue,
  ];
  const nextIndex = current ? prefix.length : -1;
  return { nextQueue: next, nextIndex };
}

function shuffleArray(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function defaultPlaybackModeFor(track) {
  if (hasAuthorizedAudio(track)) return 'audio';
  if (hasVerifiedVideo(track)) return 'video';
  return 'audio';
}

function engineFor(track, mode) {
  if (!track || !isRealPlayableTrack(track)) return 'demo';
  if (mode === 'video' && hasVerifiedVideo(track)) return 'video';
  if (hasAuthorizedAudio(track)) return 'audio';
  if (hasVerifiedVideo(track)) return 'video';
  return 'demo';
}

async function resolveDbTrackId(track) {
  if (!track || !isRealPlayableTrack(track)) return null;
  if (track.dbId) return track.dbId;
  const cacheKey = `${track.sourceProvider}:${track.externalId}`;
  const cached = resolvedTrackIds.get(cacheKey);
  if (cached) return cached;
  if (
    !['youtube', 'local-audio', 'research-audio'].includes(track.sourceProvider)
  ) {
    return null;
  }
  const record = await musicService.resolveTrack(
    track.externalId || track.researchRecordingId,
    track.sourceProvider,
  );
  if (record?._id) {
    resolvedTrackIds.set(cacheKey, record._id);
    return record._id;
  }
  return null;
}

async function emitListeningEvent(
  eventType,
  track,
  position,
  playbackInstanceId,
  playbackEngine,
  extra = {},
) {
  const user = useAuthStore.getState().user;
  const occurrenceId = extra.playbackOccurrenceId || playbackInstanceId;
  const rawObserved =
    typeof extra.observedListeningSeconds === 'number' &&
    Number.isFinite(extra.observedListeningSeconds)
      ? extra.observedListeningSeconds
      : playbackManager.getObservedListeningSeconds();
  const listenedDurationSeconds = Number(Math.max(0, rawObserved).toFixed(3));
  const effectiveDuration = Math.max(
    0,
    Math.round(
      extra.duration || track?.durationSeconds || track?.duration || 0,
    ),
  );
  const completionRatio =
    effectiveDuration > 0
      ? Number(
          Math.min(2, listenedDurationSeconds / effectiveDuration).toFixed(4),
        )
      : undefined;

  if (sessionEventReporter && activeSessionGetter?.()) {
    void sessionEventReporter({
      eventType,
      track,
      recordingId: track?.researchRecordingId || track?.externalId || null,
      playbackOccurrenceId: occurrenceId,
      playbackInstanceId,
      playbackPositionSeconds: Math.max(0, Math.round(position || 0)),
      listenedDurationSeconds,
      durationSeconds: effectiveDuration || undefined,
      completionRatio,
      isExplicitReplay: Boolean(extra.isExplicitReplay),
    });
  }

  if (
    !user ||
    !track ||
    !isRealPlayableTrack(track) ||
    !playbackInstanceId ||
    !['audio', 'video'].includes(playbackEngine) ||
    !['play', 'pause', 'resume', 'skip', 'complete'].includes(eventType)
  ) {
    return;
  }
  try {
    const dbTrackId = await resolveDbTrackId(track);
    if (!dbTrackId) return;
    const sessionId = activeSessionGetter?.() || undefined;
    await musicService.recordListeningEvent({
      trackId: dbTrackId,
      ...(sessionId ? { sessionId } : {}),
      playbackInstanceId,
      playbackEngine,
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

function syncMediaSessionForTrack(track, get) {
  if (!track || !isRealPlayableTrack(track)) {
    playbackManager.updateMediaSession(null);
    return;
  }
  playbackManager.updateMediaSession(track, {
    onPlay: () => {
      const state = get();
      if (state.status !== 'playing' && state.status !== 'buffering') {
        state.toggle();
      }
    },
    onPause: () => get().pause(),
    onPrevious: () => get().previous(),
    onNext: () => get().next(),
    onSeekTo: (details) => {
      if (Number.isFinite(details?.seekTime)) {
        get().seek(details.seekTime);
      }
    },
    onSeekBackward: (details) => {
      const offset = Number.isFinite(details?.seekOffset)
        ? details.seekOffset
        : 10;
      get().seek(Math.max(0, get().position - offset));
    },
    onSeekForward: (details) => {
      const offset = Number.isFinite(details?.seekOffset)
        ? details.seekOffset
        : 10;
      get().seek(get().position + offset);
    },
    onStop: () => get().pause(),
  });
}

const initialQueue = tracks.map((t) => withQueueId(t, 'fixture'));
const initial = {
  currentTrack: initialQueue[0],
  status: 'paused',
  position: 0,
  duration: initialQueue[0].duration,
  volume: 70,
  muted: false,
  queue: initialQueue,
  originalQueue: initialQueue,
  manualQueue: initialQueue.slice(1),
  recommendationQueue: [],
  queueHistory: [],
  queueIndex: 0,
  queueSource: { type: 'fixture', label: 'Illustrative session' },
  shuffle: false,
  repeatMode: 'off',
  playbackMode: 'audio',
  activeEngine: 'demo',
  playerReady: false,
  playerError: null,
  presentationMode: 'standard',
  nowPlayingOpen: false,
  queueOpen: false,
  playbackInstanceId: null,
  playbackOccurrenceId: null,
  hasStartedCurrentInstance: false,
  completedInstanceId: null,
  consecutiveFailures: 0,
  complianceNotice: '',
  modeSwitchNotice: '',
};

export const usePlayerStore = create((set, get) => ({
  ...initial,

  reset: () => {
    playbackManager.clearActiveEngine();
    playbackManager.resetListeningDuration();
    playbackManager.updateMediaSession(null);
    playbackManager.setMediaSessionPlaybackState('none');
    const freshQueue = tracks.map((t) => withQueueId(t, 'fixture'));
    set({
      ...initial,
      queue: freshQueue,
      originalQueue: freshQueue,
      manualQueue: freshQueue.slice(1),
      recommendationQueue: [],
      currentTrack: freshQueue[0],
      duration: freshQueue[0].duration,
    });
  },

  clearError: () =>
    set({ playerError: null, complianceNotice: '', modeSwitchNotice: '' }),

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
    if (open) {
      set({ nowPlayingOpen: true, complianceNotice: '' });
      return;
    }

    // Independent audio playback continues seamlessly when Now Playing closes.
    if (state.activeEngine === 'audio' || state.activeEngine === 'demo') {
      set({
        nowPlayingOpen: false,
        presentationMode: 'standard',
        complianceNotice: '',
      });
      return;
    }

    // In video mode: return to authorized audio if available, else pause video per YouTube policy.
    if (state.activeEngine === 'video') {
      if (hasAuthorizedAudio(state.currentTrack)) {
        get().switchToAudio({ closePanel: true });
        return;
      }
      if (
        state.presentationMode === 'standard' &&
        (state.status === 'playing' ||
          state.status === 'buffering' ||
          state.status === 'loading')
      ) {
        playbackManager.pause();
        set({
          nowPlayingOpen: false,
          status: 'paused',
          complianceNotice:
            'Video paused while hidden. Audio-only mode is unavailable for YouTube-only tracks.',
        });
        return;
      }
    }

    set({
      nowPlayingOpen: false,
      presentationMode: 'standard',
      complianceNotice: '',
    });
  },

  setQueueOpen: (open) => set({ queueOpen: Boolean(open) }),

  switchToVideo: () => {
    const state = get();
    const track = state.currentTrack;
    if (!track || !hasVerifiedVideo(track)) {
      set({
        modeSwitchNotice: 'No music video is available for this track.',
      });
      return false;
    }
    if (state.activeEngine === 'audio' && !canSwitchToVideo(track)) {
      set({
        modeSwitchNotice:
          'Video switching is only enabled when a verified matching video recording exists.',
      });
      return false;
    }

    const wasPlaying =
      state.status === 'playing' || state.status === 'buffering';
    const result = playbackManager.switchMode(track, 'video', {
      resume: wasPlaying,
    });
    if (!result) return false;

    set({
      playbackMode: 'video',
      activeEngine: 'video',
      nowPlayingOpen: true,
      status: wasPlaying ? 'loading' : 'paused',
      position: result.position,
      playerError: null,
      complianceNotice: '',
      modeSwitchNotice:
        'Switched to official YouTube video at closest matching timestamp.',
    });
    return true;
  },

  switchToAudio: (options = {}) => {
    const { closePanel = false } = options;
    const state = get();
    const track = state.currentTrack;
    if (!track || !hasAuthorizedAudio(track)) {
      set({
        modeSwitchNotice:
          'Audio-only mode is unavailable for this YouTube-only track.',
      });
      return false;
    }

    const wasPlaying =
      state.status === 'playing' || state.status === 'buffering';
    const result = playbackManager.switchMode(track, 'audio', {
      resume: wasPlaying,
    });
    if (!result) return false;

    set({
      playbackMode: 'audio',
      activeEngine: 'audio',
      presentationMode: 'standard',
      nowPlayingOpen: closePanel ? false : state.nowPlayingOpen,
      status: wasPlaying ? 'loading' : 'paused',
      position: result.position,
      playerError: null,
      complianceNotice: '',
      modeSwitchNotice: closePanel
        ? ''
        : 'Switched back to authorized audio playback.',
    });
    syncMediaSessionForTrack(track, get);
    return true;
  },

  selectTrack: (index, options = {}) => {
    const state = get();
    const track = state.queue[index];
    if (!track) return;
    const { autoplay = false, reason = 'select', preferredMode } = options;

    if (
      reason === 'skip' &&
      state.currentTrack &&
      isRealPlayableTrack(state.currentTrack) &&
      state.hasStartedCurrentInstance
    ) {
      void emitListeningEvent(
        'skip',
        state.currentTrack,
        state.position,
        state.playbackInstanceId,
        state.activeEngine,
        {
          playbackOccurrenceId: state.playbackOccurrenceId,
          duration: state.duration,
        },
      );
    }

    const prevHistory = state.currentTrack
      ? [state.currentTrack, ...state.queueHistory].slice(0, 25)
      : state.queueHistory;
    const { manualQueue, recommendationQueue } = partitionUpcoming(
      state.queue,
      index,
    );

    const real = isRealPlayableTrack(track);
    if (!real) {
      playbackManager.clearActiveEngine();
      playbackManager.resetListeningDuration();
      set({
        currentTrack: track,
        queueIndex: index,
        manualQueue,
        recommendationQueue,
        queueHistory:
          state.currentTrack && index !== state.queueIndex
            ? prevHistory
            : state.queueHistory,
        position: 0,
        duration: track.duration || 0,
        status: 'paused',
        playbackMode: 'audio',
        activeEngine: 'demo',
        playerError: null,
        complianceNotice: '',
        modeSwitchNotice: '',
        playbackInstanceId: null,
        playbackOccurrenceId: null,
        hasStartedCurrentInstance: false,
        completedInstanceId: null,
      });
      return;
    }

    if (!isTrackPlayable(track)) {
      playbackManager.clearActiveEngine();
      const nextFailures = state.consecutiveFailures + 1;
      set({
        currentTrack: track,
        queueIndex: index,
        manualQueue,
        recommendationQueue,
        queueHistory: prevHistory,
        position: 0,
        duration: track.duration || 0,
        status: 'error',
        playbackMode: 'video',
        activeEngine: 'video',
        playerError: {
          code: 'YOUTUBE_EMBED_RESTRICTED',
          message: 'This track is unavailable or cannot be embedded.',
          retryable: false,
        },
        nowPlayingOpen: true,
        consecutiveFailures: nextFailures,
        playbackInstanceId: null,
        playbackOccurrenceId: null,
        hasStartedCurrentInstance: false,
      });
      return;
    }

    const mode =
      preferredMode === 'video' && hasVerifiedVideo(track)
        ? 'video'
        : defaultPlaybackModeFor(track);
    const nextEngine = engineFor(track, mode);
    const instanceId = nextPlaybackInstanceId();
    const occurrenceId = nextPlaybackOccurrenceId(track);

    set({
      currentTrack: track,
      queueIndex: index,
      manualQueue,
      recommendationQueue,
      queueHistory:
        state.currentTrack && index !== state.queueIndex
          ? prevHistory
          : state.queueHistory,
      position: 0,
      duration: track.duration || 0,
      status: autoplay ? 'loading' : 'paused',
      playbackMode: mode,
      activeEngine: nextEngine,
      playerError: null,
      complianceNotice: '',
      modeSwitchNotice: '',
      // Audio-first: do NOT auto-open or force a video panel during audio playback.
      nowPlayingOpen: nextEngine === 'video' ? true : state.nowPlayingOpen,
      presentationMode:
        nextEngine === 'audio' && state.presentationMode !== 'standard'
          ? 'standard'
          : state.presentationMode,
      playbackInstanceId: instanceId,
      playbackOccurrenceId: occurrenceId,
      hasStartedCurrentInstance: false,
      completedInstanceId: null,
    });

    playbackManager.setVolume(state.volume);
    playbackManager.setMuted(state.muted);
    playbackManager.loadTrack(track, { mode, autoplay });
    syncMediaSessionForTrack(track, get);
    if (recommendationQueue.length <= 3 && sessionQueueRefiller) {
      sessionQueueRefiller();
    }
  },

  loadQueue: (rawQueue, index = 0, options = {}) => {
    const {
      autoplay = false,
      source,
      preferredMode,
      recommendationTracks,
    } = options;
    const normalized = (rawQueue || [])
      .map((t) => withQueueId(t))
      .filter(Boolean);
    const recItems = Array.isArray(recommendationTracks)
      ? recommendationTracks
          .map((t) =>
            withQueueId(
              { ...t, queueOrigin: 'recommendation' },
              'recommendation',
            ),
          )
          .filter(Boolean)
      : [];

    if (!normalized.length) {
      playbackManager.clearActiveEngine();
      playbackManager.resetListeningDuration();
      playbackManager.updateMediaSession(null);
      playbackManager.setMediaSessionPlaybackState('none');
      return set({
        queue: [],
        originalQueue: [],
        manualQueue: [],
        recommendationQueue: [],
        queueIndex: -1,
        currentTrack: null,
        duration: 0,
        position: 0,
        status: 'paused',
        playbackMode: 'audio',
        activeEngine: null,
        playerError: null,
        playbackInstanceId: null,
        playbackOccurrenceId: null,
        hasStartedCurrentInstance: false,
      });
    }
    if (!normalized[index]) return;
    const active = normalized[index];
    const prefix = normalized.slice(0, index);
    const baseUpcoming = normalized.slice(index + 1);
    const manualQueue = baseUpcoming.filter(
      (t) => t.queueOrigin !== 'recommendation',
    );
    const recommendationQueue = [
      ...baseUpcoming.filter((t) => t.queueOrigin === 'recommendation'),
      ...recItems,
    ];
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      active,
      manualQueue,
      recommendationQueue,
    );
    const real = isRealPlayableTrack(active);

    if (!real) {
      playbackManager.clearActiveEngine();
      playbackManager.resetListeningDuration();
      set({
        queue: nextQueue,
        originalQueue: nextQueue,
        manualQueue,
        recommendationQueue,
        queueIndex: nextIndex,
        currentTrack: active,
        position: 0,
        duration: active.duration || 0,
        status: 'paused',
        playbackMode: 'audio',
        activeEngine: 'demo',
        playerError: null,
        complianceNotice: '',
        modeSwitchNotice: '',
        shuffle: false,
        queueSource: source || {
          type: 'fixture',
          label: 'Illustrative session',
        },
        playbackInstanceId: null,
        playbackOccurrenceId: null,
        hasStartedCurrentInstance: false,
        completedInstanceId: null,
        consecutiveFailures: 0,
      });
      return;
    }

    const mode =
      preferredMode === 'video' && hasVerifiedVideo(active)
        ? 'video'
        : defaultPlaybackModeFor(active);
    const nextEngine = engineFor(active, mode);
    const instanceId = nextPlaybackInstanceId();
    const occurrenceId = nextPlaybackOccurrenceId(active);

    set({
      queue: nextQueue,
      originalQueue: nextQueue,
      manualQueue,
      recommendationQueue,
      queueIndex: nextIndex,
      currentTrack: active,
      position: 0,
      duration: active.duration || 0,
      status: autoplay ? 'loading' : 'paused',
      playbackMode: mode,
      activeEngine: nextEngine,
      playerError: null,
      complianceNotice: '',
      modeSwitchNotice: '',
      shuffle: false,
      queueSource:
        source ||
        (nextEngine === 'audio'
          ? { type: 'audio', label: 'Audio Queue' }
          : { type: 'youtube', label: 'YouTube Queue' }),
      nowPlayingOpen: nextEngine === 'video' ? true : get().nowPlayingOpen,
      presentationMode:
        nextEngine === 'audio' && get().presentationMode !== 'standard'
          ? 'standard'
          : get().presentationMode,
      playbackInstanceId: instanceId,
      playbackOccurrenceId: occurrenceId,
      hasStartedCurrentInstance: false,
      completedInstanceId: null,
      consecutiveFailures: 0,
    });

    playbackManager.setVolume(get().volume);
    playbackManager.setMuted(get().muted);
    playbackManager.loadTrack(active, { mode, autoplay });
    syncMediaSessionForTrack(active, get);
  },

  setRecommendationQueue: (rawTracks = [], meta = {}) => {
    const state = get();
    const currentId =
      state.currentTrack?.researchRecordingId || state.currentTrack?.id;
    const seen = new Set(
      [
        currentId,
        ...state.manualQueue.map((t) => t.researchRecordingId || t.id),
      ].filter(Boolean),
    );
    const nextRecs = [];
    for (const raw of rawTracks) {
      const normalized = withQueueId(
        { ...raw, queueOrigin: 'recommendation' },
        'recommendation',
      );
      if (!normalized) continue;
      const key = normalized.researchRecordingId || normalized.id;
      if (seen.has(key)) continue;
      seen.add(key);
      nextRecs.push(normalized);
    }

    if (!state.queue.length || state.queueIndex < 0 || !state.currentTrack) {
      if (!nextRecs.length) return;
      get().loadQueue(nextRecs, 0, {
        autoplay: false,
        source: meta.source || {
          type: 'recommendation',
          label: meta.label || 'Algorithm Queue',
        },
      });
      return;
    }

    const prefix = state.queue.slice(0, state.queueIndex);
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      state.currentTrack,
      state.manualQueue,
      nextRecs,
    );
    set({
      queue: nextQueue,
      originalQueue: nextQueue,
      queueIndex: nextIndex,
      recommendationQueue: nextRecs,
      queueSource: meta.source || {
        type: 'recommendation',
        label: meta.label || state.queueSource?.label || 'Algorithm Queue',
      },
    });
  },

  appendRecommendationQueue: (rawTracks = []) => {
    const state = get();
    const currentId =
      state.currentTrack?.researchRecordingId || state.currentTrack?.id;
    const seen = new Set(
      [
        currentId,
        ...state.manualQueue.map((t) => t.researchRecordingId || t.id),
        ...state.recommendationQueue.map((t) => t.researchRecordingId || t.id),
      ].filter(Boolean),
    );
    const additions = [];
    for (const raw of rawTracks) {
      const normalized = withQueueId(
        { ...raw, queueOrigin: 'recommendation' },
        'recommendation',
      );
      if (!normalized) continue;
      const key = normalized.researchRecordingId || normalized.id;
      if (seen.has(key)) continue;
      seen.add(key);
      additions.push(normalized);
    }
    if (!additions.length) return;
    const nextRecs = [...state.recommendationQueue, ...additions];
    const prefix =
      state.queueIndex >= 0 ? state.queue.slice(0, state.queueIndex) : [];
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      state.currentTrack,
      state.manualQueue,
      nextRecs,
    );
    set({
      queue: nextQueue,
      originalQueue: nextQueue,
      queueIndex: nextIndex,
      recommendationQueue: nextRecs,
    });
  },

  clearRecommendationQueue: () => {
    const state = get();
    if (!state.queue.length || state.queueIndex < 0) {
      set({ recommendationQueue: [] });
      return;
    }
    const prefix = state.queue.slice(0, state.queueIndex);
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      state.currentTrack,
      state.manualQueue,
      [],
    );
    set({
      queue: nextQueue,
      originalQueue: nextQueue,
      queueIndex: nextIndex,
      recommendationQueue: [],
    });
  },

  playNow: (rawTrack, options = {}) => {
    const track = withQueueId(rawTrack);
    if (!track) return;
    const { queue: customQueue, index, source, preferredMode } = options;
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
      get().loadQueue(customQueue, targetIndex, {
        autoplay: true,
        source,
        preferredMode,
      });
      return;
    }
    get().loadQueue([track], 0, {
      autoplay: true,
      preferredMode,
      source: source || {
        type: hasAuthorizedAudio(track)
          ? 'audio'
          : hasVerifiedVideo(track)
            ? 'youtube'
            : 'fixture',
        label: hasAuthorizedAudio(track)
          ? 'Authorized Audio'
          : hasVerifiedVideo(track)
            ? 'YouTube Queue'
            : 'Illustrative session',
      },
    });
  },

  playNext: (rawTrack) => {
    const item = withQueueId(rawTrack, 'manual');
    if (!item) return;
    const state = get();
    if (!state.queue.length || state.queueIndex < 0) {
      get().loadQueue([item], 0, {
        autoplay: false,
        source: { type: 'queue', label: 'User Queue' },
      });
      return;
    }
    const prefix = state.queue.slice(0, state.queueIndex);
    const nextManual = [item, ...state.manualQueue];
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      state.currentTrack,
      nextManual,
      state.recommendationQueue,
    );
    set({
      queue: nextQueue,
      originalQueue: [...state.originalQueue, item],
      manualQueue: nextManual,
      queueIndex: nextIndex,
    });
  },

  addToQueue: (rawTrack) => {
    const item = withQueueId(rawTrack, 'manual');
    if (!item) return;
    const state = get();
    if (!state.queue.length || state.queueIndex < 0) {
      get().loadQueue([item], 0, {
        autoplay: false,
        source: { type: 'queue', label: 'User Queue' },
      });
      return;
    }
    const prefix = state.queue.slice(0, state.queueIndex);
    const nextManual = [...state.manualQueue, item];
    const { nextQueue, nextIndex } = composeQueue(
      prefix,
      state.currentTrack,
      nextManual,
      state.recommendationQueue,
    );
    set({
      queue: nextQueue,
      originalQueue: [...state.originalQueue, item],
      manualQueue: nextManual,
      queueIndex: nextIndex,
    });
  },

  removeFromQueue: (queueItemId) => {
    const state = get();
    const removeIdx = state.queue.findIndex(
      (item) => item.queueItemId === queueItemId,
    );
    if (removeIdx === -1) return;

    const removedItem = state.queue[removeIdx];
    const nextQueue = state.queue.filter((_, i) => i !== removeIdx);
    const nextOriginal = state.originalQueue.filter(
      (item) => item.queueItemId !== queueItemId,
    );

    if (!nextQueue.length) {
      playbackManager.clearActiveEngine();
      playbackManager.resetListeningDuration();
      set({
        queue: [],
        originalQueue: [],
        manualQueue: [],
        recommendationQueue: [],
        queueIndex: -1,
        currentTrack: null,
        status: 'paused',
        activeEngine: null,
        position: 0,
        duration: 0,
      });
      return;
    }

    if (removeIdx < state.queueIndex) {
      const nextIdx = state.queueIndex - 1;
      const split = partitionUpcoming(nextQueue, nextIdx);
      set({
        queue: nextQueue,
        originalQueue: nextOriginal,
        queueIndex: nextIdx,
        ...split,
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

    const split = partitionUpcoming(nextQueue, state.queueIndex);
    set({ queue: nextQueue, originalQueue: nextOriginal, ...split });
    if (
      removedItem?.queueOrigin === 'recommendation' &&
      split.recommendationQueue.length <= 3 &&
      sessionQueueRefiller
    ) {
      sessionQueueRefiller();
    }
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
    const split = partitionUpcoming(nextQueue, nextIndex);
    set({ queue: nextQueue, queueIndex: nextIndex, ...split });
  },

  clearUpcoming: () => {
    const state = get();
    if (state.queueIndex < 0) return;
    const kept = state.queue.slice(0, state.queueIndex + 1);
    set({
      queue: kept,
      originalQueue: kept,
      manualQueue: [],
      recommendationQueue: [],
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
    if (!isRealPlayableTrack(state.currentTrack)) {
      set({ status: state.status === 'playing' ? 'paused' : 'playing' });
      return;
    }

    if (state.status === 'playing' || state.status === 'buffering') {
      playbackManager.pause();
      return;
    }

    if (
      state.activeEngine === 'video' &&
      !state.nowPlayingOpen &&
      state.presentationMode === 'standard'
    ) {
      set({ nowPlayingOpen: true, complianceNotice: '' });
    }
    if (state.status === 'error' || !state.playbackInstanceId) {
      get().selectTrack(state.queueIndex, {
        autoplay: true,
        preferredMode: state.playbackMode,
      });
      return;
    }
    if (state.status === 'loading') {
      playbackManager.play();
      return;
    }
    set({ status: 'loading', playerError: null, complianceNotice: '' });
    playbackManager.play();
  },

  pause: () => {
    const state = get();
    if (isRealPlayableTrack(state.currentTrack)) {
      playbackManager.pause();
      playbackManager.setMediaSessionPlaybackState('paused');
    }
    set({ status: 'paused' });
  },

  next: (options = {}) => {
    const state = get();
    if (!state.queue.length) return;
    const autoplay =
      options.autoplay ??
      (isRealPlayableTrack(state.currentTrack) &&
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
    if (isRealPlayableTrack(state.currentTrack) && state.position > 5) {
      get().seek(0);
      return;
    }
    const autoplay =
      isRealPlayableTrack(state.currentTrack) &&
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
    if (isRealPlayableTrack(state.currentTrack)) {
      playbackManager.seekTo(clamped);
      playbackManager.updateMediaSessionPosition({
        duration: state.duration,
        position: clamped,
      });
    }
    set({ position: clamped });
  },

  setVolume: (volume) => {
    if (!Number.isFinite(volume)) return;
    const bounded = Math.max(0, Math.min(100, volume));
    playbackManager.setVolume(bounded);
    if (bounded > 0 && get().muted) {
      playbackManager.setMuted(false);
      set({ volume: bounded, muted: false });
      return;
    }
    set({ volume: bounded });
  },

  toggleMute: () => {
    const nextMuted = !get().muted;
    playbackManager.setMuted(nextMuted);
    set({ muted: nextMuted });
  },

  onPlayerReady: (engine) => {
    const state = get();
    playbackManager.setVolume(state.volume);
    playbackManager.setMuted(state.muted);
    if (!engine || engine === state.activeEngine) {
      set({ playerReady: true });
    }
  },

  onPositionTick: (position, duration) => {
    set((state) => ({
      position: Number.isFinite(position) ? position : state.position,
      duration:
        Number.isFinite(duration) && duration > 0 ? duration : state.duration,
    }));
  },

  onPlayerStateChange: (nextStatus, meta = {}, sourceEngine) => {
    const state = get();
    if (!isRealPlayableTrack(state.currentTrack)) return;
    if (sourceEngine && sourceEngine !== state.activeEngine) return;

    const duration =
      Number.isFinite(meta.duration) && meta.duration > 0
        ? meta.duration
        : state.duration;
    const position = Number.isFinite(meta.position)
      ? meta.position
      : state.position;

    if (nextStatus === 'playing') {
      if (
        state.activeEngine === 'video' &&
        state.presentationMode === 'standard' &&
        !state.nowPlayingOpen
      ) {
        set({ nowPlayingOpen: true, complianceNotice: '' });
      }
      const isFirstPlay = !state.hasStartedCurrentInstance;
      const shouldEmit = state.status !== 'playing';
      set({
        status: 'playing',
        position,
        duration,
        playerError: null,
        consecutiveFailures: 0,
        hasStartedCurrentInstance: true,
      });
      playbackManager.setMediaSessionPlaybackState('playing');
      playbackManager.updateMediaSessionPosition({ duration, position });
      if (shouldEmit) {
        void emitListeningEvent(
          isFirstPlay ? 'play' : 'resume',
          state.currentTrack,
          position,
          state.playbackInstanceId,
          state.activeEngine,
          {
            playbackOccurrenceId: state.playbackOccurrenceId,
            duration,
          },
        );
      }
      return;
    }

    if (nextStatus === 'paused') {
      const shouldEmit =
        state.status === 'playing' && state.hasStartedCurrentInstance;
      set({ status: 'paused', position, duration });
      playbackManager.setMediaSessionPlaybackState('paused');
      playbackManager.updateMediaSessionPosition({ duration, position });
      if (shouldEmit) {
        void emitListeningEvent(
          'pause',
          state.currentTrack,
          position,
          state.playbackInstanceId,
          state.activeEngine,
          {
            playbackOccurrenceId: state.playbackOccurrenceId,
            duration,
          },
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
      playbackManager.setMediaSessionPlaybackState('paused');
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
    const observedListeningSeconds = Number(
      Math.max(0, playbackManager.getObservedListeningSeconds()).toFixed(3),
    );
    if (
      isRealPlayableTrack(state.currentTrack) &&
      state.hasStartedCurrentInstance
    ) {
      void emitListeningEvent(
        'complete',
        state.currentTrack,
        state.duration,
        state.playbackInstanceId,
        state.activeEngine,
        {
          playbackOccurrenceId: state.playbackOccurrenceId,
          duration: state.duration,
          observedListeningSeconds,
        },
      );
    }

    if (state.repeatMode === 'one') {
      playbackManager.resetListeningDuration();
      const instanceId = isRealPlayableTrack(state.currentTrack)
        ? nextPlaybackInstanceId()
        : null;
      const occurrenceId = isRealPlayableTrack(state.currentTrack)
        ? nextPlaybackOccurrenceId(state.currentTrack)
        : null;
      set({
        position: 0,
        status: isRealPlayableTrack(state.currentTrack) ? 'loading' : 'playing',
        playbackInstanceId: instanceId,
        playbackOccurrenceId: occurrenceId,
        hasStartedCurrentInstance: false,
        completedInstanceId: null,
      });
      if (isRealPlayableTrack(state.currentTrack)) {
        playbackManager.loadTrack(state.currentTrack, {
          mode: state.playbackMode,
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

  onPlayerError: (errorInfo, sourceEngine) => {
    const state = get();
    if (sourceEngine && sourceEngine !== state.activeEngine) return;
    const failures = state.consecutiveFailures + 1;
    if (state.currentTrack && isRealPlayableTrack(state.currentTrack)) {
      void emitListeningEvent(
        'fail',
        state.currentTrack,
        state.position,
        state.playbackInstanceId,
        state.activeEngine,
        {
          playbackOccurrenceId: state.playbackOccurrenceId,
          duration: state.duration,
        },
      );
    }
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

playbackManager.setCallbacks({
  onReady: (engine) => usePlayerStore.getState().onPlayerReady(engine),
  onStateChange: (nextStatus, meta, sourceEngine) =>
    usePlayerStore
      .getState()
      .onPlayerStateChange(nextStatus, meta, sourceEngine),
  onError: (err, sourceEngine) =>
    usePlayerStore.getState().onPlayerError(err, sourceEngine),
});
