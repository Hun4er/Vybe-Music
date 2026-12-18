import { randomBytes } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  models,
  CanonicalRecording,
  RecordingMapping,
  AudioAuthorizationRecord,
  MusicIntelligenceRecord,
  FeatureExtractionJob,
} from '../src/models/index.js';
import {
  PERMISSION_KEYS,
  buildAuthorizationMatrix,
  validateProviderAdapter,
} from '../src/providers/providerContract.js';
import { createMusicBrainzAdapter } from '../src/providers/musicbrainz/musicbrainz.adapter.js';
import { createAcousticBrainzAdapter } from '../src/providers/acousticbrainz/acousticbrainz.adapter.js';
import { createLastFmAdapter } from '../src/providers/lastfm/lastfm.adapter.js';
import { createJamendoAdapter } from '../src/providers/jamendo/jamendo.adapter.js';
import { createYouTubeAdapter } from '../src/providers/youtube/youtube.adapter.js';
import { createResearchCatalogAdapter } from '../src/providers/research/researchCatalog.adapter.js';
import { createProviderRegistryService } from '../src/services/providerRegistry.service.js';
import {
  cleanProviderTitle,
  createCanonicalIdentityService,
  extractVersionProfile,
} from '../src/services/canonicalIdentity.service.js';
import {
  INTELLIGENCE_LEVELS,
  createMusicIntelligenceService,
} from '../src/services/musicIntelligence.service.js';

function jsonResponse(data, status = 200) {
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

function makeTestConfig(overrides = {}) {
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

function makeFakeEligibilityService() {
  const catalog = new Map([
    [
      'deam_101',
      {
        research_track_id: 'deam_101',
        recording_group_id: 'grp_deam_101',
        dataset_id: 'deam',
        title: 'Ambient Sunset',
        artists: ['DEAM Composer'],
        duration_seconds: 45,
        license: 'CC BY-NC 4.0',
        playback_eligibility: 'playable',
        boundary_status: 'authentic_full_track',
        reliability_tier: 'high',
        ood_warning: false,
      },
    ],
    [
      'fma_999',
      {
        research_track_id: 'fma_999',
        recording_group_id: 'grp_fma_999',
        dataset_id: 'fma_small',
        title: 'Sampling Sample',
        artists: ['Restricted Artist'],
        duration_seconds: 30,
        license: 'Sampling Plus 1.0',
        playback_eligibility: 'playback_restricted',
        boundary_status: 'excerpt_fixed_window',
        reliability_tier: 'moderate',
        ood_warning: false,
      },
    ],
  ]);

  return {
    getEntryById: async (id) => catalog.get(id) ?? null,
    getTrackRecord: async (id) => catalog.get(id) ?? null,
    searchCatalog: async () => ({
      items: [...catalog.values()],
      total: catalog.size,
    }),
    getCachedCoverage: () => ({
      corpusSize: 2802,
      playableCount: 2797,
      restrictedCount: 5,
      unavailableCount: 0,
    }),
  };
}

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), {
    dbName: 'vybe_isolated_phase85_cp2_tests',
  });
  await Promise.all(models.map((m) => m.init()));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    CanonicalRecording.deleteMany({}),
    RecordingMapping.deleteMany({}),
    AudioAuthorizationRecord.deleteMany({}),
    MusicIntelligenceRecord.deleteMany({}),
    FeatureExtractionJob.deleteMany({}),
  ]);
});

