import { INTELLIGENCE_LEVELS } from './musicIntelligence.service.js';
import {
  LEVEL2_CORE_GROUPS,
  evaluateLevel2ModeSupport,
  rankLevel2StayInVibe,
} from './level2PartialScorer.service.js';
import {
  evaluateLevel3ModeSupport,
  filterAndCategorizeTags,
  rankLevel3StayInVibe,
} from './level3MetadataEngine.service.js';

const METHOD_BY_LEVEL = {
  [INTELLIGENCE_LEVELS.FULL_ACOUSTIC]: 'vybe_full_acoustic_v1',
  [INTELLIGENCE_LEVELS.PARTIAL_FEATURES]:
    'vybe_level2_partial_acousticbrainz_v1',
  [INTELLIGENCE_LEVELS.METADATA]: 'vybe_level3_metadata_lastfm_v1',
  [INTELLIGENCE_LEVELS.UNSUPPORTED]: 'unsupported',
};

function makeUnsupportedResponse({
  canonicalRecordingId = null,
  intelligenceLevel = INTELLIGENCE_LEVELS.UNSUPPORTED,
  recommendationMethod = 'unsupported',
  identityVerificationStatus = 'UNVERIFIED',
  playbackEligibility = 'unavailable',
  providerProvenance = {},
  catalogVersion = null,
  sessionRevision = null,
  fallbackReason,
  message,
  evidenceGroupsUsed = [],
  missingEvidenceGroups = [
    'vybe_212_acoustic',
    'vybe_pca_32',
    'vybe_static_va',
    'vybe_transition_boundaries',
  ],
  supportedModes = [],
  supportedProgressionDirections = [],
  candidateFunnel = null,
  evidenceCoverage = 0,
}) {
  return {
    canonicalRecordingId,
    intelligenceLevel,
    recommendationMethod,
    evidenceGroupsUsed,
    evidenceCoverage,
    missingEvidenceGroups,
    supportedModes,
    supportedProgressionDirections,
    identityVerificationStatus,
    recommendationMethodLabel:
      intelligenceLevel === INTELLIGENCE_LEVELS.METADATA
        ? 'Recommendations based on music metadata'
        : intelligenceLevel === INTELLIGENCE_LEVELS.PARTIAL_FEATURES
          ? 'Recommendations based on limited musical features'
          : 'Musical recommendations unavailable for this recording',
    explanations: [message],
    playbackEligibility,
    providerProvenance,
    catalogVersion,
    sessionRevision,
    fallbackReason,
    candidateFunnel,
    rankedCandidates: [],
  };
}

/**
 * Routes recommendation requests strictly according to verified canonical identity,
 * legally permitted musical evidence (Levels 1–4), and session method locking.
 * Never mixes uncalibrated scores across intelligence levels or invents missing metrics.
 */
