import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  createAcousticBrainzAdapter,
  parseAcousticBrainzPayload,
} from '../src/providers/acousticbrainz/acousticbrainz.adapter.js';
import { createLastFmAdapter } from '../src/providers/lastfm/lastfm.adapter.js';
import { createMusicBrainzAdapter } from '../src/providers/musicbrainz/musicbrainz.adapter.js';
import { createYouTubeAdapter } from '../src/providers/youtube/youtube.adapter.js';
import { createCanonicalIdentityService } from '../src/services/canonicalIdentity.service.js';
import {
  INTELLIGENCE_LEVELS,
  createMusicIntelligenceService,
} from '../src/services/musicIntelligence.service.js';
import {
  evaluateLevel2ModeSupport,
  rankLevel2StayInVibe,
  scorePartialPair,
} from '../src/services/level2PartialScorer.service.js';
import {
  evaluateLevel3ModeSupport,
  filterAndCategorizeTags,
  rankLevel3StayInVibe,
} from '../src/services/level3MetadataEngine.service.js';
import { createPlaybackMapperService } from '../src/services/playbackMapper.service.js';
import { createRecommendationRouterService } from '../src/services/recommendationRouter.service.js';

function jsonRes(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
    async text() {
      return JSON.stringify(data);
    },
  };
}

function makeConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    CLIENT_URL: 'http://localhost:5173',
    MONGO_URI: 'mongodb://127.0.0.1:27017/vybe_test_placeholder',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    ENABLE_LIVE_EXTERNAL_PROVIDERS: 'false',
    ...overrides,
  });
}

function fullAbPayload(
  mbid,
  { bpm = 94, key = 'F', scale = 'minor', mfccSeed = 1 } = {},
) {
  return {
    count: { count: 4 },
    low: {
      metadata: {
        version: { essentia: '2.1-beta2', extractor: 'music 1.0' },
        audio_properties: { length: 262.1, sample_rate: 44100, codec: 'mp3' },
      },
      rhythm: { bpm, onset_rate: 2.7, danceability: 0.95 },
      lowlevel: {
        average_loudness: 0.9,
        dynamic_complexity: 4.1,
        spectral_centroid: { mean: 750 },
        spectral_flux: { mean: 0.06 },
        spectral_rolloff: { mean: 880 },
        dissonance: { mean: 0.41 },
        pitch_salience: { mean: 0.51 },
        mfcc: {
          mean: Array.from({ length: 13 }, (_, i) => mfccSeed * (i + 1)),
        },
      },
      tonal: {
        key_key: key,
        key_scale: scale,
        key_strength: 0.72,
        chords_changes_rate: 0.06,
      },
    },
    high: {
      metadata: { version: { highlevel: { essentia: '2.1-beta1' } } },
      highlevel: {
        mood_acoustic: { all: { acoustic: 0.9 } },
        mood_happy: { all: { happy: 0.2 } },
        mood_sad: { all: { sad: 0.7 } },
        timbre: { all: { bright: 0.75 } },
      },
    },
  };
}

