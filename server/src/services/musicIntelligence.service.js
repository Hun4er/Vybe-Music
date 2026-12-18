import mongoose from 'mongoose';
import {
  AudioAuthorizationRecord,
  MusicIntelligenceRecord,
} from '../models/index.js';
import { buildAuthorizationMatrix } from '../providers/providerContract.js';
import { classifyLicensePermissions } from './playbackEligibility.service.js';

export const INTELLIGENCE_LEVELS = {
  FULL_ACOUSTIC: 'LEVEL_1_FULL_ACOUSTIC',
  PARTIAL_FEATURES: 'LEVEL_2_PARTIAL_FEATURES',
  METADATA: 'LEVEL_3_METADATA',
  UNSUPPORTED: 'LEVEL_4_UNSUPPORTED',
};

const ALL_MISSING_VYBE_GROUPS = [
  'vybe_212_acoustic',
  'vybe_pca_32',
  'vybe_static_va',
  'vybe_transition_boundaries',
];

/**
 * Resolves the strongest legally permitted musical intelligence for any recording
 * across Levels 1–4 cleanly without fabricating AI scores or mixing incompatible scales.
 */
export function createMusicIntelligenceService({
  canonicalIdentityService,
  eligibilityService,
  acousticBrainzAdapter,
  lastFmAdapter,
  jamendoAdapter,
} = {}) {
  async function persistAuthorization({
    canonicalRecordingId,
    provider,
    externalId,
    licenseName,
    licenseUrl,
    attributionText,
    auth,
  }) {
    if (
      !canonicalRecordingId ||
      !provider ||
      !externalId ||
      mongoose.connection.readyState !== 1
    )
      return;
    try {
      await AudioAuthorizationRecord.findOneAndUpdate(
        { provider, externalId: String(externalId) },
        {
          $set: {
            canonicalRecordingId,
            licenseName: licenseName || null,
            licenseUrl: licenseUrl || null,
            attributionText: attributionText || null,
            permissions: auth.permissions,
            permissionBasis: auth.permissionBasis,
            failClosedReason: auth.failClosedReason || null,
            lastVerifiedAt: new Date(),
          },
        },
        { upsert: true, runValidators: true },
      );
    } catch {
      /* Preserve continuity when DB is offline in lightweight unit tests */
    }
  }

  async function persistIntelligenceRecord({
    canonicalRecordingId,
    record,
    persistMetadata = false,
  }) {
    if (!canonicalRecordingId || mongoose.connection.readyState !== 1) return;
    try {
      await MusicIntelligenceRecord.findOneAndUpdate(
        { canonicalRecordingId },
        {
          $set: {
            intelligenceLevel: record.intelligenceLevel,
            resolutionStatus: record.resolutionStatus,
            availableFeatureGroups: record.availableFeatureGroups,
            missingFeatureGroups: record.missingFeatureGroups,
            featureSchemaVersion: record.featureSchemaVersion,
            modelVersion: record.modelVersion,
            evidenceProvenance: record.evidenceProvenance,
            confidenceInformation: record.confidenceInformation,
            ...(record.partialFeatures
              ? { partialFeatures: record.partialFeatures }
              : {}),
            ...(persistMetadata && record.metadataEvidence
              ? {
                  metadataEvidence: record.metadataEvidence,
                  metadataExpiresAt: record.metadataEvidence.expiresAt
                    ? new Date(record.metadataEvidence.expiresAt)
                    : undefined,
                }
              : {}),
            lastVerifiedAt: new Date(),
          },
        },
        { upsert: true, runValidators: true },
      );
    } catch {
      /* Non-fatal if running without active DB */
    }
  }

  async function resolveIntelligence(
    trackLike,
    { allowExternalLookup = true, correlationId } = {},
  ) {
    const provider = String(
      trackLike?.sourceProvider || trackLike?.provider || 'unknown',
    );
    const externalId = trackLike?.externalId
      ? String(trackLike.externalId)
      : null;

    // Step 1: Canonical recording identity resolution
    const identity = await canonicalIdentityService.resolveCanonicalIdentity(
      trackLike,
      { allowExternalLookup, correlationId },
    );
    const canonicalId = identity.canonicalRecordingId;
    const researchId =
      identity.identifiers?.researchRecordingId ||
      (provider === 'research-audio' ? externalId : null);

    // Check Research Catalog Entry if mapped or native
    const researchEntry =
      researchId && eligibilityService
        ? await eligibilityService.getEntryById(researchId, { correlationId })
        : null;

    // Check Jamendo metadata if applicable for per-track CC license + audiodownload_allowed
    let jamendoMeta = null;
    if (
      provider === 'jamendo' &&
      externalId &&
      allowExternalLookup &&
      jamendoAdapter?.isConfigured()
    ) {
      jamendoMeta = await jamendoAdapter
        .getTrackMetadata(externalId)
        .catch(() => null);
    }

    const licenseInfo = researchEntry
      ? classifyLicensePermissions(
          researchEntry.license,
          researchEntry.dataset_id,
          {
            artists: researchEntry.artists,
            title: researchEntry.title,
            sourceUrl: researchEntry.source_url,
          },
        )
      : jamendoMeta?.licenseInfo || null;

    const auth = buildAuthorizationMatrix({
      provider: researchEntry ? 'research-audio' : provider,
      licenseInfo,
      playbackEligibility: researchEntry?.playback_eligibility || null,
      audiodownloadAllowed:
        jamendoMeta?.audiodownloadAllowed ??
        Boolean(trackLike?.audiodownloadAllowed),
    });

    await persistAuthorization({
      canonicalRecordingId: canonicalId,
      provider,
      externalId: externalId || canonicalId,
      licenseName: researchEntry?.license || jamendoMeta?.licenseName || null,
      licenseUrl: jamendoMeta?.licenseUrl || null,
      attributionText: licenseInfo?.attributionText || null,
      auth,
    });

    const basePayload = {
      canonicalRecordingId: canonicalId,
      title: identity.title || trackLike?.title || '',
      artists:
        Array.isArray(identity.artists) && identity.artists.length > 0
          ? identity.artists
          : Array.isArray(trackLike?.artists)
            ? trackLike.artists
            : [],
      providerMappings: identity.identifiers || {},
      identityVerificationStatus: identity.verificationStatus,
      mappingMethod: identity.mappingMethod,
      analysisPermission: auth.permissions.audioAnalysisAllowed,
      storagePermission: auth.permissions.featureStorageAllowed,
      permissions: auth.permissions,
      permissionBasis: auth.permissionBasis,
    };

    // Step 2: Existing Research Repository (or Verified Mapping into it) -> LEVEL_1_FULL_ACOUSTIC
    if (researchEntry && identity.verificationStatus === 'VERIFIED') {
      const result = {
        ...basePayload,
        intelligenceLevel: INTELLIGENCE_LEVELS.FULL_ACOUSTIC,
        availableFeatureGroups: [
          'dynamics',
          'rhythm',
          'spectral_timbral',
          'harmonic',
          'temporal',
          'vybe_pca_32',
          'vybe_static_va',
          'vybe_transition_boundaries',
        ],
        missingFeatureGroups: [],
        featureSchemaVersion: '1.0.0',
        modelVersion: 'static_hgb_212_v1',
        evidenceProvenance: {
          source: 'vybe_research_repository',
          datasetId: researchEntry.dataset_id,
          boundaryStatus: researchEntry.boundary_status,
        },
        playbackEligibility: researchEntry.playback_eligibility,
        confidenceInformation: {
          reliabilityTier: researchEntry.reliability_tier || 'moderate',
          oodWarning: Boolean(researchEntry.ood_warning),
          goDeeperSupported: true,
          userLabel: 'Full musical analysis available',
        },
        resolutionStatus: 'resolved_full_acoustic',
      };
      await persistIntelligenceRecord({
        canonicalRecordingId: canonicalId,
        record: result,
      });
      return result;
    }

    // Step 3: Cached Dynamic Level 1 Record (only when identity is VERIFIED)
    if (
      canonicalId &&
      identity.verificationStatus === 'VERIFIED' &&
      mongoose.connection.readyState === 1
    ) {
      try {
        const cachedIntel = await MusicIntelligenceRecord.findOne({
          canonicalRecordingId: canonicalId,
          intelligenceLevel: INTELLIGENCE_LEVELS.FULL_ACOUSTIC,
        }).lean();
        if (cachedIntel) {
          return {
            ...basePayload,
            intelligenceLevel: cachedIntel.intelligenceLevel,
            availableFeatureGroups: cachedIntel.availableFeatureGroups || [],
            missingFeatureGroups: cachedIntel.missingFeatureGroups || [],
            featureSchemaVersion: cachedIntel.featureSchemaVersion,
            modelVersion: cachedIntel.modelVersion,
            evidenceProvenance: cachedIntel.evidenceProvenance,
            playbackEligibility: auth.permissions.localPlaybackAllowed
              ? 'playable'
              : 'playback_restricted',
            confidenceInformation: cachedIntel.confidenceInformation || {
              goDeeperSupported: true,
              userLabel: 'Full musical analysis available',
            },
            resolutionStatus: cachedIntel.resolutionStatus,
          };
        }
      } catch {
        /* Ignore cache read failure */
      }
    }

    // Never reuse ambiguous or rejected recordings
    if (identity.verificationStatus === 'REJECTED') {
      return {
        ...basePayload,
        intelligenceLevel: INTELLIGENCE_LEVELS.UNSUPPORTED,
        availableFeatureGroups: [],
        missingFeatureGroups: ALL_MISSING_VYBE_GROUPS,
        featureSchemaVersion: null,
        modelVersion: null,
        evidenceProvenance: { reason: identity.evidenceSummary },
        playbackEligibility: auth.permissions.localPlaybackAllowed
          ? 'external_stream_only'
          : 'unavailable',
        confidenceInformation: {
          goDeeperSupported: false,
          userLabel: 'Musical analysis is not available for this recording yet',
        },
        resolutionStatus: 'identity_rejected_version_conflict',
      };
    }

    // Step 4: Authorized external/local audio awaiting on-demand extraction
    if (
      auth.permissions.audioAnalysisAllowed &&
      identity.verificationStatus === 'VERIFIED'
    ) {
      const pending = {
        ...basePayload,
        intelligenceLevel: INTELLIGENCE_LEVELS.UNSUPPORTED,
        availableFeatureGroups: [],
        missingFeatureGroups: ALL_MISSING_VYBE_GROUPS,
        featureSchemaVersion: null,
        modelVersion: null,
        evidenceProvenance: {
          source: provider,
          authorizedForOnDemandExtraction: true,
        },
        playbackEligibility: auth.permissions.localPlaybackAllowed
          ? 'playable'
          : 'unavailable',
        confidenceInformation: {
          goDeeperSupported: false,
          analysisPendingEligible: true,
          userLabel: 'Musical analysis is not available for this recording yet',
        },
        resolutionStatus: 'authorized_analysis_pending',
      };
      return pending;
    }

    // Step 5: Level 2 Partial Musical Intelligence (AcousticBrainz CC0 for VERIFIED MBIDs)
    const mbid = identity.identifiers?.mbid;
    if (
      mbid &&
      identity.verificationStatus === 'VERIFIED' &&
      allowExternalLookup &&
      acousticBrainzAdapter?.isConfigured()
    ) {
      const abFeat = await acousticBrainzAdapter
        .fetchDescriptorsByMbid(mbid)
        .catch(() => null);
      if (abFeat) {
        const result = {
          ...basePayload,
          intelligenceLevel: INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
          availableFeatureGroups:
            abFeat.availableCoreGroups?.length > 0
              ? abFeat.availableCoreGroups
              : ['tempo', 'key_scale', 'loudness', 'essentia_legacy_moods'],
          missingFeatureGroups: ALL_MISSING_VYBE_GROUPS,
          featureSchemaVersion: abFeat.schemaVersion || 'ab_partial_v1',
          modelVersion: null,
          partialFeatures: abFeat,
          evidenceProvenance: {
            source: 'acousticbrainz_essentia_legacy',
            license: 'CC0 1.0',
            mbid,
            note: 'Pre-2022 Essentia descriptors; NOT equivalent to VYBE 212-dim HGB predictions.',
          },
          playbackEligibility: auth.permissions.localPlaybackAllowed
            ? 'external_stream_only'
            : 'unavailable',
          confidenceInformation: {
            reliabilityTier: 'partial_external',
            goDeeperSupported: false,
            userLabel: 'Recommendations based on limited musical features',
          },
          resolutionStatus: 'resolved_partial_acousticbrainz',
        };
        await persistIntelligenceRecord({
          canonicalRecordingId: canonicalId,
          record: result,
        });
        return result;
      }
    }

    // Step 6: Level 3 Permitted Metadata Intelligence (Last.fm transient cache <= 50 MB)
    if (allowExternalLookup && lastFmAdapter?.isConfigured()) {
      const lfmEv = await lastFmAdapter
        .getTrackEvidence({
          track: identity.title || trackLike.title,
          artist: identity.artists?.[0] || trackLike.artists?.[0],
          mbid:
            identity.verificationStatus === 'VERIFIED'
              ? identity.identifiers?.mbid
              : undefined,
        })
        .catch(() => null);

      if (
        lfmEv &&
        (lfmEv.tags?.length > 0 || lfmEv.similarTracks?.length > 0)
      ) {
        const result = {
          ...basePayload,
          intelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
          availableFeatureGroups: ['cultural_mood_tags', 'crowd_similarity'],
          missingFeatureGroups: ALL_MISSING_VYBE_GROUPS,
          featureSchemaVersion: 'lastfm_metadata_v1',
          modelVersion: null,
          metadataEvidence: {
            tags: lfmEv.tags,
            similarTracks: lfmEv.similarTracks,
            expiresAt: lfmEv.expiresAt,
          },
          evidenceProvenance: {
            source: 'lastfm_api',
            cached: lfmEv.cached,
            expiresAt: lfmEv.expiresAt,
            note: 'Temporary metadata cache only; zero acoustic or V/A model inference.',
          },
          playbackEligibility: auth.permissions.localPlaybackAllowed
            ? 'external_stream_only'
            : 'unavailable',
          confidenceInformation: {
            reliabilityTier: 'metadata_only',
            goDeeperSupported: false,
            userLabel: 'Recommendations based on music metadata',
          },
          resolutionStatus: 'resolved_metadata_lastfm',
        };
        // Note: Do NOT permanently mirror Last.fm corpus in MongoDB beyond transient metadata policy.
        return result;
      }
    }

    // Step 7: Level 4 Explicit Unsupported
    const status =
      identity.verificationStatus === 'AMBIGUOUS'
        ? 'identity_ambiguous'
        : identity.verificationStatus === 'UNVERIFIED'
          ? 'identity_unverified'
          : auth.failClosedReason === 'YOUTUBE_TOS_PROHIBITS_AUDIO_ANALYSIS'
            ? 'analysis_restricted_by_provider_tos'
            : 'no_permitted_evidence';

    return {
      ...basePayload,
      intelligenceLevel: INTELLIGENCE_LEVELS.UNSUPPORTED,
      availableFeatureGroups: [],
      missingFeatureGroups: ALL_MISSING_VYBE_GROUPS,
      featureSchemaVersion: null,
      modelVersion: null,
      evidenceProvenance: {
        identitySummary: identity.evidenceSummary,
        permissionBasis: auth.permissionBasis,
      },
      playbackEligibility: auth.permissions.localPlaybackAllowed
        ? 'external_stream_only'
        : 'unavailable',
      confidenceInformation: {
        goDeeperSupported: false,
        userLabel: 'Musical analysis is not available for this recording yet',
      },
      resolutionStatus: status,
    };
  }

  return {
    resolveIntelligence,
    INTELLIGENCE_LEVELS,
  };
}
