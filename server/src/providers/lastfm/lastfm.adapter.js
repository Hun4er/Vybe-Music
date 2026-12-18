import {
  buildAuthorizationMatrix,
  createRateLimitedJsonClient,
} from '../providerContract.js';

const LFM_BASE = 'https://ws.audioscrobbler.com/2.0/';

/**
 * Bounded transient TTL cache enforcing Last.fm's 50 MB total data ceiling
 * and preventing permanent catalog database mirroring.
 */
function createByteBoundedTtlCache({ ttlMs, maxBytes }) {
  const store = new Map();
  let totalBytes = 0;

  function deleteKey(key) {
    const existing = store.get(key);
    if (!existing) return;
    totalBytes = Math.max(0, totalBytes - existing.bytes);
    store.delete(key);
  }

  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      deleteKey(key);
      return undefined;
    }
    return entry.value;
  }

  function set(key, value) {
    deleteKey(key);
    const serialized = JSON.stringify(value) || '';
    const bytes = Buffer.byteLength(serialized, 'utf8');
    if (bytes > maxBytes) return value;
    while (totalBytes + bytes > maxBytes && store.size > 0) {
      const oldestKey = store.keys().next().value;
      deleteKey(oldestKey);
    }
    store.set(key, { value, bytes, expiresAt: Date.now() + ttlMs });
    totalBytes += bytes;
    return value;
  }

  return {
    get,
    set,
    totalBytes: () => totalBytes,
    size: () => store.size,
  };
}

/**
 * Official Last.fm API adapter for Level 3 cultural/mood tags and track similarity.
 * Enforces non-commercial rate limits (<= 5 req/sec), temporary TTL caching,
 * strict <= 50 MB cache ceiling, and graceful unconfigured behavior.
 */
