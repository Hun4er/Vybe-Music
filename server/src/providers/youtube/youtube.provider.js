import { createTtlCache } from '../../utils/cache.js';
import { createYouTubeClient } from './youtube.client.js';
import { createQuotaTracker } from './youtube.quota.js';
import { normalizeVideoItem } from './youtube.mapper.js';
import { YouTubeProviderError, quotaExhaustedError } from './youtube.errors.js';

const VIDEO_BATCH_LIMIT = 50;

export function normalizeSearchQuery(query) {
  return String(query ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function chunkIds(ids, size = VIDEO_BATCH_LIMIT) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Provider abstraction over YouTube Data API v3.
 * Handles query normalization, caching, in-flight deduplication,
 * batched `videos.list` enrichment, and quota accounting.
 */
export function createYouTubeProvider({
  config,
  fetchImpl,
  quota = createQuotaTracker(),
  searchCache,
  videoCache,
} = {}) {
  const ttlMs = (config?.YOUTUBE_SEARCH_CACHE_TTL_SECONDS ?? 600) * 1000;
  const maxDefault = config?.YOUTUBE_SEARCH_MAX_RESULTS ?? 20;

  const client = createYouTubeClient({
    apiKey: config?.YOUTUBE_API_KEY ?? '',
    baseUrl:
      config?.YOUTUBE_API_BASE_URL ?? 'https://www.googleapis.com/youtube/v3',
    timeoutMs: config?.YOUTUBE_REQUEST_TIMEOUT_MS ?? 10_000,
    fetchImpl,
  });

  const sCache = searchCache ?? createTtlCache({ ttlMs, maxEntries: 200 });
  const vCache = videoCache ?? createTtlCache({ ttlMs, maxEntries: 1000 });

  async function fetchVideoDetails(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();

    const result = new Map();
    const missing = [];
    for (const id of unique) {
      const cached = vCache.get(id);
      if (cached) result.set(id, cached);
      else missing.push(id);
    }

    if (!missing.length) return result;

    for (const batch of chunkIds(missing)) {
      if (quota.isExhausted()) throw quotaExhaustedError();
      try {
        quota.record('videos');
        const payload = await client.videosList({
          part: 'snippet,contentDetails,status',
          id: batch.join(','),
          maxResults: batch.length,
        });
        const items = Array.isArray(payload.items) ? payload.items : [];
        const verifiedAt = new Date();
        for (const item of items) {
          const normalized = normalizeVideoItem(item, verifiedAt);
          if (normalized) {
            vCache.set(normalized.externalId, normalized);
            result.set(normalized.externalId, normalized);
          }
        }
      } catch (error) {
        if (error?.code === 'PROVIDER_QUOTA_EXCEEDED') quota.markExhausted();
        throw error;
      }
    }

    return result;
  }

  async function search({ query, pageToken = '', maxResults = maxDefault }) {
    const cleanQuery = normalizeSearchQuery(query);
    const boundedMax = Math.min(
      20,
      Math.max(1, Number(maxResults) || maxDefault),
    );
    const cacheKey = `${cleanQuery.toLowerCase()}::${pageToken || ''}::${boundedMax}`;

    const cachedHit = sCache.get(cacheKey);
    if (cachedHit) return { ...cachedHit, cached: true };

    if (!client.isConfigured()) {
      // Trigger consistent unconfigured error without modifying cache/quota.
      await client.searchList({});
    }
    if (quota.isExhausted()) throw quotaExhaustedError();

    const { value, cached } = await sCache.getOrFetch(cacheKey, async () => {
      try {
        quota.record('search');
        const searchPayload = await client.searchList({
          part: 'snippet',
          type: 'video',
          videoEmbeddable: 'true',
          videoSyndicated: 'true',
          q: cleanQuery,
          maxResults: boundedMax,
          pageToken: pageToken || undefined,
        });

        const rawItems = Array.isArray(searchPayload.items)
          ? searchPayload.items
          : [];
        const orderedIds = rawItems
          .map((item) => item?.id?.videoId)
          .filter(
            (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id),
          );

        const detailsById = await fetchVideoDetails(orderedIds);
        const items = orderedIds
          .map((id) => detailsById.get(id))
          .filter(Boolean);

        return {
          items,
          nextPageToken: searchPayload.nextPageToken ?? null,
          prevPageToken: searchPayload.prevPageToken ?? null,
          totalResults:
            typeof searchPayload.pageInfo?.totalResults === 'number'
              ? searchPayload.pageInfo.totalResults
              : items.length,
          query: cleanQuery,
          provider: 'youtube',
        };
      } catch (error) {
        if (error?.code === 'PROVIDER_QUOTA_EXCEEDED') quota.markExhausted();
        throw error;
      }
    });

    return { ...value, cached };
  }

  async function getTrack(externalId) {
    const { value } = await vCache.getOrFetch(externalId, async () => {
      if (!client.isConfigured()) await client.videosList({});
      if (quota.isExhausted()) throw quotaExhaustedError();
      try {
        quota.record('videos');
        const payload = await client.videosList({
          part: 'snippet,contentDetails,status',
          id: externalId,
        });
        const first = Array.isArray(payload.items) ? payload.items[0] : null;
        const normalized = normalizeVideoItem(first, new Date());
        if (!normalized) {
          throw new YouTubeProviderError(
            404,
            'TRACK_NOT_FOUND',
            'This YouTube track was not found or is no longer available.',
          );
        }
        return normalized;
      } catch (error) {
        if (error?.code === 'PROVIDER_QUOTA_EXCEEDED') quota.markExhausted();
        throw error;
      }
    });
    return value;
  }

  async function getTracksBatch(externalIds) {
    return fetchVideoDetails(externalIds);
  }

  return {
    isConfigured: client.isConfigured,
    search,
    getTrack,
    getTracksBatch,
    getQuotaStatus: () => quota.getSnapshot(),
  };
}