export function createRecommendationRouterService({
  engineClient,
  musicIntelligenceService,
  musicbrainzAdapter,
  acousticBrainzAdapter,
  lastFmAdapter,
  playbackMapper,
  level2CatalogCandidates = null,
} = {}) {
  async function discoverLevel2Candidates({
    seedIdentity,
    seedTitle,
    seedArtists,
  }) {
    // Allow deterministic injection for isolated unit tests; live queries use MusicBrainz multi-source discovery
    if (Array.isArray(level2CatalogCandidates)) {
      return {
        rawDiscovered: level2CatalogCandidates,
        discoverySource: 'injected_development_cohort',
      };
    }
    if (!musicbrainzAdapter?.isConfigured?.()) {
      return { rawDiscovered: [], discoverySource: 'musicbrainz_unavailable' };
    }

    const seedMbid = seedIdentity.identifiers?.mbid || null;
    const seenMbids = new Set([seedMbid].filter(Boolean));
    const seedNormTitle = String(seedTitle || '')
      .trim()
      .toLowerCase();
    const discovered = [];
    const pushRows = (rows) => {
      for (const r of rows || []) {
        if (!r?.mbid || seenMbids.has(r.mbid)) continue;
        if (
          seedNormTitle &&
          String(r.title || '')
            .trim()
            .toLowerCase() === seedNormTitle
        ) {
          continue;
        }
        seenMbids.add(r.mbid);
        discovered.push(r);
        if (discovered.length >= 50) break;
      }
    };

    // 1. Browse companion recordings on seed releases + credited artists/composers
    if (seedMbid && typeof musicbrainzAdapter.lookupByMbid === 'function') {
      const fullSeed = await musicbrainzAdapter
        .lookupByMbid(seedMbid)
        .catch(() => null);
      if (fullSeed) {
        if (typeof musicbrainzAdapter.getReleaseRecordings === 'function') {
          for (const rel of (fullSeed.releaseIds || []).slice(0, 2)) {
            if (discovered.length >= 50) break;
            const relRows = await musicbrainzAdapter
              .getReleaseRecordings(rel.id)
              .catch(() => []);
            pushRows(relRows);
          }
        }
        if (typeof musicbrainzAdapter.browseArtistRecordings === 'function') {
          for (const art of (fullSeed.artistIds || []).slice(0, 2)) {
            if (discovered.length >= 50) break;
            const artRows = await musicbrainzAdapter
              .browseArtistRecordings(art.id, { limit: 40 })
              .catch(() => []);
            pushRows(artRows);
          }
        }
      }
    }

    // 2. Fallback to bounded search when release/artist browse yields too few items
    if (discovered.length < 10) {
      const queries = [];
      const artistList = Array.isArray(seedArtists) ? seedArtists : [];
      for (const a of artistList.slice(0, 2)) {
        const clean = String(a || '').trim();
        if (clean) queries.push({ title: '', artist: clean, limit: 10 });
      }
      if (seedTitle) {
        queries.push({ title: seedTitle, artist: '', limit: 8 });
      }
      for (const q of queries) {
        if (discovered.length >= 50) break;
        const rows = await musicbrainzAdapter
          .searchRecordings({
            title: q.title,
            artist: q.artist,
            limit: q.limit,
          })
          .catch(() => []);
        pushRows(rows);
      }
    }

    return {
      rawDiscovered: discovered,
      discoverySource: 'musicbrainz_live_v2',
    };
  }

  async function routeRecommendationRequest(input, { correlationId } = {}) {
    const mode = input.mode || 'stay';
    const direction = input.progressionDirection || 'acoustic_immersion';
    const topK = Number(input.requestedTopK) || 10;
    const playableOnly = input.playableOnly !== false;

    // 1. Resolve canonical identity & highest legally permitted intelligence level
    const intel = await musicIntelligenceService.resolveIntelligence(
      {
        provider: input.provider || 'youtube',
        sourceProvider: input.provider || 'youtube',
        externalId: input.externalId || input.recordingId || null,
        recordingId: input.recordingId || null,
        title: input.title || '',
        artists: input.artists || [],
        channelTitle: input.channelTitle || '',
        durationSeconds: input.durationSeconds ?? null,
        isrc: input.isrc || null,
        mbid: input.mbid || null,
      },
      {
        allowExternalLookup: input.allowExternalLookup !== false,
        correlationId,
      },
    );

    const activeLevel = intel.intelligenceLevel;
    const lockedLevel = input.lockedIntelligenceLevel || null;

    // Enforce session consistency lock: do not silently jump intelligence levels mid-session
    if (
      lockedLevel &&
      lockedLevel !== activeLevel &&
      !input.allowMethodSwitch
    ) {
      return makeUnsupportedResponse({
        canonicalRecordingId: intel.canonicalRecordingId,
        intelligenceLevel: lockedLevel,
        recommendationMethod: METHOD_BY_LEVEL[lockedLevel] || 'unsupported',
        identityVerificationStatus: intel.identityVerificationStatus,
        playbackEligibility: intel.playbackEligibility,
        providerProvenance: intel.evidenceProvenance || {},
        sessionRevision: input.sessionRevision ?? null,
        fallbackReason: 'SESSION_METHOD_LOCKED',
        message: `Session method locked to ${lockedLevel}; resolved evidence level ${activeLevel} requires explicit session transition.`,
      });
    }

    // 2. LEVEL 1 — Full VYBE Acoustic Intelligence (immutable baseline + dynamic partition)
    if (activeLevel === INTELLIGENCE_LEVELS.FULL_ACOUSTIC) {
      const seedRid =
        intel.providerMappings?.researchRecordingId ||
        input.recordingId ||
        input.externalId;

      try {
        const pyRes = await engineClient.queryRecommendations(
          {
            mode,
            seed_recording_id: seedRid,
            current_recording_id: input.currentRecordingId || seedRid,
            anchor_recording_id: input.anchorRecordingId || seedRid,
            progression_direction: mode === 'deeper' ? direction : undefined,
            progression_strength: input.progressionStrength || 'moderate',
            requested_top_k: topK,
            planning_horizon: Number(input.planningHorizon ?? 3),
            planner: input.planner || 'greedy',
            excluded_recording_ids: input.excludedRecordingIds || [],
            accepted_recording_history: input.acceptedRecordingHistory || [],
            playable_only: playableOnly,
            include_sequence: Boolean(input.includeSequence),
          },
          { correlationId },
        );
        const rec = pyRes.recommendation;
        const catalogMap = pyRes.candidate_catalog || {};
        const candidates = (rec.ranked_candidates || []).map((c) => {
          const entry = catalogMap[c.recording_id];
          return {
            rank: c.rank,
            canonicalRecordingId: c.recording_id,
            recordingId: c.recording_id,
            title:
              entry?.title || c.candidate_metadata?.title || c.recording_id,
            artists: entry?.artists || c.candidate_metadata?.artists || [],
            modeCompatibilityScore: c.mode_compatibility_score,
            acousticCompatibility: c.acoustic_compatibility,
            emotionalCompatibility: c.emotional_compatibility,
            transitionCompatibility: c.transition_compatibility,
            predictedValence: entry?.predicted_valence ?? null,
            predictedArousal: entry?.predicted_arousal ?? null,
            reliabilityTier: entry?.reliability_tier || null,
            oodWarning: Boolean(entry?.ood_warning),
            explanationCodes: c.explanation_codes || [],
            humanReadableExplanation: c.human_readable_explanation,
            playback: entry
              ? {
                  playbackEligible: entry.playback_eligibility === 'playable',
                  provider: 'research-audio',
                  engine: 'html5-audio',
                  externalId: entry.research_track_id,
                  streamUrl: `/api/v1/recommendations/audio/${encodeURIComponent(entry.research_track_id)}`,
                }
              : null,
          };
        });

        const info = await engineClient
          .getEngineInfo({ correlationId })
          .catch(() => null);

        return {
          canonicalRecordingId: intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.FULL_ACOUSTIC,
          recommendationMethod:
            METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.FULL_ACOUSTIC],
          evidenceGroupsUsed: intel.availableFeatureGroups,
          evidenceCoverage: 1.0,
          missingEvidenceGroups: [],
          supportedModes: ['stay', 'deeper'],
          supportedProgressionDirections: [
            'acoustic_immersion',
            'calmer',
            'energetic',
            'uplifting',
            'reflective',
            'custom_target',
          ],
          identityVerificationStatus: intel.identityVerificationStatus,
          recommendationMethodLabel:
            rec.fallback_status && rec.fallback_status !== 'none'
              ? `Full acoustic analysis with OOD uncertainty fallback (${rec.fallback_status})`
              : 'Full VYBE 212-dim acoustic and emotional intelligence',
          explanations: [
            `Evaluated against VYBE ${info?.corpus_size ?? 2807}-recording catalog (${rec.fallback_status || 'standard'}).`,
          ],
          playbackEligibility: intel.playbackEligibility,
          providerProvenance: {
            source: 'vybe_python_engine',
            algorithmVersion: rec.algorithm_version,
            featureVersion: rec.feature_version,
            emotionModelVersion: rec.emotion_model_version,
            fallbackStatus: rec.fallback_status,
          },
          catalogVersion: info?.catalog_version || 'baseline_v1',
          sessionRevision: input.sessionRevision ?? rec.state_revision ?? 0,
          fallbackReason:
            rec.fallback_status && rec.fallback_status !== 'none'
              ? rec.fallback_reason || rec.fallback_status
              : null,
          candidateFunnel: {
            totalEvaluated: info?.playable_count ?? candidates.length,
            returnedCount: candidates.length,
          },
          rankedCandidates: candidates,
        };
      } catch (err) {
        return makeUnsupportedResponse({
          canonicalRecordingId: intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.FULL_ACOUSTIC,
          recommendationMethod:
            METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.FULL_ACOUSTIC],
          identityVerificationStatus: intel.identityVerificationStatus,
          playbackEligibility: intel.playbackEligibility,
          providerProvenance: { error: err?.message },
          fallbackReason: 'PROVIDER_SERVICE_UNAVAILABLE',
          message:
            err?.message ||
            'Python recommendation engine temporarily unavailable.',
        });
      }
    }

    // 3. LEVEL 2 — AcousticBrainz CC0 Partial-Feature Scoring
    if (activeLevel === INTELLIGENCE_LEVELS.PARTIAL_FEATURES) {
      const seedFeat = intel.partialFeatures;
      const modeCheck = evaluateLevel2ModeSupport(seedFeat, mode);
      if (!modeCheck.supported) {
        return makeUnsupportedResponse({
          canonicalRecordingId: intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
          recommendationMethod:
            METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.PARTIAL_FEATURES],
          identityVerificationStatus: intel.identityVerificationStatus,
          playbackEligibility: intel.playbackEligibility,
          providerProvenance: intel.evidenceProvenance,
          evidenceGroupsUsed: modeCheck.availableGroups,
          evidenceCoverage: modeCheck.evidenceCoverage,
          missingEvidenceGroups: [
            ...LEVEL2_CORE_GROUPS.filter(
              (g) => !modeCheck.availableGroups.includes(g),
            ),
            'vybe_212_acoustic',
            'vybe_static_va',
          ],
          supportedModes: modeCheck.supportedModes,
          supportedProgressionDirections:
            modeCheck.supportedProgressionDirections,
          fallbackReason: modeCheck.reasonCode,
          message: modeCheck.message,
        });
      }

      const { rawDiscovered, discoverySource } = await discoverLevel2Candidates(
        {
          seedIdentity: { identifiers: intel.providerMappings },
          seedTitle: intel.title || input.title,
          seedArtists:
            intel.artists?.length > 0 ? intel.artists : input.artists || [],
        },
      );

      const unhydratedMbids = rawDiscovered
        .filter((r) => r.mbid && !r.partialFeatures)
        .map((r) => r.mbid);
      const bulkMap =
        unhydratedMbids.length > 0 &&
        typeof acousticBrainzAdapter?.fetchDescriptorsBulk === 'function'
          ? await acousticBrainzAdapter
              .fetchDescriptorsBulk(unhydratedMbids)
              .catch(() => new Map())
          : new Map();

      let identityVerifiedCount = 0;
      let featuresCompatibleCount = 0;
      const hydrated = [];

      for (const raw of rawDiscovered) {
        const mbid = raw.mbid;
        if (!mbid) continue;
        identityVerifiedCount += 1;
        const pf =
          raw.partialFeatures ||
          bulkMap.get(String(mbid).toLowerCase()) ||
          (typeof acousticBrainzAdapter?.fetchDescriptorsBulk !== 'function'
            ? await acousticBrainzAdapter
                ?.fetchDescriptorsByMbid?.(mbid)
                .catch(() => null)
            : null);
        if (!pf) continue;
        featuresCompatibleCount += 1;
        hydrated.push({
          canonicalRecordingId: `mbid:${mbid.toLowerCase()}`,
          mbid: mbid.toLowerCase(),
          title: raw.title,
          artists: raw.artists || [],
          durationSeconds: raw.durationSeconds ?? null,
          partialFeatures: pf,
        });
      }

      const rankedOut = rankLevel2StayInVibe({
        anchorFeatures: seedFeat,
        currentFeatures: input.currentPartialFeatures || seedFeat,
        recentFeaturesList: input.recentPartialFeaturesList || [],
        candidates: hydrated,
        excludedIds: [
          intel.canonicalRecordingId,
          ...(intel.providerMappings?.mbid
            ? [`mbid:${intel.providerMappings.mbid}`]
            : []),
          ...(input.excludedRecordingIds || []),
        ],
        recentArtists: input.recentArtists || [],
        topK: topK * 2,
      });

      let playbackEligibleCount = 0;
      const finalCandidates = [];
      for (const item of rankedOut.candidates) {
        const pb = playbackMapper
          ? await playbackMapper.resolveCandidatePlayback(item, {
              correlationId,
            })
          : { playbackEligible: true, provider: 'unverified_disabled' };
        if (pb.playbackEligible) playbackEligibleCount += 1;
        if (playableOnly && !pb.playbackEligible) continue;
        finalCandidates.push({
          ...item,
          rank: finalCandidates.length + 1,
          acousticCompatibility: null,
          emotionalCompatibility: null,
          transitionCompatibility: null,
          predictedValence: null,
          predictedArousal: null,
          playback: pb,
        });
        if (finalCandidates.length >= topK) break;
      }

      const funnel = {
        discoveredCount: rawDiscovered.length,
        identityVerifiedCount,
        featuresCompatibleCount,
        scoredCount: rankedOut.funnelStats.scoredCount,
        rejectedInsufficientEvidence:
          rankedOut.funnelStats.rejectedInsufficientEvidence,
        playbackEligibleCount,
        returnedCount: finalCandidates.length,
      };

      // Section 4: if Level 2 finds 0 playable candidates and Last.fm is configured, try Level 3 before locking
      if (
        finalCandidates.length === 0 &&
        mode === 'stay' &&
        !lockedLevel &&
        lastFmAdapter?.isConfigured?.()
      ) {
        const lfmSeedEv = await lastFmAdapter
          .getTrackEvidence({
            track: intel.title || input.title,
            artist:
              (Array.isArray(intel.artists) && intel.artists[0]) ||
              (Array.isArray(input.artists) && input.artists[0]) ||
              '',
            mbid: intel.providerMappings?.mbid || input.mbid || '',
          })
          .catch(() => null);
        if (lfmSeedEv && evaluateLevel3ModeSupport(lfmSeedEv, mode).supported) {
          const l3 = await runLevel3MetadataRoute(
            {
              ...intel,
              metadataEvidence: lfmSeedEv,
              intelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
            },
            input,
            { mode, topK, playableOnly, correlationId },
          );
          if (l3.rankedCandidates?.length > 0) {
            return l3;
          }
        }
      }

      if (finalCandidates.length === 0) {
        return makeUnsupportedResponse({
          canonicalRecordingId: intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
          recommendationMethod:
            METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.PARTIAL_FEATURES],
          identityVerificationStatus: intel.identityVerificationStatus,
          playbackEligibility: intel.playbackEligibility,
          providerProvenance: {
            ...intel.evidenceProvenance,
            discoverySource,
          },
          evidenceGroupsUsed: modeCheck.availableGroups,
          evidenceCoverage: modeCheck.evidenceCoverage,
          missingEvidenceGroups: [
            ...LEVEL2_CORE_GROUPS.filter(
              (g) => !modeCheck.availableGroups.includes(g),
            ),
            'vybe_212_acoustic',
            'vybe_static_va',
          ],
          supportedModes: ['stay'],
          supportedProgressionDirections: [],
          candidateFunnel: funnel,
          fallbackReason:
            featuresCompatibleCount === 0
              ? 'MISSING_COMPATIBLE_FEATURES'
              : 'INSUFFICIENT_PLAYABLE_CANDIDATES',
          message:
            featuresCompatibleCount === 0
              ? 'No AcousticBrainz candidate recordings with >= 3 shared core feature groups were found.'
              : 'Compatible AcousticBrainz candidates lacked verified playable streams.',
        });
      }

      return {
        canonicalRecordingId: intel.canonicalRecordingId,
        intelligenceLevel: INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
        recommendationMethod:
          METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.PARTIAL_FEATURES],
        evidenceGroupsUsed: modeCheck.availableGroups,
        evidenceCoverage: modeCheck.evidenceCoverage,
        missingEvidenceGroups: [
          ...LEVEL2_CORE_GROUPS.filter(
            (g) => !modeCheck.availableGroups.includes(g),
          ),
          'vybe_212_acoustic',
          'vybe_pca_32',
          'vybe_static_va',
          'vybe_transition_boundaries',
        ],
        supportedModes: ['stay'],
        supportedProgressionDirections: [],
        identityVerificationStatus: intel.identityVerificationStatus,
        recommendationMethodLabel:
          'Recommendations based on limited musical features',
        explanations: [
          `Ranked ${finalCandidates.length} candidates using AcousticBrainz CC0 partial descriptors (${modeCheck.availableGroups.join(', ')}); Go Deeper progression disabled.`,
        ],
        playbackEligibility: intel.playbackEligibility,
        providerProvenance: {
          ...intel.evidenceProvenance,
          discoverySource,
          submissionIndex: seedFeat.submissionIndex ?? 0,
        },
        catalogVersion: null,
        sessionRevision: input.sessionRevision ?? 0,
        fallbackReason: null,
        candidateFunnel: funnel,
        rankedCandidates: finalCandidates,
      };
    }

    async function runLevel3MetadataRoute(
      l3Intel,
      reqInput,
      {
        mode: rMode,
        topK: rTopK,
        playableOnly: rPlayableOnly,
        correlationId: rCorrId,
      },
    ) {
      const seedEv = l3Intel.metadataEvidence;
      const modeCheck = evaluateLevel3ModeSupport(seedEv, rMode);
      if (!modeCheck.supported) {
        return makeUnsupportedResponse({
          canonicalRecordingId: l3Intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
          recommendationMethod: METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.METADATA],
          identityVerificationStatus: l3Intel.identityVerificationStatus,
          playbackEligibility: l3Intel.playbackEligibility,
          providerProvenance: l3Intel.evidenceProvenance,
          evidenceGroupsUsed: ['cultural_mood_tags', 'crowd_similarity'],
          supportedModes: modeCheck.supportedModes,
          supportedProgressionDirections: [],
          fallbackReason: modeCheck.reasonCode,
          message: modeCheck.message,
        });
      }

      const simRaw = Array.isArray(seedEv?.similarTracks)
        ? seedEv.similarTracks.slice(0, 10)
        : [];
      const enrichedCandidates = [];

      for (const s of simRaw) {
        let candTags = [];
        let trackInfo = null;
        if (lastFmAdapter?.isConfigured?.() && enrichedCandidates.length < 8) {
          const ev = await lastFmAdapter
            .getTrackEvidence({
              track: s.title,
              artist: s.artist,
              mbid: s.mbid,
            })
            .catch(() => null);
          if (ev) {
            candTags = ev.tags || [];
            trackInfo = ev.trackInfo || null;
          }
        }
        enrichedCandidates.push({
          canonicalRecordingId: s.mbid
            ? `mbid:${s.mbid.toLowerCase()}`
            : `lfm:${s.title.toLowerCase()}::${s.artist.toLowerCase()}`,
          mbid: s.mbid || null,
          title: s.title,
          artists: s.artist ? [s.artist] : [],
          durationSeconds: trackInfo?.durationSeconds ?? null,
          tags: candTags,
          matchScore: s.matchScore,
        });
      }

      const rankedOut = rankLevel3StayInVibe({
        anchorEvidence: seedEv,
        currentEvidence: reqInput.currentMetadataEvidence || seedEv,
        recentEvidenceList: reqInput.recentMetadataEvidenceList || [],
        candidates: enrichedCandidates,
        excludedIds: [
          l3Intel.canonicalRecordingId,
          ...(reqInput.excludedRecordingIds || []),
        ],
        recentArtists: reqInput.recentArtists || [],
        topK: rTopK * 2,
      });

      let playbackEligibleCount = 0;
      const finalCandidates = [];
      for (const item of rankedOut.candidates) {
        const pb = playbackMapper
          ? await playbackMapper.resolveCandidatePlayback(item, {
              correlationId: rCorrId,
            })
          : { playbackEligible: true, provider: 'unverified_disabled' };
        if (pb.playbackEligible) playbackEligibleCount += 1;
        if (rPlayableOnly && !pb.playbackEligible) continue;
        finalCandidates.push({
          ...item,
          rank: finalCandidates.length + 1,
          playback: pb,
        });
        if (finalCandidates.length >= rTopK) break;
      }

      const funnel = {
        discoveredCount: simRaw.length,
        identityVerifiedCount: simRaw.length,
        featuresCompatibleCount: rankedOut.funnelStats.scoredCount,
        playbackEligibleCount,
        returnedCount: finalCandidates.length,
      };

      if (finalCandidates.length === 0) {
        return makeUnsupportedResponse({
          canonicalRecordingId: l3Intel.canonicalRecordingId,
          intelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
          recommendationMethod: METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.METADATA],
          identityVerificationStatus: l3Intel.identityVerificationStatus,
          playbackEligibility: l3Intel.playbackEligibility,
          providerProvenance: l3Intel.evidenceProvenance,
          evidenceGroupsUsed: ['cultural_mood_tags', 'crowd_similarity'],
          supportedModes: ['stay'],
          supportedProgressionDirections: [],
          candidateFunnel: funnel,
          fallbackReason: 'INSUFFICIENT_PLAYABLE_CANDIDATES',
          message:
            'Metadata-based candidates could not be verified to an authorized playable source.',
        });
      }

      const filteredSeed = filterAndCategorizeTags(seedEv.tags || []);
      return {
        canonicalRecordingId: l3Intel.canonicalRecordingId,
        intelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
        recommendationMethod: METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.METADATA],
        evidenceGroupsUsed: [
          ...(filteredSeed.moodTags.length ? ['mood_tags'] : []),
          ...(filteredSeed.genreTags.length ? ['genre_tags'] : []),
          ...(filteredSeed.instrumentationTags.length
            ? ['instrumentation_tags']
            : []),
          ...(filteredSeed.eraTags.length ? ['era_tags'] : []),
          'crowd_similarity',
        ],
        evidenceCoverage: Number(
          Math.min(1, filteredSeed.allFilteredTags.length / 8).toFixed(3),
        ),
        missingEvidenceGroups: [
          'vybe_212_acoustic',
          'vybe_pca_32',
          'vybe_static_va',
          'vybe_transition_boundaries',
        ],
        supportedModes: ['stay'],
        supportedProgressionDirections: [],
        identityVerificationStatus: l3Intel.identityVerificationStatus,
        recommendationMethodLabel: 'Recommendations based on music metadata',
        explanations: [
          `Recommendations based on music metadata across ${finalCandidates.length} verified tracks; acoustic similarity and Go Deeper emotional progression disabled.`,
        ],
        playbackEligibility: l3Intel.playbackEligibility,
        providerProvenance: l3Intel.evidenceProvenance,
        catalogVersion: null,
        sessionRevision: reqInput.sessionRevision ?? 0,
        fallbackReason: null,
        candidateFunnel: funnel,
        rankedCandidates: finalCandidates,
      };
    }

    // 4. LEVEL 3 — Last.fm Permitted Metadata Fallback
    if (activeLevel === INTELLIGENCE_LEVELS.METADATA) {
      return runLevel3MetadataRoute(intel, input, {
        mode,
        topK,
        playableOnly,
        correlationId,
      });
    }

    // 5. LEVEL 4 — Structured Unsupported Reasons
    let reason = 'NO_PERMITTED_EVIDENCE';
    let msg =
      'Musical intelligence is unavailable for this recording; playback continues normally.';
    if (intel.resolutionStatus === 'identity_ambiguous') {
      reason = 'AMBIGUOUS_RECORDING_IDENTITY';
      msg =
        'Canonical recording identity is ambiguous across candidate releases; refusing unreliable guess.';
    } else if (intel.resolutionStatus === 'identity_unverified') {
      reason = 'UNKNOWN_RECORDING';
      msg = 'Recording identity could not be verified.';
    } else if (
      intel.resolutionStatus === 'identity_rejected_version_conflict'
    ) {
      reason = 'RESTRICTED_DATA_USAGE';
      msg =
        'Candidate version conflicted with recording type (cover/remix/live mismatch).';
    } else if (
      input.allowExternalLookup !== false &&
      lastFmAdapter &&
      !lastFmAdapter.isConfigured()
    ) {
      reason =
        intel.resolutionStatus === 'analysis_restricted_by_provider_tos'
          ? 'PROVIDER_CREDENTIALS_UNAVAILABLE'
          : 'MISSING_COMPATIBLE_FEATURES';
      msg =
        reason === 'PROVIDER_CREDENTIALS_UNAVAILABLE'
          ? 'External acoustic analysis prohibited by provider ToS and Last.fm metadata credentials (LASTFM_API_KEY) are not configured.'
          : msg;
    }

    return makeUnsupportedResponse({
      canonicalRecordingId: intel.canonicalRecordingId,
      intelligenceLevel: INTELLIGENCE_LEVELS.UNSUPPORTED,
      recommendationMethod: METHOD_BY_LEVEL[INTELLIGENCE_LEVELS.UNSUPPORTED],
      identityVerificationStatus: intel.identityVerificationStatus,
      playbackEligibility: intel.playbackEligibility,
      providerProvenance: intel.evidenceProvenance,
      fallbackReason: reason,
      message: msg,
    });
  }

  return {
    routeRecommendationRequest,
  };
}