export function createLastFmAdapter({
  config,
  fetchImpl,
  maxBytes: maxBytesOverride,
} = {}) {
  const apiKey = String(config?.LASTFM_API_KEY || '').trim();
  const enabled =
    Boolean(apiKey) &&
    (config?.ENABLE_LIVE_EXTERNAL_PROVIDERS !== false || Boolean(fetchImpl));
  const ttlSeconds = config?.LASTFM_CACHE_TTL_SECONDS ?? 86_400;
  const maxBytes =
    maxBytesOverride ?? config?.LASTFM_CACHE_MAX_BYTES ?? 20_971_520;
  const timeoutMs = config?.EXTERNAL_PROVIDER_TIMEOUT_MS ?? 8000;

  const cache = createByteBoundedTtlCache({
    ttlMs: ttlSeconds * 1000,
    maxBytes,
  });

  const http = createRateLimitedJsonClient({
    minIntervalMs: fetchImpl ? 0 : 220,
    timeoutMs,
    fetchImpl,
  });

  async function callMethod(method, params) {
    if (!enabled) return null;
    const qs = new URLSearchParams({
      method,
      api_key: apiKey,
      format: 'json',
      autocorrect: '1',
      ...params,
    });
    const res = await http
      .requestJson(`${LFM_BASE}?${qs.toString()}`)
      .catch(() => ({ ok: false, status: 503, data: null }));
    if (!res.ok || res.data?.error) return null;
    return res.data;
  }

  async function getTrackEvidence({ track, artist, mbid } = {}) {
    if (!enabled) return null;
    const cleanTrack = String(track || '').trim();
    const cleanArtist = String(artist || '').trim();
    const cleanMbid = String(mbid || '').trim();
    if (!cleanMbid && (!cleanTrack || !cleanArtist)) return null;

    const cacheKey = cleanMbid
      ? `mbid:${cleanMbid.toLowerCase()}`
      : `ta:${cleanTrack.toLowerCase()}::${cleanArtist.toLowerCase()}`;
    const hit = cache.get(cacheKey);
    if (hit) return { ...hit, cached: true };

    const lookupParams = cleanMbid
      ? { mbid: cleanMbid }
      : { track: cleanTrack, artist: cleanArtist };

    const [tagsData, similarData, infoData] = await Promise.all([
      callMethod('track.getTopTags', lookupParams).catch(() => null),
      callMethod('track.getSimilar', { ...lookupParams, limit: '15' }).catch(
        () => null,
      ),
      callMethod('track.getInfo', lookupParams).catch(() => null),
    ]);

    const topTagsRaw =
      tagsData?.toptags?.tag || infoData?.track?.toptags?.tag || [];
    const tags = (Array.isArray(topTagsRaw) ? topTagsRaw : [])
      .map((t) => ({
        name: String(t?.name || '')
          .trim()
          .toLowerCase(),
        count: Number(t?.count || 0),
      }))
      .filter((t) => t.name)
      .slice(0, 20);

    const similar = (similarData?.similartracks?.track || [])
      .map((item) => ({
        title: String(item?.name || '').trim(),
        artist: String(item?.artist?.name || item?.artist || '').trim(),
        mbid: item?.mbid || null,
        matchScore:
          typeof item?.match === 'number'
            ? Number(item.match.toFixed(4))
            : Number.isFinite(Number(item?.match))
              ? Number(Number(item.match).toFixed(4))
              : 0,
      }))
      .filter((item) => item.title && item.artist);

    const rawDurationMs = Number(infoData?.track?.duration || 0);
    const trackInfo = infoData?.track
      ? {
          title: String(infoData.track.name || cleanTrack || '').trim(),
          artist: String(
            infoData.track.artist?.name || cleanArtist || '',
          ).trim(),
          album: infoData.track.album?.title || null,
          durationSeconds:
            rawDurationMs > 0 ? Math.round(rawDurationMs / 1000) : null,
        }
      : null;

    if (!tags.length && !similar.length) return null;

    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const payload = {
      provider: 'lastfm',
      tags,
      similarTracks: similar,
      trackInfo,
      fetchedAt: new Date().toISOString(),
      expiresAt,
      cached: false,
    };
    cache.set(cacheKey, payload);
    return payload;
  }

  return {
    providerId: 'lastfm',
    isConfigured: () => enabled,
    getTrackEvidence,
    getCacheStats: () => ({
      entries: cache.size(),
      bytesUsed: cache.totalBytes(),
      maxBytes,
      ttlSeconds,
    }),
    getLastFmStatus: () => ({
      configured: enabled,
      cacheEntries: cache.size(),
      cacheBytesUsed: cache.totalBytes(),
      cacheMaxBytes: maxBytes,
      ttlSeconds,
    }),
    async searchTracks(query, options = {}) {
      const ev = await getTrackEvidence({
        track: query,
        artist: options.artist || '',
      });
      return { items: ev?.similarTracks || [], provider: 'lastfm' };
    },
    async getTrackMetadata(input) {
      if (typeof input === 'string') {
        return getTrackEvidence({ mbid: input });
      }
      return getTrackEvidence({
        track: input?.title,
        artist: Array.isArray(input?.artists)
          ? input.artists[0]
          : input?.artist,
        mbid: input?.mbid,
      });
    },
    async resolveRecordingIdentity() {
      return null;
    },
    async getAvailableMusicEvidence(input) {
      const ev = await getTrackEvidence(
        typeof input === 'string' ? { mbid: input } : input,
      );
      return ev
        ? { hasEvidence: true, evidenceType: 'metadata_tags_similar', ...ev }
        : { hasEvidence: false, evidenceType: 'none' };
    },
    async getPlaybackSource() {
      return {
        playable: false,
        reason: 'Last.fm provides metadata tags/similarity only.',
      };
    },
    getProviderCapabilities() {
      return {
        providerId: 'lastfm',
        displayName: 'Last.fm Community Tags & Similarity',
        configured: enabled,
        supportsSearch: false,
        supportsMetadata: true,
        supportsRecordingIdentifiers: false,
        supportsAuthorizedAudioAccess: false,
        supportsAcousticFeatures: false,
        supportsMoodMetadata: true,
        supportsPlayback: false,
        supportsCaching: true,
        supportsRecommendations: true,
      };
    },
    getUsageRestrictions() {
      return {
        ...buildAuthorizationMatrix({ provider: 'lastfm' }).permissions,
        license: 'Last.fm Non-Commercial API ToS',
        maxCacheBytes: maxBytes,
        ttlSeconds,
        notes:
          'Temporary cache strictly <= 50 MB; commercial use requires partners@last.fm.',
      };
    },
  };
}