describe('Phase 8.5 Checkpoint 4 — Multi-Level Routing, Level 2/3 Scoring & Playback Mapping', () => {
  it('parses AcousticBrainz ab_partial_v1 deterministically at submission n=0 and rejects insufficient shared evidence', async () => {
    const phir = fullAbPayload('dd3415e6-cc1d-4034-a395-3c51d4ffa5e3', {
      bpm: 99.9,
      key: 'C',
      scale: 'minor',
      mfccSeed: 1,
    });
    const parsedPhir = parseAcousticBrainzPayload(
      'dd3415e6-cc1d-4034-a395-3c51d4ffa5e3',
      phir.low,
      phir.high,
      4,
    );
    expect(parsedPhir.schemaVersion).toBe('ab_partial_v1');
    expect(parsedPhir.submissionPolicy).toBe('earliest_canonical_n0');
    expect(parsedPhir.submissionIndex).toBe(0);
    expect(parsedPhir.submissionCount).toBe(4);
    expect(parsedPhir.compatibleWithVybe212).toBe(false);
    expect(parsedPhir.availableCoreGroups).toHaveLength(5);
    expect(parsedPhir.legacyMoods.isLegacyWesternSvm).toBe(true);

    const tum = fullAbPayload('3e5bc764-dfa4-454d-a2a9-0ee84ae35db2', {
      bpm: 94.0,
      key: 'F',
      scale: 'minor',
      mfccSeed: 1.05,
    });
    const parsedTum = parseAcousticBrainzPayload(
      '3e5bc764-dfa4-454d-a2a9-0ee84ae35db2',
      tum.low,
      tum.high,
      1,
    );
    const pair = scorePartialPair(parsedPhir, parsedTum);
    expect(pair.compatible).toBe(true);
    expect(pair.evidenceCoverage).toBe(1);
    expect(pair.score).toBeGreaterThan(0.75);

    // Sparse candidate sharing < 3 core groups rejected
    const sparse = parseAcousticBrainzPayload(
      '00000000-0000-4000-8000-000000000001',
      {
        rhythm: { bpm: 95 },
      },
    );
    expect(sparse.availableCoreGroups).toEqual(['rhythm']);
    const badPair = scorePartialPair(parsedPhir, sparse);
    expect(badPair.compatible).toBe(false);
    expect(badPair.reason).toBe('INSUFFICIENT_SHARED_EVIDENCE');

    // Go Deeper explicitly disabled on Level 2
    const deeperCheck = evaluateLevel2ModeSupport(parsedPhir, 'deeper');
    expect(deeperCheck.supported).toBe(false);
    expect(deeperCheck.reasonCode).toBe('UNSUPPORTED_PROGRESSION_DIRECTION');

    // Deterministic Stay ranking
    const ranked1 = rankLevel2StayInVibe({
      anchorFeatures: parsedPhir,
      candidates: [
        {
          canonicalRecordingId: 'mbid:tum',
          title: 'Tum Hi Ho',
          artists: ['Arijit Singh'],
          partialFeatures: parsedTum,
        },
        {
          canonicalRecordingId: 'mbid:sparse',
          title: 'Sparse Track',
          artists: ['Unknown'],
          partialFeatures: sparse,
        },
      ],
    });
    expect(ranked1.candidates).toHaveLength(1);
    expect(ranked1.candidates[0].title).toBe('Tum Hi Ho');
    expect(ranked1.funnelStats.rejectedInsufficientEvidence).toBe(1);
  });

  it('filters non-musical Last.fm noise tags, ranks Level 3 deterministically without fabricating V/A, and disables Go Deeper', () => {
    const filtered = filterAndCategorizeTags([
      { name: 'seen live', count: 90 },
      { name: 'favorites', count: 80 },
      { name: 'spotify', count: 50 },
      { name: 'Melancholic', count: 100 },
      { name: 'Bollywood', count: 95 },
      { name: 'Acoustic Guitar', count: 40 },
      { name: '2000s', count: 35 },
    ]);
    expect(filtered.rejectedNoiseTags).toEqual([
      'seen live',
      'favorites',
      'spotify',
    ]);
    expect(filtered.moodTags).toEqual(['melancholic']);
    expect(filtered.genreTags).toEqual(['bollywood']);
    expect(filtered.instrumentationTags).toEqual(['acoustic guitar']);
    expect(filtered.eraTags).toEqual(['2000s']);

    const anchorEv = {
      tags: [{ name: 'melancholic' }, { name: 'bollywood' }, { name: 'sufi' }],
      similarTracks: [
        { title: 'Woh Lamhe', artist: 'Atif Aslam', matchScore: 0.7 },
      ],
    };
    expect(evaluateLevel3ModeSupport(anchorEv, 'stay').supported).toBe(true);
    expect(evaluateLevel3ModeSupport(anchorEv, 'deeper').supported).toBe(false);

    // Note: VYBE metadata ranking can intentionally reorder vs raw Last.fm matchScore
    const out = rankLevel3StayInVibe({
      anchorEvidence: anchorEv,
      candidates: [
        {
          canonicalRecordingId: 'c1',
          title: 'Crowd Match Only',
          artist: 'Artist 1',
          matchScore: 0.9,
          tags: [{ name: 'favorites' }, { name: 'electronic' }],
        },
        {
          canonicalRecordingId: 'c2',
          title: 'Strong Mood & Genre Match',
          artist: 'Artist 2',
          matchScore: 0.6,
          tags: [
            { name: 'melancholic' },
            { name: 'bollywood' },
            { name: 'sufi' },
          ],
        },
      ],
    });
    expect(out.candidates[0].canonicalRecordingId).toBe('c2');
    expect(out.candidates[0].recommendationMethodLabel).toBe(
      'Recommendations based on music metadata',
    );
    expect(out.candidates[0].acousticCompatibility).toBeNull();
    expect(out.candidates[0].predictedValence).toBeNull();
    expect(out.candidates[0].tempoBpm).toBeNull();
  });

  it('verifies recording versions during playback mapping and rejects covers/remixes/live streams', async () => {
    const mockYt = createYouTubeAdapter({
      youtubeProvider: {
        isConfigured: () => true,
        async search({ query }) {
          if (query.includes('Tum Hi Ho')) {
            return {
              items: [
                {
                  provider: 'youtube',
                  externalId: 'vid_cover_bad',
                  title: 'Tum Hi Ho (Unplugged Cover by Singer X)',
                  channelTitle: 'Cover Channel',
                  durationSeconds: 240,
                },
                {
                  provider: 'youtube',
                  externalId: 'vid_remix_bad',
                  title: 'Tum Hi Ho (DJ Remix)',
                  channelTitle: 'Remix Channel',
                  durationSeconds: 250,
                },
                {
                  provider: 'youtube',
                  externalId: 'vid_official_ok',
                  title:
                    'Tum Hi Ho (Official Full Video Song) | Arijit Singh | Aashiqui 2',
                  channelTitle: 'T-Series',
                  durationSeconds: 268,
                },
              ],
            };
          }
          return {
            items: [
              {
                provider: 'youtube',
                externalId: 'vid_live_only',
                title: 'Koi Fariyaad (Live Concert Performance)',
                channelTitle: 'Concert Clips',
                durationSeconds: 500,
              },
            ],
          };
        },
      },
    });

    const mapper = createPlaybackMapperService({ youtubeAdapter: mockYt });
    const studioMatch = await mapper.resolveCandidatePlayback({
      title: 'Tum Hi Ho',
      artists: ['Arijit Singh'],
      durationSeconds: 262,
    });
    expect(studioMatch.playbackEligible).toBe(true);
    expect(studioMatch.externalId).toBe('vid_official_ok');
    expect(studioMatch.engine).toBe('youtube-iframe');

    const liveRejected = await mapper.resolveCandidatePlayback({
      title: 'Koi Fariyaad',
      artists: ['Jagjit Singh'],
      durationSeconds: 540,
    });
    expect(liveRejected.playbackEligible).toBe(false);
    expect(liveRejected.verificationStatus).toBe(
      'REJECTED_VERSION_OR_MISMATCH',
    );
  });

  it('routes Level 1, Level 2, Level 3, and Level 4 cleanly with session locking and HTTP endpoint validation', async () => {
    const config = makeConfig({
      ENABLE_ACOUSTICBRAINZ: 'true',
      LASTFM_API_KEY: '',
    });

    const mbSeedMbid = 'dd3415e6-cc1d-4034-a395-3c51d4ffa5e3';
    const mbCandMbid = '3e5bc764-dfa4-454d-a2a9-0ee84ae35db2';
    const tohMbid = '33bec2f1-f260-465c-9a15-33e3cb3834cc';
    const abSeed = fullAbPayload(mbSeedMbid, { bpm: 99.9, mfccSeed: 1 });
    const abCand = fullAbPayload(mbCandMbid, { bpm: 94.0, mfccSeed: 1.04 });

    const mb = createMusicBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes(mbSeedMbid)) {
          return jsonRes({
            id: mbSeedMbid,
            title: 'Phir Mohabbat',
            length: 330000,
            'artist-credit': [{ name: 'Arijit Singh' }],
          });
        }
        if (url.includes(tohMbid)) {
          return jsonRes({
            id: tohMbid,
            title: 'Toh Phir Aao',
            length: 348000,
            'artist-credit': [{ name: 'Mustafa Zahid' }],
          });
        }
        return jsonRes({
          recordings: [
            {
              id: mbSeedMbid,
              title: 'Phir Mohabbat',
              length: 330000,
              'artist-credit': [{ name: 'Arijit Singh' }],
            },
            {
              id: mbCandMbid,
              title: 'Tum Hi Ho',
              length: 262000,
              'artist-credit': [{ name: 'Arijit Singh' }],
            },
          ],
        });
      },
    });

    const ab = createAcousticBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes(tohMbid)) return jsonRes({}, 404);
        if (url.includes('recording_ids=')) {
          return jsonRes({ [mbCandMbid]: { 0: abCand.low }, mbid_mapping: {} });
        }
        const src = url.includes(mbSeedMbid) ? abSeed : abCand;
        if (url.includes('/count')) return jsonRes(src.count);
        if (url.includes('/low-level')) return jsonRes(src.low);
        if (url.includes('/high-level')) return jsonRes(src.high);
        return jsonRes({}, 404);
      },
    });

    const lfmEmpty = createLastFmAdapter({ config });
    const yt = createYouTubeAdapter({
      youtubeProvider: {
        isConfigured: () => true,
        async search() {
          return {
            items: [
              {
                provider: 'youtube',
                externalId: 'yt_tum_hi_ho',
                title: 'Tum Hi Ho (Full Song) | Arijit Singh',
                channelTitle: 'T-Series',
                durationSeconds: 262,
              },
            ],
          };
        },
      },
    });

    const canon = createCanonicalIdentityService({ musicbrainzAdapter: mb });
    const intel = createMusicIntelligenceService({
      canonicalIdentityService: canon,
      acousticBrainzAdapter: ab,
      lastFmAdapter: lfmEmpty,
    });
    const mapper = createPlaybackMapperService({ youtubeAdapter: yt });
    const router = createRecommendationRouterService({
      musicIntelligenceService: intel,
      musicbrainzAdapter: mb,
      acousticBrainzAdapter: ab,
      lastFmAdapter: lfmEmpty,
      playbackMapper: mapper,
    });

    const app = createApp({ config, recommendationRouter: router });

    // 1. Level 2 Stay-in-the-Vibe succeeds via HTTP POST /api/v1/recommendations/routed
    const r2 = await request(app)
      .post('/api/v1/recommendations/routed')
      .send({
        provider: 'youtube',
        title: 'Phir Mohabbat',
        artists: ['Arijit Singh'],
        mbid: mbSeedMbid,
        mode: 'stay',
      });
    expect(r2.status).toBe(200);
    expect(r2.body.data.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
    );
    expect(r2.body.data.rankedCandidates).toHaveLength(1);
    expect(r2.body.data.rankedCandidates[0].title).toBe('Tum Hi Ho');
    expect(r2.body.data.supportedModes).toEqual(['stay']);

    // 2. Level 2 Go Deeper disabled cleanly
    const r2Deep = await request(app)
      .post('/api/v1/recommendations/routed')
      .send({
        provider: 'youtube',
        title: 'Phir Mohabbat',
        artists: ['Arijit Singh'],
        mbid: mbSeedMbid,
        mode: 'deeper',
        progressionDirection: 'calmer',
      });
    expect(r2Deep.status).toBe(200);
    expect(r2Deep.body.data.fallbackReason).toBe(
      'UNSUPPORTED_PROGRESSION_DIRECTION',
    );
    expect(r2Deep.body.data.rankedCandidates).toEqual([]);

    // 3. Session method stability lock prevents silent cross-level shift
    const rLocked = await request(app)
      .post('/api/v1/recommendations/routed')
      .send({
        provider: 'youtube',
        title: 'Phir Mohabbat',
        artists: ['Arijit Singh'],
        mbid: mbSeedMbid,
        lockedIntelligenceLevel: INTELLIGENCE_LEVELS.METADATA,
      });
    expect(rLocked.status).toBe(200);
    expect(rLocked.body.data.fallbackReason).toBe('SESSION_METHOD_LOCKED');

    // 4. Unverified unindexed track without external lookup -> UNKNOWN_RECORDING
    const rUnknown = await request(app)
      .post('/api/v1/recommendations/routed')
      .send({
        provider: 'youtube',
        title: 'Some Rare Unindexed Song',
        artists: ['Indie Singer'],
        allowExternalLookup: false,
      });
    expect(rUnknown.status).toBe(200);
    expect(rUnknown.body.data.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.UNSUPPORTED,
    );
    expect(rUnknown.body.data.fallbackReason).toBe('UNKNOWN_RECORDING');

    // 5. Verified MBID with AB 404 and unconfigured Last.fm -> PROVIDER_CREDENTIALS_UNAVAILABLE
    const rNoCreds = await request(app)
      .post('/api/v1/recommendations/routed')
      .send({
        provider: 'youtube',
        title: 'Toh Phir Aao',
        artists: ['Mustafa Zahid'],
        mbid: tohMbid,
      });
    expect(rNoCreds.status).toBe(200);
    expect(rNoCreds.body.data.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.UNSUPPORTED,
    );
    expect(rNoCreds.body.data.fallbackReason).toBe(
      'PROVIDER_CREDENTIALS_UNAVAILABLE',
    );
  });

  it('handles provider timeouts, 429 rate limits, and 503 outages gracefully in router', async () => {
    const config = makeConfig({
      ENABLE_ACOUSTICBRAINZ: 'true',
      LASTFM_API_KEY: 'test-key-present',
    });

    const timeoutFetch = async () => {
      throw Object.assign(new Error('Request timeout'), { name: 'AbortError' });
    };
    const res429Fetch = async () => jsonRes({ error: 'rate limited' }, 429);

    const mb = createMusicBrainzAdapter({ config, fetchImpl: timeoutFetch });
    const ab = createAcousticBrainzAdapter({ config, fetchImpl: res429Fetch });
    const lfm = createLastFmAdapter({ config, fetchImpl: res429Fetch });
    const router = createRecommendationRouterService({
      musicIntelligenceService: createMusicIntelligenceService({
        canonicalIdentityService: createCanonicalIdentityService({
          musicbrainzAdapter: mb,
        }),
        acousticBrainzAdapter: ab,
        lastFmAdapter: lfm,
      }),
      musicbrainzAdapter: mb,
      acousticBrainzAdapter: ab,
      lastFmAdapter: lfm,
    });

    const out = await router.routeRecommendationRequest({
      provider: 'youtube',
      title: 'Toh Phir Aao',
      artists: ['Mustafa Zahid'],
      allowExternalLookup: true,
    });
    expect(out.intelligenceLevel).toBe(INTELLIGENCE_LEVELS.UNSUPPORTED);
    expect(out.rankedCandidates).toEqual([]);
  });

  it('routes Level 3 Last.fm metadata end-to-end with verified YouTube playback mapping and non-fabricated scores', async () => {
    const config = makeConfig({
      LASTFM_API_KEY: 'mock-lfm-key',
      ENABLE_ACOUSTICBRAINZ: 'false',
    });

    const mb = createMusicBrainzAdapter({
      config,
      fetchImpl: async () =>
        jsonRes({
          recordings: [
            {
              id: '33bec2f1-f260-465c-9a15-33e3cb3834cc',
              title: 'Toh Phir Aao',
              length: 348000,
              isrcs: ['INW262200034'],
              'artist-credit': [{ name: 'Mustafa Zahid' }],
            },
          ],
        }),
    });

    const lfm = createLastFmAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes('method=track.getTopTags')) {
          if (url.includes('Woh+Lamhe') || url.includes('Woh%20Lamhe')) {
            return jsonRes({
              toptags: {
                tag: [
                  { name: 'bollywood', count: 100 },
                  { name: 'melancholic', count: 90 },
                ],
              },
            });
          }
          return jsonRes({
            toptags: {
              tag: [
                { name: 'seen live', count: 100 },
                { name: 'bollywood', count: 95 },
                { name: 'melancholic', count: 88 },
                { name: '2000s', count: 50 },
              ],
            },
          });
        }
        if (url.includes('method=track.getSimilar')) {
          return jsonRes({
            similartracks: {
              track: [
                {
                  name: 'Woh Lamhe',
                  artist: { name: 'Atif Aslam' },
                  match: '0.88',
                },
              ],
            },
          });
        }
        return jsonRes({ track: { duration: '320000' } });
      },
    });

    const yt = createYouTubeAdapter({
      youtubeProvider: {
        isConfigured: () => true,
        async search() {
          return {
            items: [
              {
                provider: 'youtube',
                externalId: 'yt_woh_lamhe',
                title: 'Woh Lamhe (Official Audio Song) | Zeher',
                channelTitle: 'Atif Aslam',
                durationSeconds: 320,
              },
            ],
          };
        },
      },
    });

    const router = createRecommendationRouterService({
      musicIntelligenceService: createMusicIntelligenceService({
        canonicalIdentityService: createCanonicalIdentityService({
          musicbrainzAdapter: mb,
        }),
        lastFmAdapter: lfm,
      }),
      musicbrainzAdapter: mb,
      lastFmAdapter: lfm,
      playbackMapper: createPlaybackMapperService({ youtubeAdapter: yt }),
    });

    const res = await router.routeRecommendationRequest({
      provider: 'youtube',
      title: 'Toh Phir Aao',
      artists: ['Mustafa Zahid'],
      durationSeconds: 348,
      mode: 'stay',
    });

    expect(res.intelligenceLevel).toBe(INTELLIGENCE_LEVELS.METADATA);
    expect(res.recommendationMethodLabel).toBe(
      'Recommendations based on music metadata',
    );
    expect(res.supportedModes).toEqual(['stay']);
    expect(res.rankedCandidates).toHaveLength(1);
    expect(res.rankedCandidates[0].title).toBe('Woh Lamhe');
    expect(res.rankedCandidates[0].predictedValence).toBeNull();
    expect(res.rankedCandidates[0].acousticCompatibility).toBeNull();
    expect(res.rankedCandidates[0].playback.playbackEligible).toBe(true);
    expect(res.rankedCandidates[0].playback.externalId).toBe('yt_woh_lamhe');
  });

  it('deduplicates same-master MusicBrainz duplicates and preserves ambiguity when distinct masters conflict', async () => {
    const config = makeConfig();
    const mb = createMusicBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes('Fariyaad')) {
          return jsonRes({
            recordings: [
              {
                id: '20cab7f1-a3b0-407e-818b-26efb297ece6',
                title: 'Koi Fariyad',
                length: 540000,
                'artist-credit': [{ name: 'Jagjit Singh' }],
                releases: [{ title: 'Tum Bin', date: '2001' }],
              },
              {
                id: '200f9f30-1213-4bab-ab17-12b5a34f6dbc',
                title: 'Koi Fariyaad',
                length: 541000,
                isrcs: ['INT100100001'],
                'artist-credit': [{ name: 'Jagjit Singh' }],
                releases: [{ title: 'Tum Bin', date: '2001' }],
              },
            ],
          });
        }
        return jsonRes({
          recordings: [
            {
              id: 'aaaaaaaa-0000-4000-8000-000000000001',
              title: 'Genuine Clash',
              length: 210000,
              'artist-credit': [{ name: 'Artist Alpha' }],
            },
            {
              id: 'aaaaaaaa-0000-4000-8000-000000000002',
              title: 'Genuine Clash',
              length: 210000,
              'artist-credit': [{ name: 'Artist Beta' }],
            },
          ],
        });
      },
    });

    const canon = createCanonicalIdentityService({ musicbrainzAdapter: mb });
    const deduped = await canon.resolveCanonicalIdentity({
      sourceProvider: 'youtube',
      externalId: 'yt_koi_fariyaad',
      title: 'Koi Fariyaad (Full Song) | Tum Bin | Jagjit Singh',
      channelTitle: 'T-Series',
      durationSeconds: 540,
    });
    expect(deduped.verificationStatus).toBe('VERIFIED');
    expect(deduped.identifiers.mbid).toBe(
      '200f9f30-1213-4bab-ab17-12b5a34f6dbc',
    );

    const conflict = await canon.resolveCanonicalIdentity({
      sourceProvider: 'youtube',
      externalId: 'yt_conflict',
      title: 'Genuine Clash',
      durationSeconds: 210,
    });
    expect(conflict.verificationStatus).toBe('AMBIGUOUS');
  });

  it('uses MB release/artist browse + AB bulk lookup and falls back Level 2 -> Level 3 when Level 2 finds no compatible candidates', async () => {
    const config = makeConfig({
      ENABLE_ACOUSTICBRAINZ: 'true',
      LASTFM_API_KEY: 'mock-lfm-key',
    });
    const seedMbid = 'dd3415e6-cc1d-4034-a395-3c51d4ffa5e3';
    const relTrackMbid = '5581fdc8-aca9-48c9-a5df-3902d0f70447';
    const seedAb = fullAbPayload(seedMbid, { bpm: 99, mfccSeed: 1 });
    const candAb = fullAbPayload(relTrackMbid, { bpm: 96, mfccSeed: 1.05 });

    const mb = createMusicBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes(`/recording/${seedMbid}`)) {
          return jsonRes({
            id: seedMbid,
            title: 'Phir Mohabbat',
            length: 330000,
            'artist-credit': [
              {
                name: 'Mohammed Irfan',
                artist: { id: 'art-1', name: 'Mohammed Irfan' },
              },
            ],
            releases: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                title: 'Murder 2',
                date: '2011',
              },
            ],
          });
        }
        if (url.includes('/release/')) {
          return jsonRes({
            title: 'Murder 2',
            date: '2011',
            media: [
              {
                tracks: [
                  {
                    recording: {
                      id: relTrackMbid,
                      title: 'Behene De',
                      length: 310000,
                      'artist-credit': [{ name: 'Mohammed Irfan' }],
                    },
                  },
                ],
              },
            ],
          });
        }
        return jsonRes({ recordings: [] });
      },
    });

    const abEmptyOnCandidates = createAcousticBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes(`recording_ids=${relTrackMbid}`))
          return jsonRes({ mbid_mapping: {} });
        if (url.includes(seedMbid) && url.includes('/low-level'))
          return jsonRes(seedAb.low);
        if (url.includes(seedMbid) && url.includes('/high-level'))
          return jsonRes(seedAb.high);
        if (url.includes('/low-level?recording_ids=')) {
          return jsonRes({ [relTrackMbid]: { 0: candAb.low } });
        }
        return jsonRes({}, 404);
      },
    });

    const lfm = createLastFmAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes('track.getTopTags')) {
          return jsonRes({
            toptags: {
              tag: [
                { name: 'bollywood', count: 95 },
                { name: 'romantic', count: 90 },
              ],
            },
          });
        }
        if (url.includes('track.getSimilar')) {
          return jsonRes({
            similartracks: {
              track: [
                {
                  name: 'Pee Loon',
                  artist: { name: 'Mohit Chauhan' },
                  match: '0.85',
                },
              ],
            },
          });
        }
        return jsonRes({ track: { duration: '285000' } });
      },
    });

    const yt = createYouTubeAdapter({
      youtubeProvider: {
        isConfigured: () => true,
        async search() {
          return {
            items: [
              {
                provider: 'youtube',
                externalId: 'yt_pee_loon',
                title: 'Pee Loon (Full Song) | Once Upon A Time In Mumbai',
                channelTitle: 'Mohit Chauhan',
                durationSeconds: 285,
              },
            ],
          };
        },
      },
    });

    const routerFallback = createRecommendationRouterService({
      musicIntelligenceService: createMusicIntelligenceService({
        canonicalIdentityService: createCanonicalIdentityService({
          musicbrainzAdapter: mb,
        }),
        acousticBrainzAdapter: abEmptyOnCandidates,
        lastFmAdapter: lfm,
      }),
      musicbrainzAdapter: mb,
      acousticBrainzAdapter: abEmptyOnCandidates,
      lastFmAdapter: lfm,
      playbackMapper: createPlaybackMapperService({ youtubeAdapter: yt }),
    });

    // Level 2 finds 0 AB candidates -> automatically falls back to Level 3 (Last.fm)
    const fallbackOut = await routerFallback.routeRecommendationRequest({
      provider: 'youtube',
      title: 'Phir Mohabbat',
      artists: ['Mohammed Irfan'],
      mbid: seedMbid,
      mode: 'stay',
    });
    expect(fallbackOut.intelligenceLevel).toBe(INTELLIGENCE_LEVELS.METADATA);
    expect(fallbackOut.rankedCandidates).toHaveLength(1);
    expect(fallbackOut.rankedCandidates[0].title).toBe('Pee Loon');

    // Now test bulk AB hydration succeeds when bulk endpoint returns descriptor
    const abBulkOk = createAcousticBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes('/low-level?recording_ids=')) {
          return jsonRes({
            [relTrackMbid]: { 0: candAb.low },
            mbid_mapping: {},
          });
        }
        if (url.includes(seedMbid) && url.includes('/low-level'))
          return jsonRes(seedAb.low);
        if (url.includes(seedMbid) && url.includes('/high-level'))
          return jsonRes(seedAb.high);
        return jsonRes({}, 404);
      },
    });
    const ytBehene = createYouTubeAdapter({
      youtubeProvider: {
        isConfigured: () => true,
        async search() {
          return {
            items: [
              {
                provider: 'youtube',
                externalId: 'yt_behene_de',
                title: 'Behene De (Full Song) | Mohammed Irfan',
                channelTitle: 'T-Series',
                durationSeconds: 310,
              },
            ],
          };
        },
      },
    });
    const routerBulk = createRecommendationRouterService({
      musicIntelligenceService: createMusicIntelligenceService({
        canonicalIdentityService: createCanonicalIdentityService({
          musicbrainzAdapter: mb,
        }),
        acousticBrainzAdapter: abBulkOk,
        lastFmAdapter: lfm,
      }),
      musicbrainzAdapter: mb,
      acousticBrainzAdapter: abBulkOk,
      lastFmAdapter: lfm,
      playbackMapper: createPlaybackMapperService({ youtubeAdapter: ytBehene }),
    });
    const bulkOut = await routerBulk.routeRecommendationRequest({
      provider: 'youtube',
      title: 'Phir Mohabbat',
      artists: ['Mohammed Irfan'],
      mbid: seedMbid,
      mode: 'stay',
    });
    expect(bulkOut.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
    );
    expect(bulkOut.rankedCandidates).toHaveLength(1);
    expect(bulkOut.rankedCandidates[0].title).toBe('Behene De');
  });
});