describe('Phase 8.5 Checkpoint 2 — Provider-Independent Architecture & Identity', () => {
  it('validates all 6 provider adapters, capability matrix, and zero credential leaks', async () => {
    const config = makeTestConfig({
      LASTFM_API_KEY: 'super-secret-lastfm-key',
      JAMENDO_CLIENT_ID: 'super-secret-jamendo-id',
      ACOUSTID_API_KEY: 'super-secret-acoustid-key',
    });
    const eligibility = makeFakeEligibilityService();

    const adapters = [
      createResearchCatalogAdapter({ eligibilityService: eligibility }),
      createYouTubeAdapter({ youtubeProvider: { isConfigured: () => false } }),
      createMusicBrainzAdapter({
        config,
        fetchImpl: async () => jsonResponse({}),
      }),
      createAcousticBrainzAdapter({
        config,
        fetchImpl: async () => jsonResponse({}),
      }),
      createLastFmAdapter({ config, fetchImpl: async () => jsonResponse({}) }),
      createJamendoAdapter({ config, fetchImpl: async () => jsonResponse({}) }),
    ];

    for (const adapter of adapters) {
      expect(() => validateProviderAdapter(adapter)).not.toThrow();
    }

    const registry = createProviderRegistryService(adapters);
    expect(registry.listProviders()).toHaveLength(6);

    const app = createApp({ config, providerRegistry: registry });
    const res = await request(app).get('/api/v1/music-intelligence/providers');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.providers).toHaveLength(6);

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('super-secret-lastfm-key');
    expect(serialized).not.toContain('super-secret-jamendo-id');
    expect(serialized).not.toContain('super-secret-acoustid-key');
  });

  it('degrades gracefully when credentials are empty and when external providers return 503/timeout', async () => {
    const unconfigured = makeTestConfig({
      LASTFM_API_KEY: '',
      JAMENDO_CLIENT_ID: '',
      ACOUSTID_API_KEY: '',
    });

    const lfmEmpty = createLastFmAdapter({ config: unconfigured });
    const jamEmpty = createJamendoAdapter({ config: unconfigured });
    expect(lfmEmpty.isConfigured()).toBe(false);
    expect(jamEmpty.isConfigured()).toBe(false);
    expect(
      await lfmEmpty.getTrackEvidence({
        track: 'Phir Mohabbat',
        artist: 'Arijit',
      }),
    ).toBeNull();
    expect(await jamEmpty.searchTracks('calm')).toEqual({
      items: [],
      provider: 'jamendo',
      configured: false,
    });

    const failingFetch = async () => {
      throw Object.assign(new Error('Simulated network timeout'), {
        name: 'AbortError',
      });
    };
    const res503Fetch = async () =>
      jsonResponse({ error: 'service unavailable' }, 503);

    const mbTimeout = createMusicBrainzAdapter({
      config: unconfigured,
      fetchImpl: failingFetch,
    });
    const ab503 = createAcousticBrainzAdapter({
      config: makeTestConfig({ ENABLE_ACOUSTICBRAINZ: 'true' }),
      fetchImpl: res503Fetch,
    });

    expect(
      await mbTimeout.searchRecordings({
        title: 'Tum Hi Ho',
        artist: 'Arijit Singh',
      }),
    ).toEqual([]);
    expect(
      await ab503.fetchDescriptorsByMbid(
        '3e5bc764-dfa4-454d-a2a9-0ee84ae35db2',
      ),
    ).toBeNull();
  });

  it('enforces fail-closed 10-flag AudioAuthorizationRecord rules across providers and licenses', () => {
    const deam = buildAuthorizationMatrix({
      provider: 'research-audio',
      playbackEligibility: 'playable',
      licenseInfo: {
        localResearchPlayable: true,
        publicStreamingPolicy: 'local_research_only',
        noncommercialOnly: true,
      },
    });
    expect(deam.permissions.audioAnalysisAllowed).toBe(true);
    expect(deam.permissions.localPlaybackAllowed).toBe(true);
    expect(deam.permissions.publicPlaybackAllowed).toBe(false);
    expect(deam.permissions.redistributionAllowed).toBe(false);

    const samplingPlus = buildAuthorizationMatrix({
      provider: 'research-audio',
      playbackEligibility: 'playback_restricted',
      licenseInfo: {
        localResearchPlayable: false,
        publicStreamingPolicy: 'blocked_sampling_plus',
      },
    });
    for (const k of PERMISSION_KEYS) {
      expect(samplingPlus.permissions[k]).toBe(false);
    }

    const jamendoDeniedDownload = buildAuthorizationMatrix({
      provider: 'jamendo',
      audiodownloadAllowed: false,
      licenseInfo: { localResearchPlayable: true, noncommercialOnly: true },
    });
    expect(jamendoDeniedDownload.permissions.audioAcquisitionAllowed).toBe(
      false,
    );
    expect(jamendoDeniedDownload.permissions.audioAnalysisAllowed).toBe(false);
    expect(jamendoDeniedDownload.permissions.localPlaybackAllowed).toBe(true);

    const jamendoAllowedDownload = buildAuthorizationMatrix({
      provider: 'jamendo',
      audiodownloadAllowed: true,
      licenseInfo: { localResearchPlayable: true, noncommercialOnly: false },
    });
    expect(jamendoAllowedDownload.permissions.audioAcquisitionAllowed).toBe(
      true,
    );
    expect(jamendoAllowedDownload.permissions.audioAnalysisAllowed).toBe(true);

    const yt = buildAuthorizationMatrix({ provider: 'youtube' });
    expect(yt.permissions.audioAcquisitionAllowed).toBe(false);
    expect(yt.permissions.audioAnalysisAllowed).toBe(false);
    expect(yt.permissions.localPlaybackAllowed).toBe(true);

    const unknown = buildAuthorizationMatrix({ provider: 'unknown' });
    for (const k of PERMISSION_KEYS) {
      expect(unknown.permissions[k]).toBe(false);
    }
  });

  it('resolves research corpus tracks to Level 1 full acoustic and gates Sampling Plus', async () => {
    const eligibility = makeFakeEligibilityService();
    const canonicalIdentityService = createCanonicalIdentityService({
      eligibilityService: eligibility,
    });
    const intel = createMusicIntelligenceService({
      canonicalIdentityService,
      eligibilityService: eligibility,
    });

    const deamRes = await intel.resolveIntelligence({
      provider: 'research-audio',
      externalId: 'deam_101',
    });
    expect(deamRes.intelligenceLevel).toBe(INTELLIGENCE_LEVELS.FULL_ACOUSTIC);
    expect(deamRes.confidenceInformation.goDeeperSupported).toBe(true);
    expect(deamRes.playbackEligibility).toBe('playable');

    const storedAuth = await AudioAuthorizationRecord.findOne({
      provider: 'research-audio',
      externalId: 'deam_101',
    }).lean();
    expect(storedAuth?.permissions?.localPlaybackAllowed).toBe(true);
    expect(storedAuth?.permissions?.publicPlaybackAllowed).toBe(false);

    const restricted = await intel.resolveIntelligence({
      provider: 'research-audio',
      externalId: 'fma_999',
    });
    expect(restricted.playbackEligibility).toBe('playback_restricted');
    expect(restricted.permissions.localPlaybackAllowed).toBe(false);
  });

  it('verifies exact ISRC and studio YouTube -> MBID -> AcousticBrainz Level 2 without mixing 212-dim VYBE features', async () => {
    const mbid = 'dd3415e6-cc1d-4034-a395-3c51d4ffa5e3';
    const isrc = 'INS181101313';
    const config = makeTestConfig({ ENABLE_ACOUSTICBRAINZ: 'true' });

    const mbAdapter = createMusicBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes(`isrc=${isrc}`) || url.includes('query=')) {
          return jsonResponse({
            recordings: [
              {
                id: mbid,
                title: 'Phir Mohabbat',
                length: 330000,
                disambiguation: '',
                score: 100,
                isrcs: [isrc],
                'artist-credit': [
                  { name: 'Mohammed Irfan' },
                  { name: 'Arijit Singh' },
                ],
              },
            ],
          });
        }
        return jsonResponse({ recordings: [] });
      },
    });

    const abAdapter = createAcousticBrainzAdapter({
      config,
      fetchImpl: async (url) => {
        if (url.includes('/low-level')) {
          return jsonResponse({
            rhythm: { bpm: 92.5, danceability: 0.41 },
            tonal: {
              key_key: 'F',
              key_scale: 'minor',
              chords_changes_rate: 0.12,
            },
            lowlevel: { average_loudness: -11.4, dynamic_complexity: 4.1 },
          });
        }
        if (url.includes('/high-level')) {
          return jsonResponse({
            highlevel: {
              mood_sad: { value: 'sad', probability: 0.78 },
              mood_happy: { value: 'not_happy', probability: 0.85 },
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    expect(
      cleanProviderTitle(
        'Phir Mohabbat (Full Video Song) | Murder 2 | T-Series',
      ),
    ).toBe('Phir Mohabbat');

    const canonicalIdentityService = createCanonicalIdentityService({
      musicbrainzAdapter: mbAdapter,
    });
    const intel = createMusicIntelligenceService({
      canonicalIdentityService,
      acousticBrainzAdapter: abAdapter,
    });

    const byIsrc = await canonicalIdentityService.resolveCanonicalIdentity({
      provider: 'musicbrainz',
      externalId: 'track-isrc-1',
      title: 'Phir Mohabbat',
      artists: ['Arijit Singh'],
      isrc,
      durationSeconds: 330,
    });
    expect(byIsrc.verificationStatus).toBe('VERIFIED');
    expect(byIsrc.identifiers.mbid).toBe(mbid);

    const resolved = await intel.resolveIntelligence(
      {
        provider: 'youtube',
        externalId: 'yt_phir_mohabbat',
        title: 'Phir Mohabbat (Full Video Song) | Murder 2',
        artists: ['Arijit Singh'],
        durationSeconds: 331,
      },
      { allowExternalLookup: true },
    );

    expect(resolved.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.PARTIAL_FEATURES,
    );
    expect(resolved.confidenceInformation.goDeeperSupported).toBe(false);
    expect(resolved.missingFeatureGroups).toContain('vybe_212_acoustic');
    expect(resolved.partialFeatures.bpm).toBe(92.5);
    expect(resolved.permissions.audioAnalysisAllowed).toBe(false);
    expect(resolved.playbackEligibility).toBe('external_stream_only');
  });

  it('strictly rejects cover/remix/live/lofi vs studio mismatches and ambiguous multi-candidates', async () => {
    expect(
      extractVersionProfile('Tum Hi Ho (Unplugged Cover)').recordingType,
    ).toBe('cover');
    expect(extractVersionProfile('Tum Hi Ho Lo-Fi Remix').recordingType).toBe(
      'remix',
    );
    expect(
      extractVersionProfile('Phir Mohabbat (Live at Wembley)').recordingType,
    ).toBe('live');

    const mbAdapter = createMusicBrainzAdapter({
      config: makeTestConfig(),
      fetchImpl: async () =>
        jsonResponse({
          recordings: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              title: 'Tum Hi Ho',
              length: 262000,
              disambiguation: '',
              'artist-credit': [{ name: 'Arijit Singh' }],
            },
            {
              id: '22222222-2222-4222-8222-222222222222',
              title: 'Tum Hi Ho',
              length: 261000,
              disambiguation: '',
              'artist-credit': [{ name: 'Arijit Singh' }],
            },
          ],
        }),
    });

    const canonicalIdentityService = createCanonicalIdentityService({
      musicbrainzAdapter: mbAdapter,
    });

    const coverResult = await canonicalIdentityService.resolveCanonicalIdentity(
      {
        provider: 'youtube',
        externalId: 'yt_cover_1',
        title: 'Tum Hi Ho (Acoustic Cover by Indie Singer)',
        artists: ['Indie Singer'],
        durationSeconds: 240,
      },
      { allowExternalLookup: true },
    );
    expect(coverResult.verificationStatus).not.toBe('VERIFIED');

    const ambiguous = await canonicalIdentityService.resolveCanonicalIdentity(
      {
        provider: 'youtube',
        externalId: 'yt_ambig_1',
        title: 'Tum Hi Ho',
        artists: ['Arijit Singh'],
        durationSeconds: 262,
      },
      { allowExternalLookup: true },
    );
    expect(ambiguous.verificationStatus).toBe('AMBIGUOUS');
  });

  it('resolves Last.fm Level 3 metadata fallback with bounded TTL cache and no permanent DB mirroring', async () => {
    let fetchCalls = 0;
    const config = makeTestConfig({
      LASTFM_API_KEY: 'lfm-test-key',
      LASTFM_CACHE_TTL_SECONDS: 600,
      LASTFM_CACHE_MAX_BYTES: 1048576,
    });

    const lfmAdapter = createLastFmAdapter({
      config,
      maxBytes: 700,
      fetchImpl: async (url) => {
        fetchCalls += 1;
        if (url.includes('method=track.getTopTags')) {
          return jsonResponse({
            toptags: {
              tag: [
                { name: 'bollywood', count: 100 },
                { name: 'melancholic', count: 80 },
              ],
            },
          });
        }
        return jsonResponse({
          similartracks: {
            track: [
              {
                name: 'Woh Lamhe',
                artist: { name: 'Atif Aslam' },
                match: '0.88',
              },
              {
                name: 'Aadat',
                artist: { name: 'Atif Aslam' },
                match: '0.82',
              },
            ],
          },
        });
      },
    });

    const mbAdapter = createMusicBrainzAdapter({
      config,
      fetchImpl: async () =>
        jsonResponse({
          recordings: [
            {
              id: '33bec2f1-f260-465c-9a15-33e3cb3834cc',
              title: 'Toh Phir Aao',
              length: 345000,
              isrcs: ['INW262200034'],
              'artist-credit': [{ name: 'Mustafa Zahid' }],
            },
          ],
        }),
    });

    const abAdapter = createAcousticBrainzAdapter({
      config: makeTestConfig({ ENABLE_ACOUSTICBRAINZ: 'true' }),
      fetchImpl: async () => jsonResponse({ message: 'Not found' }, 404),
    });

    const canonicalIdentityService = createCanonicalIdentityService({
      musicbrainzAdapter: mbAdapter,
    });
    const intel = createMusicIntelligenceService({
      canonicalIdentityService,
      acousticBrainzAdapter: abAdapter,
      lastFmAdapter: lfmAdapter,
    });

    const resolved = await intel.resolveIntelligence(
      {
        provider: 'youtube',
        externalId: 'yt_toh_phir_aao',
        title: 'Toh Phir Aao (Audio Song)',
        artists: ['Mustafa Zahid'],
        durationSeconds: 345,
      },
      { allowExternalLookup: true },
    );

    expect(resolved.intelligenceLevel).toBe(INTELLIGENCE_LEVELS.METADATA);
    expect(resolved.confidenceInformation.goDeeperSupported).toBe(false);
    expect(resolved.confidenceInformation.userLabel).toBe(
      'Recommendations based on music metadata',
    );
    expect(resolved.metadataEvidence.tags.map((t) => t.name)).toEqual([
      'bollywood',
      'melancholic',
    ]);

    const dbCount = await MusicIntelligenceRecord.countDocuments({});
    expect(dbCount).toBe(0);

    const callsBeforeHit = fetchCalls;
    await lfmAdapter.getTrackEvidence({
      track: 'Toh Phir Aao',
      artist: 'Mustafa Zahid',
      mbid: '33bec2f1-f260-465c-9a15-33e3cb3834cc',
    });
    expect(fetchCalls).toBe(callsBeforeHit);

    await lfmAdapter.getTrackEvidence({
      track: 'Another Song A',
      artist: 'Artist X',
    });
    await lfmAdapter.getTrackEvidence({
      track: 'Another Song B',
      artist: 'Artist Y',
    });
    expect(lfmAdapter.getCacheStats().bytesUsed).toBeLessThanOrEqual(700);
  });

  it('returns Level 4 unsupported cleanly via HTTP endpoint and enforces Zod strict validation', async () => {
    const config = makeTestConfig({ LASTFM_API_KEY: '' });
    const app = createApp({ config });

    const invalidRes = await request(app)
      .post('/api/v1/music-intelligence/resolve')
      .send({ provider: 'youtube', extraUnknownField: 'bad' });
    expect(invalidRes.status).toBe(400);

    const unsupportedRes = await request(app)
      .post('/api/v1/music-intelligence/resolve')
      .send({
        provider: 'youtube',
        externalId: 'yt_obscure_1',
        title: 'Unindexed Indie Session',
        artists: ['Unknown Artist'],
        allowExternalLookup: false,
      });
    expect(unsupportedRes.status).toBe(200);
    expect(unsupportedRes.body.data.intelligenceLevel).toBe(
      INTELLIGENCE_LEVELS.UNSUPPORTED,
    );
    expect(
      unsupportedRes.body.data.confidenceInformation.goDeeperSupported,
    ).toBe(false);
  });

  it('prevents duplicate active/ready FeatureExtractionJob records via partial unique index', async () => {
    await FeatureExtractionJob.create({
      jobId: 'job_failed_0',
      canonicalRecordingId: 'canon_test_1',
      featureSchemaVersion: '1.0.0',
      status: 'FAILED',
      provider: 'jamendo',
      sourceExternalId: 'jam_1',
      failureReason: 'Transient decode error',
    });

    await FeatureExtractionJob.create({
      jobId: 'job_pending_1',
      canonicalRecordingId: 'canon_test_1',
      featureSchemaVersion: '1.0.0',
      status: 'PENDING',
      provider: 'jamendo',
      sourceExternalId: 'jam_1',
    });

    await expect(
      FeatureExtractionJob.create({
        jobId: 'job_extracting_2',
        canonicalRecordingId: 'canon_test_1',
        featureSchemaVersion: '1.0.0',
        status: 'EXTRACTING_FEATURES',
        provider: 'jamendo',
        sourceExternalId: 'jam_1',
      }),
    ).rejects.toMatchObject({ code: 11000 });

    const nextSchema = await FeatureExtractionJob.create({
      jobId: 'job_schema_2',
      canonicalRecordingId: 'canon_test_1',
      featureSchemaVersion: '2.0.0',
      status: 'PENDING',
      provider: 'jamendo',
      sourceExternalId: 'jam_1',
    });
    expect(nextSchema.featureSchemaVersion).toBe('2.0.0');
  });
});
