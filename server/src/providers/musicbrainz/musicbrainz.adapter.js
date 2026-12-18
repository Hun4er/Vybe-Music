import { createTtlCache } from '../../utils/cache.js';
import {
  buildAuthorizationMatrix,
  createRateLimitedJsonClient,
} from '../providerContract.js';

const MB_BASE = 'https://musicbrainz.org/ws/2';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}\d{2}\d{5}$/i;

function escapeLuceneTerm(value) {
  return String(value || '')
    .replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapMbRecording(rec) {
  if (!rec || !rec.id) return null;
  const artistCredits = Array.isArray(rec['artist-credit'])
    ? rec['artist-credit']
    : [];
  const artists = artistCredits
    .map((credit) => credit?.artist?.name || credit?.name)
    .filter(Boolean);
  const artistIds = artistCredits
    .map((credit) => ({
      id: credit?.artist?.id || null,
      name: credit?.artist?.name || credit?.name || '',
    }))
    .filter((a) => a.id);
  const releases = Array.isArray(rec.releases) ? rec.releases : [];
  const firstRelease = releases[0] || null;
  const releaseIds = releases
    .map((r) => ({
      id: r?.id || null,
      title: r?.title || '',
      date: r?.date || '',
    }))
    .filter((r) => r.id);
  const dateStr = firstRelease?.date || rec['first-release-date'] || '';
  const yearMatch = /^(\d{4})/.exec(String(dateStr));
  const tags = [
    ...(Array.isArray(rec.tags) ? rec.tags.map((t) => t?.name) : []),
    ...(Array.isArray(rec.genres) ? rec.genres.map((g) => g?.name) : []),
  ].filter(Boolean);

  return {
    provider: 'musicbrainz',
    externalId: rec.id,
    mbid: rec.id,
    title: rec.title || '',
    artists,
    artistIds,
    durationSeconds:
      typeof rec.length === 'number' && rec.length > 0
        ? Math.round(rec.length / 1000)
        : null,
    disambiguation: rec.disambiguation || null,
    isrcs: Array.isArray(rec.isrcs) ? rec.isrcs.filter(Boolean) : [],
    releaseTitle: firstRelease?.title || null,
    releaseIds,
    releaseYear: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
    tags: [...new Set(tags)],
    score: typeof rec.score === 'number' ? rec.score : null,
    sourceUrl: `https://musicbrainz.org/recording/${rec.id}`,
  };
}

/**
 * MusicBrainz Web Service v2 adapter (CC0 1.0 core metadata, strictly <= 1 req/sec).
 */
export function createMusicBrainzAdapter({ config, fetchImpl, cache } = {}) {
  const enabled = config?.ENABLE_LIVE_EXTERNAL_PROVIDERS !== false;
  const userAgent =
    config?.MUSICBRAINZ_USER_AGENT ||
    'VYBE-Music-Research/0.8.5 (non-commercial research)';
  const timeoutMs = config?.EXTERNAL_PROVIDER_TIMEOUT_MS ?? 8000;
  const mbCache =
    cache ?? createTtlCache({ ttlMs: 86_400_000, maxEntries: 1000 });

  const http = createRateLimitedJsonClient({
    minIntervalMs: fetchImpl ? 0 : 1050,
    timeoutMs,
    headers: { 'User-Agent': userAgent },
    fetchImpl,
  });

  async function lookupByMbid(mbid) {
    if (!enabled && !fetchImpl) return null;
    if (!UUID_RE.test(String(mbid || '').trim())) return null;
    const key = `mbid:${mbid.toLowerCase()}`;
    const { value } = await mbCache.getOrFetch(key, async () => {
      const url = `${MB_BASE}/recording/${encodeURIComponent(mbid)}?inc=artists+releases+isrcs+tags+genres&fmt=json`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      return res.ok ? mapMbRecording(res.data) : null;
    });
    return value;
  }

  async function getReleaseRecordings(releaseId) {
    if (!enabled && !fetchImpl) return [];
    if (!UUID_RE.test(String(releaseId || '').trim())) return [];
    const key = `relrec:${releaseId.toLowerCase()}`;
    const { value } = await mbCache.getOrFetch(key, async () => {
      const url = `${MB_BASE}/release/${encodeURIComponent(releaseId)}?inc=recordings+artists&fmt=json`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      if (!res.ok) return [];
      const rows = [];
      for (const media of res.data?.media || []) {
        for (const tr of media?.tracks || []) {
          if (tr?.recording?.id) {
            const mapped = mapMbRecording({
              ...tr.recording,
              title: tr.recording.title || tr.title,
              'artist-credit':
                tr.recording['artist-credit'] || tr['artist-credit'],
              releases: [
                {
                  id: releaseId,
                  title: res.data?.title || null,
                  date: res.data?.date || '',
                },
              ],
            });
            if (mapped) rows.push(mapped);
          }
        }
      }
      return rows;
    });
    return value;
  }

  async function browseArtistRecordings(artistMbid, { limit = 50 } = {}) {
    if (!enabled && !fetchImpl) return [];
    if (!UUID_RE.test(String(artistMbid || '').trim())) return [];
    const bounded = Math.min(50, Math.max(1, Number(limit) || 50));
    const key = `artbrowse:${artistMbid.toLowerCase()}:${bounded}`;
    const { value } = await mbCache.getOrFetch(key, async () => {
      const url = `${MB_BASE}/recording?artist=${encodeURIComponent(artistMbid)}&limit=${bounded}&inc=releases&fmt=json`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      if (!res.ok || !Array.isArray(res.data?.recordings)) return [];
      return res.data.recordings.map(mapMbRecording).filter(Boolean);
    });
    return value;
  }

  async function lookupByIsrc(isrc) {
    if (!enabled && !fetchImpl) return [];
    const clean = String(isrc || '')
      .trim()
      .toUpperCase();
    if (!ISRC_RE.test(clean)) return [];
    const key = `isrc:${clean}`;
    const { value } = await mbCache.getOrFetch(key, async () => {
      const url = `${MB_BASE}/isrc/${encodeURIComponent(clean)}?inc=artists+releases&fmt=json`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      if (!res.ok || !Array.isArray(res.data?.recordings)) return [];
      return res.data.recordings.map(mapMbRecording).filter(Boolean);
    });
    return value;
  }

  async function searchRecordings({ title = '', artist = '', limit = 5 } = {}) {
    if (!enabled && !fetchImpl) return [];
    const rawTitle = String(title || '').trim();
    const cleanTitle = rawTitle === '*' ? '' : escapeLuceneTerm(rawTitle);
    const cleanArtist = escapeLuceneTerm(artist);
    if (!cleanTitle && !cleanArtist) return [];

    const bounded = Math.min(10, Math.max(1, Number(limit) || 5));
    const key = `search:${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}::${bounded}`;
    const { value } = await mbCache.getOrFetch(key, async () => {
      const query =
        cleanTitle && cleanArtist
          ? `recording:"${cleanTitle}" AND artist:"${cleanArtist}"`
          : cleanTitle
            ? `recording:"${cleanTitle}"`
            : `artist:"${cleanArtist}"`;
      const url = `${MB_BASE}/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=${bounded}`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      const rows = Array.isArray(res.data?.recordings)
        ? res.data.recordings.map(mapMbRecording).filter(Boolean)
        : [];
      return rows;
    });
    return value;
  }

  return {
    providerId: 'musicbrainz',
    isConfigured: () => enabled || Boolean(fetchImpl),
    lookupByMbid,
    lookupByIsrc,
    searchRecordings,
    getReleaseRecordings,
    browseArtistRecordings,
    async searchTracks(query, options = {}) {
      const items = await searchRecordings({
        title: query,
        artist: options.artist || '',
        limit: options.limit || 5,
      });
      return { items, provider: 'musicbrainz' };
    },
    async getTrackMetadata(mbid) {
      return lookupByMbid(mbid);
    },
    async resolveRecordingIdentity(input) {
      if (typeof input === 'string' && UUID_RE.test(input)) {
        return lookupByMbid(input);
      }
      if (input && typeof input === 'object') {
        if (input.mbid) return lookupByMbid(input.mbid);
        if (input.isrc) return lookupByIsrc(input.isrc);
        return searchRecordings({
          title: input.title,
          artist: Array.isArray(input.artists)
            ? input.artists[0]
            : input.artist,
        });
      }
      return null;
    },
    async getAvailableMusicEvidence(mbid) {
      const rec = await lookupByMbid(mbid);
      return rec
        ? {
            hasEvidence: true,
            evidenceType: 'canonical_metadata',
            metadata: rec,
          }
        : { hasEvidence: false, evidenceType: 'none', metadata: null };
    },
    async getPlaybackSource() {
      return { playable: false, reason: 'MusicBrainz provides metadata only.' };
    },
    getProviderCapabilities() {
      return {
        providerId: 'musicbrainz',
        displayName: 'MusicBrainz WS/2',
        configured: enabled || Boolean(fetchImpl),
        supportsSearch: true,
        supportsMetadata: true,
        supportsRecordingIdentifiers: true,
        supportsAuthorizedAudioAccess: false,
        supportsAcousticFeatures: false,
        supportsMoodMetadata: false,
        supportsPlayback: false,
        supportsCaching: true,
        supportsRecommendations: false,
      };
    },
    getUsageRestrictions() {
      return {
        ...buildAuthorizationMatrix({ provider: 'musicbrainz' }).permissions,
        license: 'CC0 1.0 Public Domain (core data)',
        rateLimit: '1 req/sec with descriptive User-Agent',
        retentionNotes: 'Permanent canonical identifier & metadata storage OK.',
      };
    },
  };
}
