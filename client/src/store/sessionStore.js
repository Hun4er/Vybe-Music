import { create } from 'zustand';
import { sessionService } from '../services/session.service.js';
import { recommendationApi } from '../services/recommendationApi.js';
import { apiMessage } from '../services/api.js';
import { useAuthStore } from './auth.store.js';
import { trackService } from '../services/track.service.js';
import { tracks, recentTracks } from '../data/mockMusic.js';
import {
  usePlayerStore,
  registerSessionContextGetter,
  registerSessionEventReporter,
  registerSessionQueueRefiller,
} from './playerStore.js';
import { musicService } from '../services/music.service.js';
import {
  isRealPlayableTrack,
  isSupportedRecommendationSeed,
  normalizeClientTrack,
} from '../utils/track.js';

let operation = 0;
let modeReqSeq = 0;
let modeAbortController = null;
let eventChain = Promise.resolve();
let refillInFlight = false;
let clientEventSeq = 1;

const fixtureTracks = [...tracks, ...recentTracks];

const initialSession = {
  id: 'demo-evening-drift',
  name: 'Evening Drift',
  seedTrackId: 'sunset-lover',
  seedTrack: null,
  mode: 'stay',
  status: 'active',
  progression: 'Warm flow',
  saved: false,
  persisted: false,
  selectedMood: '',
  busy: false,
  error: '',
  // Phase 8 live recommendation fields
  isSupportedSeed: false,
  unsupportedReason: null,
  recommendationStatus: 'idle',
  recommendationError: '',
  progressionDirection: null,
  progressionStrength: 'moderate',
  anchorState: null,
  currentProgressionTarget: null,
  progressionStatus: '',
  progressionStepCount: 0,
  stateRevision: 0,
  fallbackStatus: 'none',
  driftDiagnostics: null,
  engineVersions: null,
  lastRequestId: null,
  acceptedRecordingHistory: [],
  // Phase 8.5 multi-level intelligence routing fields
  intelligenceLevel: null,
  recommendationMethodLabel: '',
  supportedModes: [],
  supportedProgressionDirections: [],
  evidenceGroupsUsed: [],
  evidenceCoverage: 0,
  fallbackReason: null,
  candidateFunnel: null,
};

const fromRecord = (record) => {
  const seedObj =
    record.seedTrackId && typeof record.seedTrackId === 'object'
      ? normalizeClientTrack(record.seedTrackId)
      : null;
  return {
    id: record._id || record.id,
    name: record.name,
    seedTrackId:
      typeof record.seedTrackId === 'object'
        ? record.seedTrackId?._id
        : record.seedTrackId,
    ...(seedObj ? { seedTrack: seedObj } : {}),
    mode: record.recommendationMode || 'stay',
    status: record.status === 'completed' ? 'ended' : record.status,
    saved: Boolean(record.savedAt),
    selectedMood: record.selectedMood || '',
    persisted: true,
    isSupportedSeed: Boolean(record.isSupportedSeed),
    unsupportedReason: record.unsupportedReason || null,
    progressionDirection: record.progressionDirection || null,
    progressionStrength: record.progressionStrength || 'moderate',
    anchorState: record.anchorState || null,
    currentProgressionTarget: record.currentProgressionTarget || null,
    progressionStepCount: record.progressionStepCount ?? 0,
    stateRevision: record.stateRevision ?? 0,
    fallbackStatus: record.fallbackStatus || 'none',
    engineVersions: record.engineVersions || null,
    lastRequestId: record.lastRecommendationRequestId || null,
    acceptedRecordingHistory: record.acceptedRecordingHistory || [],
  };
};

const applyBundleToSession = (bundle, mode) => {
  if (!bundle) return {};
  return {
    recommendationStatus: 'ready',
    recommendationError: '',
    mode: bundle.selectedMode || mode,
    anchorState: bundle.anchorState || null,
    currentProgressionTarget: bundle.proposedProgressionTarget || null,
    progressionStatus: bundle.progressionStatus || '',
    progressionDirection:
      bundle.proposedProgressionTarget?.direction ||
      (mode === 'deeper' ? 'acoustic_immersion' : null),
    stateRevision: bundle.stateRevision ?? 0,
    fallbackStatus: bundle.fallbackStatus || 'none',
    driftDiagnostics: bundle.driftDiagnostics || null,
    engineVersions: bundle.versions || null,
    lastRequestId: bundle.requestId || null,
  };
};

