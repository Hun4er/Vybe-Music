import { buildAuthorizationMatrix } from '../providerContract.js';

/**
 * Wraps the existing Phase 3 YouTube Data API v3 provider into VYBE's
 * Phase 8.5 provider-independent capability interface without modifying video behavior.
 */
export function createYouTubeAdapter({ youtubeProvider } = {}) {
  const configured = () => Boolean(youtubeProvider?.isConfigured?.());

  return {
    providerId: 'youtube',
    isConfigured: configured,
    async searchTracks(query, options = {}) {
      if (!youtubeProvider) return { items: [], provider: 'youtube' };
      return youtubeProvider.search({
        query,
        pageToken: options.pageToken || '',
        maxResults: options.maxResults,
      });
    },
    async getTrackMetadata(videoId) {
      if (!youtubeProvider || !videoId) return null;
      return youtubeProvider.getTrack(videoId);
    },
    async resolveRecordingIdentity(videoId) {
      if (!youtubeProvider || !videoId) return null;
      return youtubeProvider.getTrack(videoId).catch(() => null);
    },
    async getAvailableMusicEvidence() {
      return {
        hasEvidence: false,
        evidenceType: 'prohibited_by_youtube_tos',
        reason:
          'YouTube API terms forbid audio extraction or unapproved ML feature derivation.',
      };
    },
    async getPlaybackSource(videoId) {
      return {
        playable: Boolean(videoId),
        provider: 'youtube',
        videoId,
        engine: 'youtube-iframe',
        minVisibleSizePx: 200,
      };
    },
    getProviderCapabilities() {
      return {
        providerId: 'youtube',
        displayName: 'YouTube Data API v3 & IFrame Player',
        configured: configured(),
        supportsSearch: true,
        supportsMetadata: true,
        supportsRecordingIdentifiers: false,
        supportsAuthorizedAudioAccess: false,
        supportsAcousticFeatures: false,
        supportsMoodMetadata: false,
        supportsPlayback: true,
        supportsCaching: true,
        supportsRecommendations: false,
      };
    },
    getUsageRestrictions() {
      return {
        ...buildAuthorizationMatrix({ provider: 'youtube' }).permissions,
        license: 'YouTube API Services Terms of Service',
        retentionMaxDays: 30,
        visibleIframeMinPx: 200,
        notes:
          'Official visible video playback only; audio stripping/ML training prohibited.',
      };
    },
  };
}
