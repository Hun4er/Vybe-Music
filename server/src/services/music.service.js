import { createYouTubeProvider } from '../providers/youtube/youtube.provider.js';

/**
 * Provider-agnostic music discovery service.
 * Phase 3 mounts YouTube Data API v3; future authorized providers can be
 * registered here without altering controllers or routes.
 */
export function createMusicService({ config, providers = {}, fetchImpl } = {}) {
  const youtube =
    providers.youtube ?? createYouTubeProvider({ config, fetchImpl });

  function getProvider(name = 'youtube') {
    if (name !== 'youtube') return null;
    return youtube;
  }

  return {
    isConfigured: (provider = 'youtube') =>
      Boolean(getProvider(provider)?.isConfigured()),
    search: ({ provider = 'youtube', query, pageToken, maxResults }) =>
      getProvider(provider).search({ query, pageToken, maxResults }),
    getTrack: (provider, externalId) =>
      getProvider(provider).getTrack(externalId),
    getTracksBatch: (provider, externalIds) =>
      getProvider(provider).getTracksBatch(externalIds),
    getQuotaStatus: (provider = 'youtube') =>
      getProvider(provider).getQuotaStatus(),
  };
}
