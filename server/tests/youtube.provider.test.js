import { describe, expect, it, vi } from 'vitest';
import { createTtlCache } from '../src/utils/cache.js';
import { createQuotaTracker } from '../src/providers/youtube/youtube.quota.js';
import {
  normalizeVideoItem,
  parseIsoDuration,
} from '../src/providers/youtube/youtube.mapper.js';
import { createYouTubeProvider } from '../src/providers/youtube/youtube.provider.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeVideoItem(id, overrides = {}) {
  return {
    id,
    snippet: {
      title: `Track ${id}`,
      channelTitle: 'Indie Channel',
      publishedAt: '2025-02-01T10:00:00Z',
      categoryId: '10',
      defaultAudioLanguage: 'en',
      thumbnails: {
        high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` },
      },
      ...(overrides.snippet ?? {}),
    },
    contentDetails: {
      duration: 'PT3M45S',
      ...(overrides.contentDetails ?? {}),
    },
    status: {
      privacyStatus: 'public',
      embeddable: true,
      ...(overrides.status ?? {}),
    },
  };
}

describe('YouTube mapper and cache primitives', () => {
  it('parses ISO-8601 durations accurately and rejects invalid strings', () => {
    expect(parseIsoDuration('PT3M45S')).toBe(225);
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('PT0S')).toBe(0);
    expect(parseIsoDuration('invalid')).toBeNull();
    expect(parseIsoDuration(null)).toBeNull();
  });

  it('normalizes video items without fabricating verified artists or mood scores', () => {
    const item = makeVideoItem('abc12345678', {
      snippet: {
        title: 'Midnight Drift (Official)',
        channelTitle: 'Label Channel',
        thumbnails: { medium: { url: 'https://i.ytimg.com/vi/x/mq.jpg' } },
      },
      contentDetails: {
        duration: 'PT4M10S',
        regionRestriction: { blocked: ['AQ'] },
      },
      status: { privacyStatus: 'public', embeddable: false },
    });
    const normalized = normalizeVideoItem(
      item,
      new Date('2026-01-01T00:00:00Z'),
    );
    expect(normalized).toMatchObject({
      sourceProvider: 'youtube',
      externalId: 'abc12345678',
      title: 'Midnight Drift (Official)',
      artists: [],
      channelTitle: 'Label Channel',
      album: null,
      durationSeconds: 250,
      artworkUrl: 'https://i.ytimg.com/vi/x/mq.jpg',
      embeddable: false,
      regionRestricted: true,
      availabilityStatus: 'unavailable',
      metadataSource: 'official-provider',
    });
  });

  it('evicts expired entries and deduplicates concurrent cache misses', async () => {
    let clock = 1000;
    const cache = createTtlCache({
      ttlMs: 500,
      maxEntries: 2,
      now: () => clock,
    });
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return { ok: true };
    };
    const [first, second] = await Promise.all([
      cache.getOrFetch('k', fetcher),
      cache.getOrFetch('k', fetcher),
    ]);
    expect(calls).toBe(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);

    clock = 2000;
    expect(cache.get('k')).toBeUndefined();
  });
});

describe('YouTube provider behavior', () => {
  it('fails explicitly when YOUTUBE_API_KEY is missing without returning mock results', async () => {
    const provider = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: '' },
      fetchImpl: vi.fn(),
    });
    await expect(provider.search({ query: 'lofi' })).rejects.toMatchObject({
      status: 503,
      code: 'PROVIDER_NOT_CONFIGURED',
    });
  });

  it('batches videos.list calls, normalizes search results, caches, and tracks quota', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          nextPageToken: 'NEXT_PAGE_1',
          pageInfo: { totalResults: 42 },
          items: [
            { id: { videoId: 'vid00000001' } },
            { id: { videoId: 'vid00000002' } },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            makeVideoItem('vid00000001'),
            makeVideoItem('vid00000002', {
              contentDetails: { duration: 'PT2M00S' },
            }),
          ],
        }),
      );

    const quota = createQuotaTracker();
    const provider = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'test-only-key' },
      fetchImpl: fetchMock,
      quota,
    });

    const res1 = await provider.search({ query: '  Chill   Lofi  ' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res1.cached).toBe(false);
    expect(res1.query).toBe('Chill Lofi');
    expect(res1.nextPageToken).toBe('NEXT_PAGE_1');
    expect(res1.items).toHaveLength(2);
    expect(res1.items[0].durationSeconds).toBe(225);
    expect(quota.getSnapshot().estimatedUnits).toBe(101);

    // Normalized equivalent query hits cache without extra HTTP calls or quota.
    const res2 = await provider.search({ query: 'chill lofi' });
    expect(res2.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(quota.getSnapshot().estimatedUnits).toBe(101);

    // Individual track lookup hits cached video metadata without extra API call.
    const track = await provider.getTrack('vid00000001');
    expect(track.externalId).toBe('vid00000001');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent identical searches', async () => {
    let releaseSearch;
    const searchGate = new Promise((resolve) => {
      releaseSearch = resolve;
    });
    const fetchMock = vi.fn().mockImplementation(async (url) => {
      if (url.includes('/search')) {
        await searchGate;
        return jsonResponse({ items: [{ id: { videoId: 'vid00000001' } }] });
      }
      return jsonResponse({ items: [makeVideoItem('vid00000001')] });
    });

    const provider = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'test-only-key' },
      fetchImpl: fetchMock,
    });

    const p1 = provider.search({ query: 'Ambient' });
    const p2 = provider.search({ query: 'ambient' });
    releaseSearch();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(r1.items[0].externalId).toBe('vid00000001');
    expect(r2.items[0].externalId).toBe('vid00000001');
  });

  it('maps invalid API keys, timeouts, missing videos, and quota exhaustion safely', async () => {
    const invalidKeyFetch = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          error: {
            errors: [{ reason: 'keyInvalid' }],
            message: 'API key not valid',
          },
        },
        400,
      ),
    );
    const pInvalid = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'bad-secret-value' },
      fetchImpl: invalidKeyFetch,
    });
    await expect(pInvalid.search({ query: 'test' })).rejects.toMatchObject({
      status: 503,
      code: 'PROVIDER_INVALID_KEY',
    });

    const timeoutFetch = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
      );
    const pTimeout = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'test-only-key' },
      fetchImpl: timeoutFetch,
    });
    await expect(pTimeout.getTrack('vid00000001')).rejects.toMatchObject({
      status: 504,
      code: 'PROVIDER_TIMEOUT',
    });

    const notFoundFetch = vi
      .fn()
      .mockResolvedValue(jsonResponse({ items: [] }));
    const pMissing = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'test-only-key' },
      fetchImpl: notFoundFetch,
    });
    await expect(pMissing.getTrack('vid00000099')).rejects.toMatchObject({
      status: 404,
      code: 'TRACK_NOT_FOUND',
    });

    const quotaFetch = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          error: {
            errors: [{ reason: 'quotaExceeded' }],
            message: 'Quota exceeded',
          },
        },
        403,
      ),
    );
    const quota = createQuotaTracker();
    const pQuota = createYouTubeProvider({
      config: { YOUTUBE_API_KEY: 'test-only-key' },
      fetchImpl: quotaFetch,
      quota,
    });
    await expect(pQuota.search({ query: 'anything' })).rejects.toMatchObject({
      status: 429,
      code: 'PROVIDER_QUOTA_EXCEEDED',
    });
    // Subsequent call during cooldown short-circuits without hitting YouTube again.
    await expect(pQuota.search({ query: 'other' })).rejects.toMatchObject({
      status: 429,
      code: 'PROVIDER_QUOTA_EXCEEDED',
    });
    expect(quotaFetch).toHaveBeenCalledTimes(1);
  });
});
