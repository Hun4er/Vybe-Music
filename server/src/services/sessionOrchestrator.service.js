import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import {
  ListeningEvent,
  SessionEventReceipt,
  Track,
  VibeSession,
} from '../models/index.js';
import { ApiError, missing } from '../utils/ApiError.js';

function hydrateCandidateTrack(
  candidate,
  catalogEntry,
  eligibilityService,
  context,
) {
  const base = eligibilityService.toClientTrack(catalogEntry, {
    reason: candidate.human_readable_explanation,
    recommendationMeta: {
      requestId: context.requestId,
      sessionId: context.sessionId,
      stateRevision: context.stateRevision,
      mode: context.mode,
      direction: context.direction || null,
      rank: candidate.rank,
      modeCompatibilityScore: candidate.mode_compatibility_score,
      acousticCompatibility: candidate.acoustic_compatibility,
      emotionalCompatibility: candidate.emotional_compatibility,
      anchorCompatibility: candidate.anchor_compatibility,
      progressionTargetCompatibility:
        candidate.progression_target_compatibility,
      transitionCompatibility: candidate.transition_compatibility,
      recentContextCompatibility: candidate.recent_context_compatibility,
      repetitionPenalty: candidate.repetition_penalty,
      diversityContribution: candidate.diversity_contribution,
      reliableFeatureCoverage: candidate.reliable_feature_coverage,
      predictionUncertainty: candidate.prediction_uncertainty,
      featureQualityFlags: candidate.feature_quality_flags,
      boundaryProvenance: candidate.boundary_provenance,
      explanation: candidate.human_readable_explanation,
      explanationCodes: candidate.explanation_codes || [],
      playbackMappingStatus: candidate.playback_mapping_status,
    },
  });
  return base;
}

function formatRecommendationBundle(
  pyEnriched,
  eligibilityService,
  { direction, sessionId, stateRevision },
) {
  const rec = pyEnriched?.recommendation;
  if (!rec) return null;
  const catalogMap = pyEnriched.candidate_catalog || {};
  const queueTracks = (rec.ranked_candidates || [])
    .map((cand) => {
      const entry = catalogMap[cand.recording_id];
      if (!entry) return null;
      return hydrateCandidateTrack(cand, entry, eligibilityService, {
        requestId: rec.request_id,
        sessionId: sessionId || rec.session_id,
        stateRevision: stateRevision ?? rec.state_revision,
        mode: rec.selected_mode,
        direction,
      });
    })
    .filter(Boolean);

  return {
    requestId: rec.request_id,
    sessionId: sessionId || rec.session_id,
    stateRevision: stateRevision ?? rec.state_revision,
    selectedMode: rec.selected_mode,
    anchorState: rec.anchor_state,
    currentEmotionalPosition: rec.current_emotional_position,
    proposedProgressionTarget: rec.proposed_progression_target,
    progressionStatus: rec.progression_status,
    driftDiagnostics: rec.drift_diagnostics || {},
    thresholdConfiguration: rec.threshold_configuration || {},
    fallbackStatus: rec.fallback_status,
    fallbackReason: rec.fallback_reason || null,
    executionLatencyMs: rec.execution_latency_ms,
    proposedSequence: rec.proposed_sequence || null,
    versions: {
      algorithmVersion: rec.algorithm_version,
      featureVersion: rec.feature_version,
      emotionModelVersion: rec.emotion_model_version,
      configurationVersion: rec.configuration_version,
    },
    queueTracks,
  };
}

function sessionFieldsFromEngineState(engineState) {
  return {
    currentRecordingId: engineState.current_recording_id,
    recommendationMode: engineState.selected_mode,
    progressionDirection: engineState.progression_direction || null,
    progressionStrength: engineState.progression_strength || 'moderate',
    stateRevision: engineState.state_revision,
    anchorState: engineState.original_anchor,
    currentProgressionTarget: engineState.current_progression_target || null,
    progressionStepCount: engineState.progression_step_count ?? 0,
    activePlaybackOccurrenceId:
      engineState.active_playback_occurrence_id || null,
    activeOccurrenceRecordingId:
      engineState.active_occurrence_recording_id || null,
    advancedOccurrenceIds: engineState.advanced_occurrence_ids || [],
    progressionAdvancementPolicy:
      engineState.progression_advancement_policy ||
      'once_per_playback_occurrence',
    acceptedRecordingHistory: engineState.accepted_recording_history || [],
    recommendedRecordingIds: engineState.recommended_recording_ids || [],
    queuedRecordingIds: engineState.queued_recording_ids || [],
    playedRecordingIds: engineState.played_recording_ids || [],
    skippedRecordingIds: engineState.skipped_recording_ids || [],
    recentArtists: engineState.recent_artists || [],
    recentAcousticPcaCentroid: Array.isArray(
      engineState.recent_acoustic_pca_centroid,
    )
      ? engineState.recent_acoustic_pca_centroid
      : [],
    recentEmotionalCentroid: engineState.recent_emotional_centroid || null,
    excludedRecordingIds: engineState.excluded_recording_ids || [],
    processedEventIds: engineState.processed_event_ids || [],
    fallbackStatus: engineState.fallback_status || 'none',
    engineStateSnapshot: engineState,
  };
}