function routedCandidateToClientTrack(cand, routedData) {
  const pb = cand?.playback || {};
  const isYt = pb.provider === 'youtube' && pb.externalId;
  const isResearch = pb.provider === 'research-audio' && pb.externalId;
  return normalizeClientTrack({
    id: pb.externalId || cand.canonicalRecordingId,
    sourceProvider: isYt
      ? 'youtube'
      : isResearch
        ? 'research-audio'
        : 'unknown',
    externalId: pb.externalId || cand.canonicalRecordingId,
    canonicalRecordingId: cand.canonicalRecordingId,
    researchRecordingId: isResearch ? pb.externalId : null,
    title: cand.title || pb.title || 'Unknown track',
    artists: Array.isArray(cand.artists) ? cand.artists : [],
    channelTitle: pb.channelTitle || null,
    artworkUrl: pb.artworkUrl || '/artwork/home-3.jpg',
    durationSeconds: pb.durationSeconds ?? cand.durationSeconds ?? 0,
    embeddable: isYt ? true : false,
    availabilityStatus: pb.playbackEligible ? 'available' : 'unavailable',
    ...(isResearch && pb.streamUrl
      ? {
          audioSource: {
            provider: 'research-audio',
            externalId: pb.externalId,
            streamUrl: pb.streamUrl,
            availabilityStatus: 'available',
          },
        }
      : {}),
    ...(isYt
      ? {
          videoSource: {
            provider: 'youtube',
            externalId: pb.externalId,
            availabilityStatus: 'available',
            embeddable: true,
          },
        }
      : {}),
    queueOrigin: 'recommendation',
    reason:
      cand.humanReadableExplanation ||
      routedData?.recommendationMethodLabel ||
      null,
    recommendationMeta: {
      intelligenceLevel: routedData?.intelligenceLevel || null,
      recommendationMethod: routedData?.recommendationMethod || null,
      recommendationMethodLabel: routedData?.recommendationMethodLabel || null,
      rank: cand.rank,
      mode: 'stay',
      modeCompatibilityScore: cand.modeCompatibilityScore,
      sharedEvidenceGroups: cand.sharedEvidenceGroups || [],
      evidenceCoverage: cand.evidenceCoverage ?? null,
      sharedMusicalTags: cand.sharedMusicalTags || [],
      explanation: cand.humanReadableExplanation || null,
      predictionUncertainty: null,
    },
  });
}

function isRoutedMultiLevelSession(state) {
  return (
    state?.intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES' ||
    state?.intelligenceLevel === 'LEVEL_3_METADATA'
  );
}

function modeLabelFor(mode, direction) {
  if (mode === 'deeper') {
    const dirNames = {
      acoustic_immersion: 'Acoustic Immersion',
      calmer: 'Calmer',
      energetic: 'Energetic',
      uplifting: 'Uplifting',
      reflective: 'Reflective',
      custom_target: 'Custom Target',
    };
    return `Go Deeper · ${dirNames[direction || 'acoustic_immersion'] || 'Acoustic Immersion'}`;
  }
  return 'Stay in the Vibe';
}

