import { classifyLicensePermissions } from '../../services/playbackEligibility.service.js';
import { createTtlCache } from '../../utils/cache.js';
import {
  buildAuthorizationMatrix,
  createRateLimitedJsonClient,
} from '../providerContract.js';

const JAMENDO_BASE = 'https://api.jamendo.com/v3.0';

function mapJamendoTrack(raw) {
  if (!raw?.id) return null;
  const licenseName = raw.license_ccurl || raw.prourl || '';
  const ccHint = licenseName.includes('/by-nc-nd')
    ? 'Attribution-NonCommercial-NoDerivatives'
    : licenseName.includes('/by-nc-sa')
      ? 'Attribution-NonCommercial-ShareAlike'
      : licenseName.includes('/by-nc')
        ? 'Attribution-NonCommercial'
        : licenseName.includes('/by-nd')
          ? 'Attribution-NoDerivatives'
          : licenseName.includes('/by-sa')
            ? 'Attribution-ShareAlike'
            : licenseName.includes('/by')
              ? 'Attribution'
              : licenseName.includes('publicdomain')
                ? 'Public Domain Mark 1.0'
                : '';
  const title = String(raw.name || '').trim() || `Jamendo Track ${raw.id}`;
  const artists = raw.artist_name ? [String(raw.artist_name).trim()] : [];
  const licensePerms = classifyLicensePermissions(ccHint, 'jamendo', {
    artists,
    title,
    sourceUrl: raw.shareurl || null,
  });
  const downloadAllowed = Boolean(raw.audiodownload_allowed);
  const auth = buildAuthorizationMatrix({
    provider: 'jamendo',
    licenseInfo: licensePerms,
    audiodownloadAllowed: downloadAllowed,
  });

  return {
    provider: 'jamendo',
    externalId: String(raw.id),
    title,
    artists,
    album: raw.album_name || null,
    durationSeconds: Number.isFinite(Number(raw.duration))
      ? Number(raw.duration)
      : null,
    artworkUrl: raw.image || '/artwork/home-6.jpg',
    licenseName: ccHint || null,
    licenseUrl: licenseName || null,
    audiodownloadAllowed: downloadAllowed,
    streamUrl: raw.audio || null,
    downloadUrl: downloadAllowed
      ? raw.audiodownload || raw.audio || null
      : null,
    tags: raw.musicinfo?.tags || {},
    sourceUrl: raw.shareurl || null,
    permissions: auth.permissions,
    permissionBasis: auth.permissionBasis,
    licenseInfo: licensePerms,
  };
}

/**
 * Official Jamendo API v3 adapter (optional free JAMENDO_CLIENT_ID).
 * Only permits audio analysis when both Creative Commons license and `audiodownload_allowed=true` verify.
 */
export function createJamendoAdapter({ config, fetchImpl, cache } = {}) {
  const clientId = String(config?.JAMENDO_CLIENT_ID || '').trim();
  const enabled =
    Boolean(clientId) &&
    (config?.ENABLE_LIVE_EXTERNAL_PROVIDERS !== false || Boolean(fetchImpl));
  const timeoutMs = config?.EXTERNAL_PROVIDER_TIMEOUT_MS ?? 8000;
  const jCache = cache ?? createTtlCache({ ttlMs: 600_000, maxEntries: 500 });

  const http = createRateLimitedJsonClient({
    minIntervalMs: fetchImpl ? 0 : 250,
    timeoutMs,
    fetchImpl,
  });

  async function searchTracks(query, options = {}) {
    if (!enabled) return { items: [], provider: 'jamendo', configured: false };
    const clean = String(query || '').trim();
    if (!clean) return { items: [], provider: 'jamendo', configured: true };
    const limit = Math.min(50, Math.max(1, Number(options.limit) || 12));
    const key = `s:${clean.toLowerCase()}::${limit}`;
    const { value } = await jCache.getOrFetch(key, async () => {
      const qs = new URLSearchParams({
        client_id: clientId,
        format: 'json',
        search: clean,
        limit: String(limit),
        include: 'musicinfo+licenses',
      });
      const res = await http.requestJson(
        `${JAMENDO_BASE}/tracks/?${qs.toString()}`,
      );
      const rows = Array.isArray(res.data?.results)
        ? res.data.results.map(mapJamendoTrack).filter(Boolean)
        : [];
      return { items: rows, provider: 'jamendo', configured: true };
    });
    return value;
  }

  async function getTrackMetadata(providerTrackId) {
    if (!enabled || !providerTrackId) return null;
    const idStr = String(providerTrackId).trim();
    const { value } = await jCache.getOrFetch(`t:${idStr}`, async () => {
      const qs = new URLSearchParams({
        client_id: clientId,
        format: 'json',
        id: idStr,
        include: 'musicinfo+licenses',
      });
      const res = await http.requestJson(
        `${JAMENDO_BASE}/tracks/?${qs.toString()}`,
      );
      const first = Array.isArray(res.data?.results)
        ? res.data.results[0]
        : null;
      return mapJamendoTrack(first);
    });
    return value;
  }

  return {
    providerId: 'jamendo',
    isConfigured: () => enabled,
    searchTracks,
    getTrackMetadata,
    async resolveRecordingIdentity(input) {
      if (typeof input === 'string') return getTrackMetadata(input);
      if (input?.externalId) return getTrackMetadata(input.externalId);
      return null;
    },
    async getAvailableMusicEvidence(providerTrackId) {
      const meta = await getTrackMetadata(providerTrackId);
      if (!meta) return { hasEvidence: false, evidenceType: 'none' };
      return {
        hasEvidence: Boolean(
          meta.permissions?.audioAnalysisAllowed ||
          Object.keys(meta.tags || {}).length > 0,
        ),
        evidenceType: meta.permissions?.audioAnalysisAllowed
          ? 'authorized_cc_audio'
          : 'cc_tags_only',
        metadata: meta,
      };
    },
    async getPlaybackSource(providerTrackId) {
      const meta = await getTrackMetadata(providerTrackId);
      if (!meta || !meta.permissions?.localPlaybackAllowed || !meta.streamUrl) {
        return {
          playable: false,
          reason: 'Track unavailable or license unverified on Jamendo.',
        };
      }
      return {
        playable: true,
        provider: 'jamendo',
        streamUrl: meta.streamUrl,
        license: meta.licenseName,
      };
    },
    getProviderCapabilities() {
      return {
        providerId: 'jamendo',
        displayName: 'Jamendo API v3 (CC Audio)',
        configured: enabled,
        supportsSearch: true,
        supportsMetadata: true,
        supportsRecordingIdentifiers: false,
        supportsAuthorizedAudioAccess: enabled,
        supportsAcousticFeatures: false,
        supportsMoodMetadata: true,
        supportsPlayback: enabled,
        supportsCaching: true,
        supportsRecommendations: false,
      };
    },
    getUsageRestrictions() {
      return {
        discoveryAllowed: true,
        metadataStorageAllowed: true,
        audioAcquisitionAllowed: true,
        audioAnalysisAllowed: true,
        featureStorageAllowed: true,
        modelTrainingAllowed: false,
        localPlaybackAllowed: true,
        publicPlaybackAllowed: true,
        redistributionAllowed: false,
        commercialUseAllowed: false,
        license: 'Per-track Creative Commons (non-commercial free tier)',
        notes:
          'Audio analysis allowed ONLY when audiodownload_allowed=true and CC license verifies.',
      };
    },
  };
}
