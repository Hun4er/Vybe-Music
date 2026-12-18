import { buildAuthorizationMatrix } from '../providerContract.js';

/**
 * Wraps the VYBE indexed local/dynamic research corpus (`research-audio`)
 * into the provider-independent adapter contract.
 */
export function createResearchCatalogAdapter({ eligibilityService } = {}) {
  return {
    providerId: 'research-audio',
    isConfigured: () => Boolean(eligibilityService),
    async searchTracks(query, options = {}) {
      if (!eligibilityService) return { items: [], provider: 'research-audio' };
      return eligibilityService.listSupportedTracks({
        q: query,
        dataset: options.dataset || '',
        page: options.page || 1,
        limit: options.limit || 24,
        playableOnly: options.playableOnly !== false,
      });
    },
    async getTrackMetadata(recordingId) {
      if (!eligibilityService || !recordingId) return null;
      const entry = await eligibilityService.getEntryById(recordingId);
      return entry ? eligibilityService.toClientTrack(entry) : null;
    },
    async resolveRecordingIdentity(recordingId) {
      if (!eligibilityService || !recordingId) return null;
      const entry = await eligibilityService.getEntryById(recordingId);
      return entry
        ? {
            researchRecordingId: entry.research_track_id,
            recordingGroupId: entry.recording_group_id,
          }
        : null;
    },
    async getAvailableMusicEvidence(recordingId) {
      if (!eligibilityService || !recordingId) {
        return { hasEvidence: false, evidenceType: 'none' };
      }
      const entry = await eligibilityService.getEntryById(recordingId);
      if (!entry) return { hasEvidence: false, evidenceType: 'none' };
      return {
        hasEvidence: true,
        evidenceType: 'full_acoustic_212',
        entry,
      };
    },
    async getPlaybackSource(recordingId) {
      if (!eligibilityService || !recordingId) return { playable: false };
      const entry = await eligibilityService.getEntryById(recordingId);
      if (!entry || entry.playback_eligibility !== 'playable') {
        return {
          playable: false,
          reason: entry?.playback_eligibility || 'unavailable',
        };
      }
      return {
        playable: true,
        provider: 'research-audio',
        streamUrl: `/api/v1/recommendations/audio/${encodeURIComponent(recordingId)}`,
        license: entry.license,
      };
    },
    getProviderCapabilities() {
      return {
        providerId: 'research-audio',
        displayName: 'VYBE Indexed Research Corpus (DEAM & FMA CC)',
        configured: Boolean(eligibilityService),
        supportsSearch: true,
        supportsMetadata: true,
        supportsRecordingIdentifiers: true,
        supportsAuthorizedAudioAccess: true,
        supportsAcousticFeatures: true,
        supportsMoodMetadata: true,
        supportsPlayback: true,
        supportsCaching: true,
        supportsRecommendations: true,
      };
    },
    getUsageRestrictions() {
      return {
        ...buildAuthorizationMatrix({
          provider: 'research-audio',
          playbackEligibility: 'playable',
          licenseInfo: {
            localResearchPlayable: true,
            publicStreamingPolicy: 'local_research_only',
          },
        }).permissions,
        license:
          'Dataset & per-recording Creative Commons (Sampling Plus excluded)',
        notes:
          'DEAM local non-commercial research only; FMA CC subject to per-track license.',
      };
    },
  };
}