export const useSessionStore = create((set, get) => ({
  ...initialSession,

  reset: () => {
    operation++;
    modeReqSeq++;
    modeAbortController?.abort();
    modeAbortController = null;
    refillInFlight = false;
    set(initialSession);
  },

  start: (seedTrackId = 'sunset-lover', seedTrack = null) => {
    operation++;
    modeReqSeq++;
    modeAbortController?.abort();
    const normalized = seedTrack ? normalizeClientTrack(seedTrack) : null;
    const supported = isSupportedRecommendationSeed(normalized);
    set({
      ...initialSession,
      seedTrackId,
      seedTrack: normalized,
      isSupportedSeed: supported,
      unsupportedReason:
        normalized && !supported
          ? `${normalized.sourceProvider === 'youtube' ? 'YouTube' : normalized.sourceProvider === 'local-audio' ? 'Local synth' : 'Demo'} track is not indexed in VYBE's 2,797-track recommendation corpus.`
          : null,
      recommendationStatus: normalized && !supported ? 'unsupported' : 'idle',
      acceptedRecordingHistory: supported
        ? [normalized.researchRecordingId || normalized.externalId]
        : [],
    });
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

  selectMode: async (mode, options = {}) => {
    if (!['stay', 'deeper'].includes(mode)) return false;
    const state = get();
    const nextDirection =
      mode === 'deeper'
        ? options.direction ||
          state.progressionDirection ||
          'acoustic_immersion'
        : null;
    const nextStrength =
      options.strength || state.progressionStrength || 'moderate';

    const playerTrack = usePlayerStore.getState().currentTrack;
    const activeSeed =
      state.seedTrack ||
      (isSupportedRecommendationSeed(playerTrack) ||
      isRealPlayableTrack(playerTrack)
        ? playerTrack
        : null);
    const seedId =
      activeSeed?.researchRecordingId ||
      activeSeed?.externalId ||
      (typeof state.seedTrackId === 'string' && state.seedTrackId.includes(':')
        ? state.seedTrackId
        : null);

    const isLevel1Corpus = isSupportedRecommendationSeed(activeSeed);
    const canRunSupportedPersisted =
      state.persisted && isLevel1Corpus && state.isSupportedSeed;
    const canRunSupportedGuest = !state.persisted && isLevel1Corpus && seedId;
    const canRunRoutedExternal =
      !isLevel1Corpus &&
      isRealPlayableTrack(activeSeed) &&
      typeof recommendationApi.routed === 'function';

    // Level 2 / Level 3 tracks do not support Go Deeper; keep Stay queue active without failing.
    if (
      canRunRoutedExternal &&
      mode === 'deeper' &&
      isRoutedMultiLevelSession(state)
    ) {
      set({
        mode: 'stay',
        progressionDirection: null,
        fallbackReason: 'UNSUPPORTED_PROGRESSION_DIRECTION',
        recommendationError:
          'Go Deeper emotional progression is disabled for Level 2/3 external tracks; Stay in the Vibe remains active.',
      });
      return false;
    }

    // Unsupported persisted session with non-external fixture -> persist preference only.
    if (state.persisted && !isLevel1Corpus && !canRunRoutedExternal) {
      set({
        mode,
        progressionDirection: nextDirection,
        progressionStrength: nextStrength,
        recommendationStatus: 'unsupported',
      });
      return get().mutate(() =>
        sessionService.update(get().id, { recommendationMode: mode }),
      );
    }

    // Demo fixture session -> update local UI mode cleanly.
    if (
      !canRunSupportedPersisted &&
      !canRunSupportedGuest &&
      !canRunRoutedExternal
    ) {
      set({
        mode,
        progressionDirection: nextDirection,
        progressionStrength: nextStrength,
        recommendationError: '',
        recommendationStatus:
          activeSeed && !isLevel1Corpus ? 'unsupported' : 'idle',
      });
      return true;
    }

    modeAbortController?.abort();
    const controller = new AbortController();
    modeAbortController = controller;
    const seq = ++modeReqSeq;

    set({
      mode,
      progressionDirection: nextDirection,
      progressionStrength: nextStrength,
      recommendationStatus: 'loading',
      recommendationError: '',
    });

    try {
      if (canRunRoutedExternal) {
        const routedData = await recommendationApi.routed(
          {
            provider: activeSeed.sourceProvider || 'youtube',
            externalId: activeSeed.externalId || activeSeed.id,
            title: activeSeed.title,
            artists:
              Array.isArray(activeSeed.artists) && activeSeed.artists.length > 0
                ? activeSeed.artists
                : activeSeed.channelTitle
                  ? [activeSeed.channelTitle]
                  : [],
            channelTitle: activeSeed.channelTitle || undefined,
            durationSeconds:
              activeSeed.durationSeconds || activeSeed.duration || undefined,
            mode,
            progressionDirection: nextDirection || undefined,
            progressionStrength: nextStrength,
            requestedTopK: 10,
            playableOnly: true,
            ...(isRoutedMultiLevelSession(state)
              ? { lockedIntelligenceLevel: state.intelligenceLevel }
              : {}),
          },
          { signal: controller.signal },
        );

        if (seq !== modeReqSeq || controller.signal.aborted) return false;

        const mappedTracks = (routedData?.rankedCandidates || [])
          .filter((c) => c?.playback?.playbackEligible)
          .map((c) => routedCandidateToClientTrack(c, routedData))
          .filter(Boolean);

        if (mappedTracks.length > 0) {
          set({
            isSupportedSeed: true,
            mode: 'stay',
            progressionDirection: null,
            intelligenceLevel: routedData.intelligenceLevel,
            recommendationMethodLabel:
              routedData.recommendationMethodLabel || '',
            supportedModes: routedData.supportedModes || ['stay'],
            supportedProgressionDirections:
              routedData.supportedProgressionDirections || [],
            evidenceGroupsUsed: routedData.evidenceGroupsUsed || [],
            evidenceCoverage: routedData.evidenceCoverage ?? 0,
            fallbackReason: routedData.fallbackReason || null,
            candidateFunnel: routedData.candidateFunnel || null,
            recommendationStatus: 'ready',
            recommendationError: '',
            unsupportedReason: null,
            anchorState: {
              seed_recording_id:
                routedData.canonicalRecordingId || activeSeed.title,
              label: activeSeed.title,
            },
          });
          usePlayerStore.getState().setRecommendationQueue(mappedTracks, {
            source: {
              type: 'recommendation',
              label: routedData.recommendationMethodLabel || 'Stay in the Vibe',
            },
          });
          return true;
        }

        const fallbackMsg =
          routedData?.explanations?.[0] ||
          'No authorized compatible recommendations were found for this recording.';
        const blockedDeeperOnStay =
          mode === 'deeper' && isRoutedMultiLevelSession(state);
        set({
          isSupportedSeed: blockedDeeperOnStay,
          mode: blockedDeeperOnStay ? 'stay' : mode,
          intelligenceLevel:
            routedData?.intelligenceLevel || 'LEVEL_4_UNSUPPORTED',
          recommendationMethodLabel:
            routedData?.recommendationMethodLabel || '',
          supportedModes: routedData?.supportedModes || [],
          supportedProgressionDirections: [],
          evidenceGroupsUsed: routedData?.evidenceGroupsUsed || [],
          evidenceCoverage: routedData?.evidenceCoverage ?? 0,
          fallbackReason: routedData?.fallbackReason || 'NO_PERMITTED_EVIDENCE',
          candidateFunnel: routedData?.candidateFunnel || null,
          unsupportedReason: fallbackMsg,
          recommendationStatus: blockedDeeperOnStay ? 'ready' : 'unsupported',
          recommendationError: blockedDeeperOnStay ? fallbackMsg : '',
        });
        return false;
      }

      let data;
      if (canRunSupportedPersisted) {
        try {
          data = await recommendationApi.changeMode(
            state.id,
            {
              mode,
              progressionDirection: nextDirection,
              progressionStrength: nextStrength,
              expectedStateRevision: state.stateRevision,
              requestedTopK: 10,
              planningHorizon: 3,
              anchorPolicy: options.anchorPolicy || 'keep_original',
            },
            { signal: controller.signal },
          );
        } catch (err) {
          if (err?.response?.status === 409) {
            const refreshed = await recommendationApi.getSession(state.id, {
              signal: controller.signal,
            });
            const rev = refreshed?.session?.stateRevision ?? 0;
            data = await recommendationApi.changeMode(
              state.id,
              {
                mode,
                progressionDirection: nextDirection,
                progressionStrength: nextStrength,
                expectedStateRevision: rev,
                requestedTopK: 10,
                planningHorizon: 3,
              },
              { signal: controller.signal },
            );
          } else {
            throw err;
          }
        }
      } else {
        const currentRecId =
          playerTrack?.researchRecordingId || playerTrack?.externalId || seedId;
        data = await recommendationApi.preview(
          {
            seedRecordingId: seedId,
            currentRecordingId: currentRecId,
            mode,
            progressionDirection: nextDirection,
            progressionStrength: nextStrength,
            requestedTopK: 10,
            planningHorizon: 3,
            acceptedRecordingHistory:
              state.acceptedRecordingHistory.length > 0
                ? state.acceptedRecordingHistory
                : [seedId],
          },
          { signal: controller.signal },
        );
      }

      if (seq !== modeReqSeq || controller.signal.aborted) return false;

      if (!data?.supported) {
        set({
          isSupportedSeed: false,
          recommendationStatus: 'unsupported',
          unsupportedReason:
            data?.reason ||
            'Recommendations unavailable for the current seed track.',
        });
        return false;
      }

      const sessionPatch = data.session ? fromRecord(data.session) : {};
      const bundlePatch = applyBundleToSession(data.recommendations, mode);
      set({
        ...sessionPatch,
        ...bundlePatch,
        progressionDirection:
          sessionPatch.progressionDirection ??
          bundlePatch.progressionDirection ??
          nextDirection,
        progressionStrength: nextStrength,
      });

      const recTracks = (data.queueTracks || []).map(normalizeClientTrack);
      usePlayerStore.getState().setRecommendationQueue(recTracks, {
        source: {
          type: 'recommendation',
          label: modeLabelFor(mode, nextDirection),
        },
      });
      return true;
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') {
        return false;
      }
      if (seq !== modeReqSeq) return false;
      const code = err?.response?.data?.error?.code;
      const isDegraded =
        !err?.response ||
        [503, 504, 502].includes(err?.response?.status) ||
        [
          'RECOMMENDATION_ENGINE_UNAVAILABLE',
          'RECOMMENDATION_ENGINE_TIMEOUT',
        ].includes(code);
      set({
        recommendationStatus: isDegraded ? 'degraded' : 'error',
        recommendationError: apiMessage(err),
      });
      return false;
    }
  },

  setProgressionDirection: (direction) =>
    get().selectMode('deeper', { direction }),

  setProgressionStrength: (strength) =>
    get().selectMode(get().mode === 'stay' ? 'deeper' : get().mode, {
      strength,
    }),

  startRoutedExternalSession: async (rawTrack, options = {}) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track) return { ok: false };
    get().start(track.externalId || track.id, track);
    usePlayerStore.getState().playNow(track, {
      autoplay: options.autoplay !== false,
      source: { type: 'session', label: options.name || track.title },
    });
    const user = useAuthStore.getState().user;
    if (user) {
      await get().createPersistent();
    }
    const requestedMode =
      options.mode || user?.preferences?.defaultMode || 'stay';
    const supported = await get().selectMode(requestedMode, options);
    return {
      ok: true,
      id: get().persisted ? get().id : null,
      supported: Boolean(supported),
    };
  },

  startSupportedSession: async (rawTrack, options = {}) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track) return { ok: false };

    const user = useAuthStore.getState().user;
    const requestedMode =
      options.mode || user?.preferences?.defaultMode || 'stay';
    const requestedDir =
      requestedMode === 'deeper'
        ? options.direction || 'acoustic_immersion'
        : null;
    const requestedStrength = options.strength || 'moderate';
    const seedId = track.researchRecordingId || track.externalId;

    operation++;
    modeReqSeq++;
    modeAbortController?.abort();
    const controller = new AbortController();
    modeAbortController = controller;
    const seq = modeReqSeq;

    // Immediately load seed track for uninterrupted responsive audio-first playback.
    usePlayerStore.getState().playNow(track, {
      autoplay: options.autoplay !== false,
      source: {
        type: 'recommendation',
        label: modeLabelFor(requestedMode, requestedDir),
      },
    });

    if (!isSupportedRecommendationSeed(track)) {
      get().start(track.externalId || track.id, track);
      if (user) {
        const res = await recommendationApi.startSession({
          name: options.name || track.title,
          seedRecordingId: track.externalId || track.id,
          mode: requestedMode,
        });
        if (res?.session) {
          set({
            ...fromRecord(res.session),
            recommendationStatus: 'unsupported',
          });
          return { ok: true, id: res.session.id, supported: false };
        }
      }
      return { ok: true, id: null, supported: false };
    }

    set({
      ...initialSession,
      name: options.name || track.title,
      seedTrackId: seedId,
      seedTrack: track,
      mode: requestedMode,
      progressionDirection: requestedDir,
      progressionStrength: requestedStrength,
      isSupportedSeed: true,
      recommendationStatus: 'loading',
      acceptedRecordingHistory: [seedId],
    });

    try {
      const data = user
        ? await recommendationApi.startSession(
            {
              name: options.name || track.title,
              seedRecordingId: seedId,
              mode: requestedMode,
              progressionDirection: requestedDir,
              progressionStrength: requestedStrength,
              requestedTopK: 10,
              planningHorizon: 3,
            },
            { signal: controller.signal },
          )
        : await recommendationApi.preview(
            {
              seedRecordingId: seedId,
              mode: requestedMode,
              progressionDirection: requestedDir,
              progressionStrength: requestedStrength,
              requestedTopK: 10,
              planningHorizon: 3,
            },
            { signal: controller.signal },
          );

      if (seq !== modeReqSeq || controller.signal.aborted) {
        return { ok: false };
      }

      if (!data?.supported) {
        set({
          ...(data?.session ? fromRecord(data.session) : {}),
          isSupportedSeed: false,
          recommendationStatus: 'unsupported',
          unsupportedReason: data?.reason || 'Track not indexed.',
        });
        return { ok: true, id: data?.session?.id || null, supported: false };
      }

      const sessionPatch = data.session ? fromRecord(data.session) : {};
      const bundlePatch = applyBundleToSession(
        data.recommendations,
        requestedMode,
      );
      set({
        ...sessionPatch,
        ...bundlePatch,
        seedTrack: track,
        isSupportedSeed: true,
      });

      const recTracks = (data.queueTracks || []).map(normalizeClientTrack);
      const playerState = usePlayerStore.getState();
      playerState.setRecommendationQueue(recTracks, {
        source: {
          type: 'recommendation',
          label: modeLabelFor(requestedMode, requestedDir),
        },
      });
      if (
        sessionPatch.id &&
        playerState.hasStartedCurrentInstance &&
        (playerState.currentTrack?.researchRecordingId ||
          playerState.currentTrack?.externalId) === seedId
      ) {
        void get().reportPlaybackEvent({
          eventType: 'play',
          track,
          recordingId: seedId,
          playbackOccurrenceId: playerState.playbackOccurrenceId,
          playbackInstanceId: playerState.playbackInstanceId,
          playbackPositionSeconds: Math.round(playerState.position || 0),
          listenedDurationSeconds: 0,
          durationSeconds: Math.round(
            playerState.duration || track.durationSeconds || 30,
          ),
        });
      }
      return { ok: true, id: sessionPatch.id || null, supported: true };
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') {
        return { ok: false };
      }
      set({
        recommendationStatus: 'degraded',
        recommendationError: apiMessage(err),
      });
      return { ok: false, error: apiMessage(err) };
    }
  },

  reseedSession: async (rawTrack, options = {}) => {
    const track = normalizeClientTrack(rawTrack);
    if (!track || !isSupportedRecommendationSeed(track)) return false;
    const state = get();
    if (!state.persisted) {
      const res = await get().startSupportedSession(track, {
        mode: state.mode,
        direction: state.progressionDirection,
        strength: state.progressionStrength,
        ...options,
      });
      return Boolean(res?.ok);
    }

    const seedId = track.researchRecordingId || track.externalId;
    usePlayerStore.getState().playNow(track, {
      autoplay: options.autoplay !== false,
      source: {
        type: 'recommendation',
        label: modeLabelFor(state.mode, state.progressionDirection),
      },
    });
    set({ recommendationStatus: 'loading', recommendationError: '' });

    try {
      const data = await recommendationApi.reseedSession(state.id, {
        seedRecordingId: seedId,
        expectedStateRevision: state.stateRevision,
        mode: options.mode || state.mode,
        progressionDirection:
          options.direction || state.progressionDirection || null,
        progressionStrength: options.strength || state.progressionStrength,
        requestedTopK: 10,
      });
      const sessionPatch = data.session ? fromRecord(data.session) : {};
      const bundlePatch = applyBundleToSession(
        data.recommendations,
        options.mode || state.mode,
      );
      set({
        ...sessionPatch,
        ...bundlePatch,
        seedTrack: track,
        isSupportedSeed: true,
      });
      usePlayerStore
        .getState()
        .setRecommendationQueue(
          (data.queueTracks || []).map(normalizeClientTrack),
          {
            source: {
              type: 'recommendation',
              label: modeLabelFor(
                sessionPatch.mode || state.mode,
                sessionPatch.progressionDirection,
              ),
            },
          },
        );
      return true;
    } catch (err) {
      set({
        recommendationStatus: 'degraded',
        recommendationError: apiMessage(err),
      });
      return false;
    }
  },

  refreshRecommendations: async () => {
    const state = get();
    if (isRoutedMultiLevelSession(state)) {
      return get().selectMode('stay');
    }
    if (state.persisted && state.isSupportedSeed) {
      set({ recommendationStatus: 'loading', recommendationError: '' });
      try {
        const data = await recommendationApi.queryRecommendations(state.id, {
          requestedTopK: 10,
          planningHorizon: 3,
        });
        const bundlePatch = applyBundleToSession(
          data.recommendations,
          state.mode,
        );
        set({ ...bundlePatch });
        usePlayerStore
          .getState()
          .setRecommendationQueue(
            (data.queueTracks || []).map(normalizeClientTrack),
            {
              source: {
                type: 'recommendation',
                label: modeLabelFor(state.mode, state.progressionDirection),
              },
            },
          );
        return true;
      } catch (err) {
        set({
          recommendationStatus: 'degraded',
          recommendationError: apiMessage(err),
        });
        return false;
      }
    }
    return get().selectMode(state.mode, {
      direction: state.progressionDirection,
      strength: state.progressionStrength,
    });
  },

  ensureQueueBuffer: async () => {
    const state = get();
    const player = usePlayerStore.getState();
    if (refillInFlight || !state.isSupportedSeed || state.status === 'ended') {
      return;
    }
    if (player.recommendationQueue.length > 3) return;

    const excludeIds = [
      player.currentTrack?.canonicalRecordingId,
      player.currentTrack?.researchRecordingId,
      player.currentTrack?.id,
      ...player.manualQueue.flatMap((t) => [
        t.canonicalRecordingId,
        t.researchRecordingId,
        t.id,
      ]),
      ...player.recommendationQueue.flatMap((t) => [
        t.canonicalRecordingId,
        t.researchRecordingId,
        t.id,
      ]),
    ].filter(Boolean);

    refillInFlight = true;
    try {
      if (isRoutedMultiLevelSession(state) && state.seedTrack) {
        const routedData = await recommendationApi.routed({
          provider: state.seedTrack.sourceProvider || 'youtube',
          externalId: state.seedTrack.externalId || state.seedTrack.id,
          title: state.seedTrack.title,
          artists: state.seedTrack.artists || [],
          channelTitle: state.seedTrack.channelTitle || undefined,
          durationSeconds:
            state.seedTrack.durationSeconds ||
            state.seedTrack.duration ||
            undefined,
          mode: 'stay',
          requestedTopK: 10,
          playableOnly: true,
          lockedIntelligenceLevel: state.intelligenceLevel,
          excludedRecordingIds: excludeIds,
          recentArtists: player.queue
            .slice(Math.max(0, player.queueIndex - 3), player.queueIndex + 1)
            .flatMap((t) => t.artists || []),
        });
        const additions = (routedData?.rankedCandidates || [])
          .filter((c) => c?.playback?.playbackEligible)
          .map((c) => routedCandidateToClientTrack(c, routedData))
          .filter(Boolean);
        if (additions.length) {
          usePlayerStore.getState().appendRecommendationQueue(additions);
        }
        return;
      }

      let data;
      if (state.persisted) {
        data = await recommendationApi.queryRecommendations(state.id, {
          requestedTopK: 10,
          planningHorizon: 3,
          excludeRecordingIds: excludeIds,
        });
      } else {
        const seedId =
          state.seedTrack?.researchRecordingId ||
          state.seedTrack?.externalId ||
          (typeof state.seedTrackId === 'string' ? state.seedTrackId : null);
        if (!seedId) return;
        data = await recommendationApi.preview({
          seedRecordingId: seedId,
          currentRecordingId:
            player.currentTrack?.researchRecordingId || seedId,
          mode: state.mode,
          progressionDirection: state.progressionDirection,
          progressionStrength: state.progressionStrength,
          requestedTopK: 10,
          planningHorizon: 3,
          excludeRecordingIds: excludeIds,
        });
      }
      if (data?.queueTracks?.length) {
        usePlayerStore
          .getState()
          .appendRecommendationQueue(
            data.queueTracks.map(normalizeClientTrack),
          );
      }
    } catch {
      /* Refill failures keep current playback & manual queue uninterrupted. */
    } finally {
      refillInFlight = false;
    }
  },

  reportPlaybackEvent: (payload) => {
    const run = async () => {
      const state = get();
      if (!state.persisted || !state.id || !state.isSupportedSeed) return;
      const evType = payload?.eventType;
      if (!evType) return;
      const recId = payload.recordingId || state.seedTrackId;
      const eventId = `ui-${evType}-${payload.playbackOccurrenceId || 'none'}-${Date.now()}-${clientEventSeq++}`;
      const makeEventPayload = (expectedRev) => ({
        eventId,
        clientEventId: eventId,
        expectedStateRevision: expectedRev,
        eventType: evType,
        ...(payload.track?.dbId ? { trackId: payload.track.dbId } : {}),
        ...(recId && typeof recId === 'string' && recId.includes(':')
          ? { recordingId: recId }
          : {}),
        ...(payload.playbackOccurrenceId
          ? { playbackOccurrenceId: payload.playbackOccurrenceId }
          : {}),
        ...(payload.playbackInstanceId
          ? { playbackInstanceId: payload.playbackInstanceId }
          : {}),
        playbackPositionSeconds: payload.playbackPositionSeconds ?? 0,
        listenedDurationSeconds: payload.listenedDurationSeconds ?? 0,
        ...(payload.durationSeconds
          ? { durationSeconds: payload.durationSeconds }
          : {}),
        ...(payload.completionRatio !== undefined
          ? { completionRatio: payload.completionRatio }
          : {}),
        isExplicitReplay: Boolean(payload.isExplicitReplay),
      });
      try {
        let res;
        let expectedRev = state.stateRevision;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            res = await recommendationApi.recordEvent(
              state.id,
              makeEventPayload(expectedRev),
            );
            break;
          } catch (err) {
            if (err?.response?.status === 409 && attempt < 2) {
              const refreshed = await recommendationApi.getSession(state.id);
              expectedRev = refreshed?.session?.stateRevision ?? 0;
            } else {
              throw err;
            }
          }
        }
        if (res?.session) {
          set({ ...fromRecord(res.session) });
        }
        if (evType === 'complete') {
          void get().ensureQueueBuffer();
        }
      } catch {
        /* Telemetry errors must never break uninterrupted listening. */
      }
    };
    eventChain = eventChain.then(run, run);
    return eventChain;
  },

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

      const patch = fromRecord(record);
      set({ ...patch, busy: false });

      const rawSeed = record.seedTrackId;
      let seed = null;
      if (
        rawSeed &&
        ['youtube', 'local-audio', 'research-audio'].includes(
          rawSeed.sourceProvider,
        )
      ) {
        seed = normalizeClientTrack(rawSeed);
        usePlayerStore.getState().loadQueue([seed], 0, {
          autoplay: false,
          source: {
            type:
              rawSeed.sourceProvider === 'research-audio'
                ? 'recommendation'
                : 'session',
            label: record.name,
          },
        });
        set({ seedTrack: seed });

        // Read-only recommendation refresh on persisted supported session restore (never mutates stateRevision).
        if (record.isSupportedSeed) {
          set({ recommendationStatus: 'loading', recommendationError: '' });
          try {
            const qRes = await recommendationApi.queryRecommendations(
              record._id,
              { requestedTopK: 10, planningHorizon: 3 },
            );
            if (version !== operation) return;
            const bundlePatch = applyBundleToSession(
              qRes.recommendations,
              record.recommendationMode || 'stay',
            );
            set({ ...bundlePatch, isSupportedSeed: true });
            usePlayerStore
              .getState()
              .setRecommendationQueue(
                (qRes.queueTracks || []).map(normalizeClientTrack),
                {
                  source: {
                    type: 'recommendation',
                    label: modeLabelFor(
                      record.recommendationMode || 'stay',
                      record.progressionDirection,
                    ),
                  },
                },
              );
          } catch (qErr) {
            if (version === operation) {
              set({
                recommendationStatus: 'degraded',
                recommendationError: apiMessage(qErr),
              });
            }
          }
        } else if (
          rawSeed.sourceProvider !== 'research-audio' &&
          isRealPlayableTrack(seed) &&
          typeof recommendationApi.routed === 'function'
        ) {
          void get().selectMode('stay');
        } else {
          set({ recommendationStatus: 'unsupported' });
        }
      } else {
        seed =
          fixtureTracks.find((track) => track.id === rawSeed?.externalId) ||
          tracks[0];
        usePlayerStore
          .getState()
          .loadQueue([seed, ...tracks.filter((track) => track.id !== seed.id)]);
        set({ seedTrack: seed, recommendationStatus: 'unsupported' });
      }
    } catch (error) {
      if (version === operation && useAuthStore.getState().user?.id === userId)
        set({ busy: false, error: apiMessage(error) });
    }
  },

  createPersistent: () => {
    const state = get();
    return state.mutate(async () => {
      let seed = null;
      if (isRealPlayableTrack(state.seedTrack)) {
        seed = state.seedTrack.dbId
          ? { _id: state.seedTrack.dbId }
          : await musicService.resolveTrack(
              state.seedTrack.externalId,
              state.seedTrack.sourceProvider,
            );
      } else if (
        fixtureTracks.some((track) => track.id === state.seedTrackId)
      ) {
        seed = await trackService.fixture(state.seedTrackId);
      }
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

registerSessionContextGetter(() => {
  const s = useSessionStore.getState();
  return s.persisted && s.status === 'active' ? s.id : null;
});

registerSessionEventReporter((payload) =>
  useSessionStore.getState().reportPlaybackEvent(payload),
);

registerSessionQueueRefiller(() =>
  useSessionStore.getState().ensureQueueBuffer(),
);

// The music state owns cleanup; authentication transport stays domain-independent.
useAuthStore.subscribe((current, previous) => {
  if (previous.user?.id && current.user?.id !== previous.user.id) {
    useSessionStore.getState().reset();
    usePlayerStore.getState().reset();
  }
});