export function evaluateQualifyingCompletion({
  listenedDurationSeconds = 0,
  durationSeconds = 0,
  policy = {},
}) {
  const minSecondsCap = Number.isFinite(policy.minSeconds)
    ? policy.minSeconds
    : 20;
  const shortTrackRatio = Number.isFinite(policy.shortTrackRatio)
    ? policy.shortTrackRatio
    : 0.5;
  const ratioThreshold = Number.isFinite(policy.ratioThreshold)
    ? policy.ratioThreshold
    : 0.7;

  const effectiveDur =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : 45;
  const observedListenedSeconds =
    typeof listenedDurationSeconds === 'number' &&
    Number.isFinite(listenedDurationSeconds) &&
    listenedDurationSeconds > 0
      ? Math.min(listenedDurationSeconds, Math.max(effectiveDur * 2, 86400))
      : 0;
  // Server derives completionRatio strictly from verified listened duration;
  // client-supplied completionRatio is never trusted for progression gating.
  const observedRatio = observedListenedSeconds / Math.max(1, effectiveDur);
  const minRequiredSeconds = Math.min(
    minSecondsCap,
    shortTrackRatio * effectiveDur,
  );
  const qualified =
    observedListenedSeconds >= minRequiredSeconds ||
    observedRatio >= ratioThreshold;

  return {
    qualified,
    observedListenedSeconds,
    observedRatio: Number(Math.min(2, observedRatio).toFixed(4)),
    minRequiredSeconds: Number(minRequiredSeconds.toFixed(3)),
    ratioThreshold,
  };
}

export function isQualifyingCompletion({
  listenedDurationSeconds = 0,
  durationSeconds = 0,
  policy,
}) {
  return evaluateQualifyingCompletion({
    listenedDurationSeconds,
    durationSeconds,
    policy,
  }).qualified;
}

export function createSessionOrchestrator({
  config,
  engineClient,
  identityService,
  eligibilityService,
}) {
  const completionPolicy = {
    minSeconds: config?.QUALIFYING_COMPLETION_MIN_SECONDS ?? 20,
    shortTrackRatio: config?.QUALIFYING_COMPLETION_SHORT_TRACK_RATIO ?? 0.5,
    ratioThreshold: config?.QUALIFYING_COMPLETION_RATIO_THRESHOLD ?? 0.7,
  };
  let collectionsEnsured = false;

  async function ensureTransactionCollections() {
    if (collectionsEnsured) return;
    await Promise.all([
      VibeSession.createCollection().catch(() => {}),
      ListeningEvent.createCollection().catch(() => {}),
      SessionEventReceipt.createCollection().catch(() => {}),
    ]);
    collectionsEnsured = true;
  }
  async function resolveSeedTrack(body, { correlationId } = {}) {
    if (body.seedTrackId) {
      const track = await Track.findById(body.seedTrackId);
      if (!track) throw missing();
      return track;
    }
    if (body.seedRecordingId) {
      const entry = await eligibilityService.getEntryById(
        body.seedRecordingId,
        {
          correlationId,
        },
      );
      if (!entry) {
        return {
          _id: null,
          sourceProvider: 'youtube',
          externalId: body.seedRecordingId,
          title: body.seedRecordingId,
        };
      }
      return eligibilityService.materializeResearchTrack(entry);
    }
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Supply either seedTrackId or seedRecordingId',
    );
  }

  async function requireOwnedSession(userId, sessionId) {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) throw missing();
    const session = await VibeSession.findOne({ _id: sessionId, userId });
    if (!session) throw missing();
    return session;
  }

  function serializeSession(doc) {
    const obj =
      typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    return {
      ...obj,
      id: String(obj._id),
    };
  }

  async function startSession(userId, body, { correlationId } = {}) {
    const seedTrack = await resolveSeedTrack(body, { correlationId });
    const identity = await identityService.resolveIdentity(seedTrack, {
      correlationId,
    });
    const mode = body.mode || 'stay';

    if (identity.mappingStatus !== 'verified') {
      const unsupportedDoc = await VibeSession.create({
        userId,
        name: body.name || seedTrack.title || 'Vibe Session',
        seedTrackId: seedTrack._id || undefined,
        currentTrackId: seedTrack._id || undefined,
        selectedMood: body.selectedMood,
        recommendationMode: mode,
        progressionDirection:
          mode === 'deeper'
            ? body.progressionDirection || 'acoustic_immersion'
            : null,
        progressionStrength: body.progressionStrength || 'moderate',
        stateRevision: 0,
        isSupportedSeed: false,
        unsupportedReason: identity.reason,
      });
      const populated = await VibeSession.findById(unsupportedDoc._id)
        .populate(['seedTrackId', 'currentTrackId'])
        .lean();
      return {
        supported: false,
        mappingStatus: identity.mappingStatus,
        reason: identity.reason,
        session: serializeSession(populated),
        recommendations: null,
        queueTracks: [],
      };
    }

    const researchId = identity.researchRecordingId;
    const preId = new mongoose.Types.ObjectId();
    const engineState = await engineClient.initializeSession(
      {
        seed_recording_id: researchId,
        mode,
        progression_direction:
          mode === 'deeper'
            ? body.progressionDirection || 'acoustic_immersion'
            : null,
        progression_strength: body.progressionStrength || 'moderate',
        custom_target_valence: body.customTargetValence ?? null,
        custom_target_arousal: body.customTargetArousal ?? null,
        session_id: String(preId),
        selected_mood: body.selectedMood ?? null,
      },
      { correlationId },
    );

    const pyRec = await engineClient.queryRecommendations(
      {
        session_id: String(preId),
        mode,
        seed_recording_id: researchId,
        progression_direction: engineState.progression_direction,
        progression_strength: engineState.progression_strength,
        custom_target_valence: body.customTargetValence ?? null,
        custom_target_arousal: body.customTargetArousal ?? null,
        requested_top_k: body.requestedTopK ?? 10,
        planning_horizon: body.planningHorizon ?? 3,
        planner: body.planner || 'greedy',
        playable_only: body.playableOnly !== false,
        session_state: engineState,
      },
      { correlationId },
    );

    const bundle = formatRecommendationBundle(pyRec, eligibilityService, {
      direction: engineState.progression_direction,
      sessionId: String(preId),
      stateRevision: engineState.state_revision,
    });

    const created = await VibeSession.create({
      _id: preId,
      userId,
      name: body.name || seedTrack.title || 'Vibe Session',
      seedTrackId: seedTrack._id,
      currentTrackId: seedTrack._id,
      seedRecordingId: researchId,
      selectedMood: body.selectedMood,
      customTargetValence: body.customTargetValence ?? undefined,
      customTargetArousal: body.customTargetArousal ?? undefined,
      isSupportedSeed: true,
      unsupportedReason: null,
      ...sessionFieldsFromEngineState(engineState),
      recommendedRecordingIds: (bundle?.queueTracks || []).map((t) => t.id),
      engineVersions: bundle?.versions || null,
      lastRecommendationRequestId: bundle?.requestId || null,
    });

    const populated = await VibeSession.findById(created._id)
      .populate(['seedTrackId', 'currentTrackId'])
      .lean();

    return {
      supported: true,
      mappingStatus: 'verified',
      reason: null,
      session: serializeSession(populated),
      recommendations: bundle,
      queueTracks: bundle?.queueTracks || [],
    };
  }

  async function getSessionState(userId, sessionId) {
    const doc = await VibeSession.findOne({ _id: sessionId, userId })
      .populate(['seedTrackId', 'currentTrackId'])
      .lean();
    if (!doc) throw missing();
    return {
      supported: Boolean(doc.isSupportedSeed),
      reason: doc.unsupportedReason || null,
      session: serializeSession(doc),
    };
  }

  async function queryRecommendations(
    userId,
    sessionId,
    body = {},
    { correlationId } = {},
  ) {
    const session = await requireOwnedSession(userId, sessionId);
    if (!session.isSupportedSeed || !session.engineStateSnapshot) {
      return {
        supported: false,
        reason:
          session.unsupportedReason ||
          'Current seed track does not support corpus recommendations.',
        session: serializeSession(session),
        recommendations: null,
        queueTracks: [],
      };
    }

    const snap = session.engineStateSnapshot;
    const pyRec = await engineClient.queryRecommendations(
      {
        session_id: String(session._id),
        mode: body.mode || snap.selected_mode,
        seed_recording_id:
          session.seedRecordingId || snap.original_anchor?.seed_recording_id,
        current_recording_id:
          body.currentRecordingId || snap.current_recording_id,
        progression_direction:
          body.progressionDirection || snap.progression_direction,
        progression_strength:
          body.progressionStrength || snap.progression_strength || 'moderate',
        custom_target_valence:
          body.customTargetValence ?? session.customTargetValence ?? null,
        custom_target_arousal:
          body.customTargetArousal ?? session.customTargetArousal ?? null,
        requested_top_k: body.requestedTopK ?? 10,
        planning_horizon: body.planningHorizon ?? 3,
        planner: body.planner || 'greedy',
        excluded_recording_ids: body.excludeRecordingIds || [],
        playable_only: body.playableOnly !== false,
        include_sequence: body.includeSequence !== false,
        session_state: snap,
      },
      { correlationId },
    );

    const bundle = formatRecommendationBundle(pyRec, eligibilityService, {
      direction: body.progressionDirection || snap.progression_direction,
      sessionId: String(session._id),
      stateRevision: session.stateRevision,
    });

    return {
      supported: true,
      reason: null,
      session: serializeSession(session),
      recommendations: bundle,
      queueTracks: bundle?.queueTracks || [],
    };
  }

  async function changeMode(userId, sessionId, body, { correlationId } = {}) {
    const session = await requireOwnedSession(userId, sessionId);
    if (!session.isSupportedSeed || !session.engineStateSnapshot) {
      throw new ApiError(
        422,
        'UNSUPPORTED_SEED_RECORDING',
        session.unsupportedReason ||
          'Switch to a supported research recording before running recommendations.',
      );
    }

    const expectedRev =
      body.expectedStateRevision !== undefined
        ? body.expectedStateRevision
        : session.stateRevision;
    if (session.stateRevision !== expectedRev) {
      throw new ApiError(
        409,
        'STATE_REVISION_CONFLICT',
        'Session state changed concurrently; reload and retry.',
      );
    }

    const nextMode = body.mode;
    const nextDir =
      nextMode === 'deeper'
        ? body.progressionDirection ||
          session.progressionDirection ||
          'acoustic_immersion'
        : null;
    const nextStrength =
      body.progressionStrength || session.progressionStrength || 'moderate';
    const eventId = body.eventId || `mode-${randomUUID()}`;

    const nextState = await engineClient.changeMode(
      {
        session_state: session.engineStateSnapshot,
        event_id: eventId,
        expected_state_revision: expectedRev,
        new_mode: nextMode,
        anchor_policy: body.anchorPolicy || 'keep_original',
        new_direction: nextDir,
        new_strength: nextStrength,
        custom_target_valence: body.customTargetValence ?? null,
        custom_target_arousal: body.customTargetArousal ?? null,
      },
      { correlationId },
    );

    const pyRec = await engineClient.queryRecommendations(
      {
        session_id: String(session._id),
        mode: nextState.selected_mode,
        seed_recording_id:
          nextState.original_anchor?.seed_recording_id ||
          session.seedRecordingId,
        progression_direction: nextState.progression_direction,
        progression_strength: nextState.progression_strength,
        custom_target_valence: body.customTargetValence ?? null,
        custom_target_arousal: body.customTargetArousal ?? null,
        requested_top_k: body.requestedTopK ?? 10,
        planning_horizon: body.planningHorizon ?? 3,
        planner: body.planner || 'greedy',
        excluded_recording_ids: body.excludeRecordingIds || [],
        playable_only: body.playableOnly !== false,
        session_state: nextState,
      },
      { correlationId },
    );

    const bundle = formatRecommendationBundle(pyRec, eligibilityService, {
      direction: nextState.progression_direction,
      sessionId: String(session._id),
      stateRevision: nextState.state_revision,
    });

    const updated = await VibeSession.findOneAndUpdate(
      { _id: sessionId, userId, stateRevision: expectedRev },
      {
        $set: {
          ...sessionFieldsFromEngineState(nextState),
          customTargetValence: body.customTargetValence ?? undefined,
          customTargetArousal: body.customTargetArousal ?? undefined,
          recommendedRecordingIds: (bundle?.queueTracks || []).map((t) => t.id),
          engineVersions: bundle?.versions || session.engineVersions,
          lastRecommendationRequestId: bundle?.requestId || null,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .populate(['seedTrackId', 'currentTrackId'])
      .lean();

    if (!updated) {
      throw new ApiError(
        409,
        'STATE_REVISION_CONFLICT',
        'Session changed during mode switch; reload and try again.',
      );
    }

    return {
      supported: true,
      session: serializeSession(updated),
      recommendations: bundle,
      queueTracks: bundle?.queueTracks || [],
    };
  }

  async function reseedSession(
    userId,
    sessionId,
    body,
    { correlationId } = {},
  ) {
    const session = await requireOwnedSession(userId, sessionId);
    const seedTrack = await resolveSeedTrack(body, { correlationId });
    const identity = await identityService.resolveIdentity(seedTrack, {
      correlationId,
    });

    if (identity.mappingStatus !== 'verified') {
      throw new ApiError(
        422,
        'UNSUPPORTED_SEED_RECORDING',
        identity.reason || 'Selected track is not supported as a session seed.',
      );
    }

    const expectedRev =
      body.expectedStateRevision !== undefined
        ? body.expectedStateRevision
        : session.stateRevision;
    if (session.stateRevision !== expectedRev) {
      throw new ApiError(
        409,
        'STATE_REVISION_CONFLICT',
        'Session state changed concurrently; reload and retry.',
      );
    }

    const mode = body.mode || session.recommendationMode || 'stay';
    const researchId = identity.researchRecordingId;
    const eventId = body.eventId || `reseed-${randomUUID()}`;

    let nextState;
    if (session.isSupportedSeed && session.engineStateSnapshot) {
      nextState = await engineClient.reseedSession(
        {
          session_state: session.engineStateSnapshot,
          event_id: eventId,
          expected_state_revision: expectedRev,
          seed_recording_id: researchId,
          new_mode: mode,
          new_direction:
            mode === 'deeper'
              ? body.progressionDirection ||
                session.progressionDirection ||
                'acoustic_immersion'
              : null,
          new_strength:
            body.progressionStrength ||
            session.progressionStrength ||
            'moderate',
          custom_target_valence: body.customTargetValence ?? null,
          custom_target_arousal: body.customTargetArousal ?? null,
        },
        { correlationId },
      );
    } else {
      nextState = await engineClient.initializeSession(
        {
          seed_recording_id: researchId,
          mode,
          progression_direction:
            mode === 'deeper'
              ? body.progressionDirection || 'acoustic_immersion'
              : null,
          progression_strength: body.progressionStrength || 'moderate',
          session_id: String(session._id),
          selected_mood: session.selectedMood ?? null,
        },
        { correlationId },
      );
      nextState = { ...nextState, state_revision: expectedRev + 1 };
    }

    const pyRec = await engineClient.queryRecommendations(
      {
        session_id: String(session._id),
        mode: nextState.selected_mode,
        seed_recording_id: researchId,
        progression_direction: nextState.progression_direction,
        progression_strength: nextState.progression_strength,
        requested_top_k: body.requestedTopK ?? 10,
        planning_horizon: body.planningHorizon ?? 3,
        planner: body.planner || 'greedy',
        playable_only: body.playableOnly !== false,
        session_state: nextState,
      },
      { correlationId },
    );

    const bundle = formatRecommendationBundle(pyRec, eligibilityService, {
      direction: nextState.progression_direction,
      sessionId: String(session._id),
      stateRevision: nextState.state_revision,
    });

    const updated = await VibeSession.findOneAndUpdate(
      { _id: sessionId, userId, stateRevision: expectedRev },
      {
        $set: {
          seedTrackId: seedTrack._id,
          currentTrackId: seedTrack._id,
          seedRecordingId: researchId,
          isSupportedSeed: true,
          unsupportedReason: null,
          ...sessionFieldsFromEngineState(nextState),
          recommendedRecordingIds: (bundle?.queueTracks || []).map((t) => t.id),
          engineVersions: bundle?.versions || session.engineVersions,
          lastRecommendationRequestId: bundle?.requestId || null,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .populate(['seedTrackId', 'currentTrackId'])
      .lean();

    if (!updated) {
      throw new ApiError(
        409,
        'STATE_REVISION_CONFLICT',
        'Session changed during reseed; reload and try again.',
      );
    }

    return {
      supported: true,
      session: serializeSession(updated),
      recommendations: bundle,
      queueTracks: bundle?.queueTracks || [],
    };
  }

  async function processPlaybackEvent(
    userId,
    sessionId,
    body,
    { correlationId } = {},
  ) {
    const session = await requireOwnedSession(userId, sessionId);

    const existingReceipt = await SessionEventReceipt.findOne({
      sessionId,
      eventId: body.eventId,
    }).lean();
    if (existingReceipt) {
      return {
        idempotentReplay: true,
        progressionAdvanced: Boolean(existingReceipt.progressionAdvanced),
        eventOutcome: existingReceipt.eventOutcome || 'idempotent_replay',
        session: serializeSession(session),
      };
    }

    let resolvedTrack = null;
    if (body.trackId && mongoose.Types.ObjectId.isValid(body.trackId)) {
      resolvedTrack = await Track.findById(body.trackId);
    } else if (body.recordingId) {
      const entry = await eligibilityService.getEntryById(body.recordingId, {
        correlationId,
      });
      if (entry) {
        resolvedTrack =
          await eligibilityService.materializeResearchTrack(entry);
      }
    }

    const playbackEventTypes = [
      'play',
      'pause',
      'resume',
      'skip',
      'complete',
      'fail',
    ];
    const shouldLogListeningEvent = Boolean(
      resolvedTrack && playbackEventTypes.includes(body.eventType),
    );
    const listeningSource = resolvedTrack
      ? resolvedTrack.sourceProvider === 'research-audio'
        ? 'research-audio-player'
        : resolvedTrack.sourceProvider === 'youtube'
          ? 'youtube-iframe-player'
          : 'html5-audio-player'
      : null;

    const effectiveDur =
      body.durationSeconds ?? resolvedTrack?.durationSeconds ?? 45;
    const completionEval = evaluateQualifyingCompletion({
      listenedDurationSeconds: body.listenedDurationSeconds ?? 0,
      durationSeconds: effectiveDur,
      policy: completionPolicy,
    });
    const clientEventId = body.clientEventId || body.eventId;

    await ensureTransactionCollections();

    const buildListeningInsertDoc = ({
      stateRevision,
      progressionAdvanced,
      eventOutcome,
    }) => ({
      userId,
      trackId: resolvedTrack._id,
      sessionId: session._id,
      eventType: body.eventType,
      playbackPositionSeconds: body.playbackPositionSeconds ?? 0,
      listenedDurationSeconds: completionEval.observedListenedSeconds,
      durationSeconds:
        body.durationSeconds ?? resolvedTrack.durationSeconds ?? undefined,
      completionRatio:
        body.durationSeconds || resolvedTrack.durationSeconds
          ? completionEval.observedRatio
          : undefined,
      source: listeningSource,
      playbackInstanceId:
        body.playbackInstanceId || body.playbackOccurrenceId || undefined,
      playbackOccurrenceId: body.playbackOccurrenceId || undefined,
      recommendationRequestId: body.recommendationRequestId || undefined,
      sessionStateRevision: stateRevision,
      progressionAdvanced,
      eventOutcome,
      occurredAt: body.occurredAt || new Date(),
      clientEventId,
    });

    // Unsupported session or non-mutating transport telemetry (pause / resume / fail)
    if (
      !session.isSupportedSeed ||
      !session.engineStateSnapshot ||
      ['pause', 'resume', 'fail'].includes(body.eventType)
    ) {
      const outcome = !session.isSupportedSeed
        ? 'unsupported_session_logged'
        : `transport_${body.eventType}_logged`;
      return mongoose.connection.transaction(async (tx) => {
        const txReceipt = await SessionEventReceipt.findOne({
          sessionId,
          eventId: body.eventId,
        })
          .session(tx)
          .lean();
        if (txReceipt) {
          const latestSession = await VibeSession.findOne({
            _id: sessionId,
            userId,
          })
            .session(tx)
            .lean();
          return {
            idempotentReplay: true,
            progressionAdvanced: Boolean(txReceipt.progressionAdvanced),
            eventOutcome: txReceipt.eventOutcome || 'idempotent_replay',
            session: serializeSession(latestSession || session),
          };
        }

        if (shouldLogListeningEvent) {
          await ListeningEvent.findOneAndUpdate(
            { userId, clientEventId },
            {
              $setOnInsert: buildListeningInsertDoc({
                stateRevision: session.stateRevision,
                progressionAdvanced: false,
                eventOutcome: outcome,
              }),
            },
            {
              upsert: true,
              returnDocument: 'after',
              runValidators: true,
              session: tx,
            },
          );
        }

        await SessionEventReceipt.create(
          [
            {
              sessionId,
              userId,
              eventId: body.eventId,
              eventType: body.eventType,
              playbackOccurrenceId: body.playbackOccurrenceId || undefined,
              recordingId: body.recordingId || undefined,
              progressionAdvanced: false,
              resultingStateRevision: session.stateRevision,
              eventOutcome: outcome,
            },
          ],
          { session: tx },
        );

        return {
          idempotentReplay: false,
          progressionAdvanced: false,
          eventOutcome: outcome,
          session: serializeSession(session),
        };
      });
    }

    const recId =
      body.recordingId ||
      resolvedTrack?.researchRecordingId ||
      resolvedTrack?.externalId ||
      session.currentRecordingId;
    const expectedRev =
      body.expectedStateRevision !== undefined
        ? body.expectedStateRevision
        : session.stateRevision;
    if (session.stateRevision !== expectedRev) {
      throw new ApiError(
        409,
        'STATE_REVISION_CONFLICT',
        'Session state revision is stale; reload before sending playback events.',
      );
    }

    const occId = body.playbackOccurrenceId || null;
    const alreadyAdvancedOcc = Boolean(
      occId && (session.advancedOccurrenceIds || []).includes(occId),
    );
    const qualifies =
      body.eventType === 'complete' &&
      body.advanceProgression !== false &&
      !alreadyAdvancedOcc &&
      completionEval.qualified;

    const pythonEventTypeMap = {
      play: 'simulated_playback_started',
      complete: 'simulated_playback_completed',
      skip: 'skip',
      queue_recommendation: 'queue_recommendation',
      accept_recommendation: 'accept_recommendation',
    };
    const pyEventType = pythonEventTypeMap[body.eventType];
    if (!pyEventType) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Unsupported session event');
    }

    // Only qualifying playback completion advances Go Deeper progression!
    const shouldAdvanceProgression =
      body.eventType === 'complete' ? qualifies : false;

    const prevSteps = session.progressionStepCount ?? 0;
    const prevAdvCount = (session.advancedOccurrenceIds || []).length;

    const nextState = await engineClient.advanceSession(
      {
        session_state: session.engineStateSnapshot,
        event: {
          event_id: body.eventId,
          session_id: String(session._id),
          expected_state_revision: expectedRev,
          event_type: pyEventType,
          recording_id: recId,
          playback_occurrence_id: occId,
          is_explicit_replay: Boolean(body.isExplicitReplay),
          advance_progression: shouldAdvanceProgression,
          simulated: false,
        },
      },
      { correlationId },
    );

    const didAdvance =
      (nextState.progression_step_count ?? 0) > prevSteps ||
      (nextState.advanced_occurrence_ids || []).length > prevAdvCount;

    const eventOutcome =
      body.eventType === 'complete'
        ? didAdvance
          ? 'qualifying_completion_advanced'
          : alreadyAdvancedOcc
            ? 'duplicate_occurrence_not_advanced'
            : 'non_qualifying_completion_held'
        : `${body.eventType}_recorded`;

    try {
      return await mongoose.connection.transaction(async (tx) => {
        const txReceipt = await SessionEventReceipt.findOne({
          sessionId,
          eventId: body.eventId,
        })
          .session(tx)
          .lean();
        if (txReceipt) {
          const latestSession = await VibeSession.findOne({
            _id: sessionId,
            userId,
          })
            .session(tx)
            .lean();
          return {
            idempotentReplay: true,
            progressionAdvanced: Boolean(txReceipt.progressionAdvanced),
            eventOutcome: txReceipt.eventOutcome || 'idempotent_replay',
            session: serializeSession(latestSession || session),
          };
        }

        const updated = await VibeSession.findOneAndUpdate(
          { _id: sessionId, userId, stateRevision: expectedRev },
          {
            $set: {
              ...sessionFieldsFromEngineState(nextState),
              ...(resolvedTrack?._id
                ? { currentTrackId: resolvedTrack._id }
                : {}),
            },
            $inc: { __v: 1 },
          },
          { returnDocument: 'after', runValidators: true, session: tx },
        ).lean();

        if (!updated) {
          throw new ApiError(
            409,
            'STATE_REVISION_CONFLICT',
            'Session changed concurrently during playback event persistence.',
          );
        }

        if (shouldLogListeningEvent) {
          await ListeningEvent.findOneAndUpdate(
            { userId, clientEventId },
            {
              $setOnInsert: buildListeningInsertDoc({
                stateRevision: nextState.state_revision,
                progressionAdvanced: didAdvance,
                eventOutcome,
              }),
            },
            {
              upsert: true,
              returnDocument: 'after',
              runValidators: true,
              session: tx,
            },
          );
        }

        await SessionEventReceipt.create(
          [
            {
              sessionId,
              userId,
              eventId: body.eventId,
              eventType: body.eventType,
              playbackOccurrenceId: occId || undefined,
              recordingId: recId || undefined,
              progressionAdvanced: didAdvance,
              resultingStateRevision: nextState.state_revision,
              eventOutcome,
            },
          ],
          { session: tx },
        );

        return {
          idempotentReplay: false,
          progressionAdvanced: didAdvance,
          eventOutcome,
          session: serializeSession(updated),
        };
      });
    } catch (err) {
      const isWriteConflict =
        err?.code === 112 ||
        (typeof err?.hasErrorLabel === 'function' &&
          err.hasErrorLabel('TransientTransactionError'));
      if (isWriteConflict) {
        const committed = await SessionEventReceipt.findOne({
          sessionId,
          eventId: body.eventId,
        }).lean();
        if (committed) {
          const latestSession = await VibeSession.findOne({
            _id: sessionId,
            userId,
          }).lean();
          return {
            idempotentReplay: true,
            progressionAdvanced: Boolean(committed.progressionAdvanced),
            eventOutcome: committed.eventOutcome || 'idempotent_replay',
            session: serializeSession(latestSession || session),
          };
        }
        throw new ApiError(
          409,
          'STATE_REVISION_CONFLICT',
          'Session changed concurrently during playback event persistence.',
        );
      }
      if (err?.code === 11000) {
        const committed = await SessionEventReceipt.findOne({
          sessionId,
          eventId: body.eventId,
        }).lean();
        if (committed) {
          const latestSession = await VibeSession.findOne({
            _id: sessionId,
            userId,
          }).lean();
          return {
            idempotentReplay: true,
            progressionAdvanced: Boolean(committed.progressionAdvanced),
            eventOutcome: committed.eventOutcome || 'idempotent_replay',
            session: serializeSession(latestSession || session),
          };
        }
        throw new ApiError(
          409,
          'STATE_REVISION_CONFLICT',
          'Duplicate playback event or occurrence conflict.',
        );
      }
      throw err;
    }
  }

  async function previewRecommendations(body, { correlationId } = {}) {
    const seedId = body.seedRecordingId;
    const entry = await eligibilityService.getEntryById(seedId, {
      correlationId,
    });
    if (!entry) {
      return {
        supported: false,
        reason:
          'This track is not in the indexed VYBE research corpus. Choose a supported track to preview live recommendations.',
        recommendations: null,
        queueTracks: [],
      };
    }

    const mode = body.mode || 'stay';
    const pyRec = await engineClient.queryRecommendations(
      {
        mode,
        seed_recording_id: seedId,
        current_recording_id: body.currentRecordingId || seedId,
        progression_direction:
          mode === 'deeper'
            ? body.progressionDirection || 'acoustic_immersion'
            : null,
        progression_strength: body.progressionStrength || 'moderate',
        custom_target_valence: body.customTargetValence ?? null,
        custom_target_arousal: body.customTargetArousal ?? null,
        requested_top_k: body.requestedTopK ?? 10,
        planning_horizon: body.planningHorizon ?? 3,
        planner: body.planner || 'greedy',
        excluded_recording_ids: body.excludeRecordingIds || [],
        accepted_recording_history: body.acceptedRecordingHistory || [seedId],
        playable_only: body.playableOnly !== false,
      },
      { correlationId },
    );

    const bundle = formatRecommendationBundle(pyRec, eligibilityService, {
      direction:
        mode === 'deeper'
          ? body.progressionDirection || 'acoustic_immersion'
          : null,
      sessionId: pyRec?.recommendation?.session_id || 'guest-preview',
      stateRevision: 0,
    });

    return {
      supported: true,
      seedTrack: eligibilityService.toClientTrack(entry),
      recommendations: bundle,
      queueTracks: bundle?.queueTracks || [],
    };
  }

  return {
    startSession,
    getSessionState,
    queryRecommendations,
    changeMode,
    reseedSession,
    processPlaybackEvent,
    previewRecommendations,
  };
}
