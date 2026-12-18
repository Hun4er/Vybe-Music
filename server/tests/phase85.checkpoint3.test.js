import path from 'node:path';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  models,
  AudioAuthorizationRecord,
  CatalogVersion,
  FeatureExtractionJob,
  MusicIntelligenceRecord,
  User,
} from '../src/models/index.js';
import { createPlaybackEligibilityService } from '../src/services/playbackEligibility.service.js';
import { createFeatureExtractionJobService } from '../src/services/featureExtractionJob.service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const RESEARCH_ROOT = path.join(REPO_ROOT, 'research');
const VALID_FMA_REL = 'fma_small/fma_small/000/000002.mp3';

function makeConfig() {
  return parseEnv({
    NODE_ENV: 'test',
    CLIENT_URL: 'http://localhost:5173',
    MONGO_URI: 'mongodb://127.0.0.1:27017/vybe_test_placeholder',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    RECOMMENDATION_RESEARCH_ROOT: RESEARCH_ROOT,
  });
}

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), {
    dbName: 'vybe_isolated_phase85_cp3_tests',
  });
  await Promise.all(models.map((m) => m.init()));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

beforeEach(async () => {
  await Promise.all(models.map((m) => m.deleteMany({})));
});

describe('Phase 8.5 Checkpoint 3 — Feature Extraction Jobs & Catalog Invalidation', () => {
  it('completes extraction job lifecycle, prevents duplicates, and invalidates eligibility cache', async () => {
    const config = makeConfig();
    let catalogFetches = 0;
    let ingestCalls = 0;

    const fakeClient = {
      getCatalog: async () => {
        catalogFetches += 1;
        return {
          items: [
            {
              research_track_id: 'fma_small:2',
              dataset_id: 'fma_small',
              title: 'Food',
              artists: ['AWOL'],
              license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
              playback_eligibility: 'playable',
              audio_relative_path: VALID_FMA_REL,
            },
          ],
          total: 1,
          has_more: false,
          corpus_size: 2803,
          playable_count: 2798,
          restricted_count: 5,
        };
      },
      ingestDynamicRecording: async (payload) => {
        ingestCalls += 1;
        return {
          status: 'ok',
          research_track_id: payload.research_track_id,
          canonical_recording_id: payload.canonical_recording_id,
          catalog_version: 'dyn_20261218T000001Z_abc123',
          baseline_count: 2802,
          dynamic_count: 1,
          predicted_valence: 0.14,
          predicted_arousal: 0.31,
          ood_warning: false,
          reliability_tier: 'moderate',
        };
      },
      revokeDynamicRecording: async ({ recording_id }) => ({
        status: 'ok',
        recording_id,
        catalog_version: 'dyn_20261218T000002Z_rev999',
        baseline_count: 2802,
        dynamic_count: 0,
      }),
    };

    const eligibilityService = createPlaybackEligibilityService({
      config,
      engineClient: fakeClient,
    });
    await eligibilityService.ensureLoaded();
    expect(catalogFetches).toBe(1);

    const jobService = createFeatureExtractionJobService({
      engineClient: fakeClient,
      eligibilityService,
    });

    const input = {
      researchTrackId: 'fma_small:2',
      canonicalRecordingId: 'canon:fma_small:2',
      datasetId: 'fma_small',
      title: 'Food',
      artists: ['AWOL'],
      audioPath: VALID_FMA_REL,
      license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
      provider: 'fma_small',
    };

    const first = await jobService.requestExtractionJob(input);
    expect(first.deduplicated).toBe(false);
    expect(first.job.status).toBe('READY');
    expect(ingestCalls).toBe(1);

    // Cache was invalidated -> next ensureLoaded fetches fresh catalog
    await eligibilityService.ensureLoaded();
    expect(catalogFetches).toBe(2);

    // Verify MusicIntelligenceRecord + AudioAuthorizationRecord + CatalogVersion persisted
    const intelDoc = await MusicIntelligenceRecord.findOne({
      canonicalRecordingId: 'canon:fma_small:2',
    }).lean();
    expect(intelDoc?.intelligenceLevel).toBe('LEVEL_1_FULL_ACOUSTIC');
    const authDoc = await AudioAuthorizationRecord.findOne({
      canonicalRecordingId: 'canon:fma_small:2',
    }).lean();
    expect(authDoc?.permissions?.audioAnalysisAllowed).toBe(true);
    const verDoc = await CatalogVersion.findOne({
      versionId: 'dyn_20261218T000001Z_abc123',
    }).lean();
    expect(verDoc?.partition).toBe('dynamic_expansion');
    expect(verDoc?.recordingCount).toBe(1);

    // Second identical request deduplicates without calling Python ingest
    const dup = await jobService.requestExtractionJob(input);
    expect(dup.deduplicated).toBe(true);
    expect(ingestCalls).toBe(1);

    // Revoking dynamic recording invalidates cache and downgrades MusicIntelligenceRecord
    await jobService.revokeDynamicRecording('fma_small:2', {
      reason: 'license_revoked',
    });
    const downgraded = await MusicIntelligenceRecord.findOne({
      canonicalRecordingId: 'canon:fma_small:2',
    }).lean();
    expect(downgraded?.intelligenceLevel).toBe('LEVEL_4_UNSUPPORTED');
    await eligibilityService.ensureLoaded();
    expect(catalogFetches).toBe(3);
  });

  it('rejects Sampling Plus, YouTube, and path traversal attacks fail-closed', async () => {
    const config = makeConfig();
    const eligibilityService = createPlaybackEligibilityService({
      config,
      engineClient: {},
    });
    const jobService = createFeatureExtractionJobService({
      engineClient: { ingestDynamicRecording: async () => ({}) },
      eligibilityService,
    });

    await expect(
      jobService.requestExtractionJob({
        researchTrackId: 'fma_small:sp',
        canonicalRecordingId: 'canon:sp',
        datasetId: 'fma_small',
        title: 'Sampling Plus Track',
        audioPath: VALID_FMA_REL,
        license: 'Sampling Plus 1.0',
        provider: 'fma_small',
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUDIO_ANALYSIS_UNAUTHORIZED',
    });

    await expect(
      jobService.requestExtractionJob({
        researchTrackId: 'yt:bad',
        canonicalRecordingId: 'canon:yt',
        datasetId: 'youtube',
        title: 'YouTube Video',
        audioPath: VALID_FMA_REL,
        license: 'Creative Commons Attribution',
        provider: 'youtube',
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUDIO_ANALYSIS_UNAUTHORIZED',
    });

    await expect(
      jobService.requestExtractionJob({
        researchTrackId: 'fma_small:trav',
        canonicalRecordingId: 'canon:trav',
        datasetId: 'fma_small',
        title: 'Traversal',
        audioPath: '../../configs/datasets.yaml',
        license: 'Creative Commons Attribution',
        provider: 'fma_small',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_AUDIO_PATH' });

    const restrictedCount = await FeatureExtractionJob.countDocuments({
      status: 'RESTRICTED',
    });
    expect(restrictedCount).toBe(3);
  });

  it('does not auto-restart failed jobs and handles cancellation and interrupted recovery', async () => {
    const config = makeConfig();
    const eligibilityService = createPlaybackEligibilityService({
      config,
      engineClient: {},
    });
    let shouldFail = true;
    const jobService = createFeatureExtractionJobService({
      engineClient: {
        ingestDynamicRecording: async (payload) => {
          if (shouldFail) throw new Error('Simulated Python timeout');
          return {
            status: 'ok',
            research_track_id: payload.research_track_id,
            catalog_version: 'dyn_retry_ok',
            baseline_count: 2802,
            dynamic_count: 1,
          };
        },
        revokeDynamicRecording: async () => ({ status: 'ok' }),
      },
      eligibilityService,
    });

    const input = {
      researchTrackId: 'fma_small:2',
      canonicalRecordingId: 'canon:retry_1',
      datasetId: 'fma_small',
      title: 'Food',
      audioPath: VALID_FMA_REL,
      license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
      provider: 'fma_small',
    };

    await expect(jobService.requestExtractionJob(input)).rejects.toThrow(
      'Simulated Python timeout',
    );
    const failedJob = await FeatureExtractionJob.findOne({
      canonicalRecordingId: 'canon:retry_1',
    }).lean();
    expect(failedJob?.status).toBe('FAILED');

    // Without explicit retryFailed=true, refuses auto-restart
    await expect(jobService.requestExtractionJob(input)).rejects.toMatchObject({
      status: 409,
      code: 'EXTRACTION_FAILED_REQUIRES_EXPLICIT_RETRY',
    });

    // Explicit retry succeeds
    shouldFail = false;
    const retried = await jobService.requestExtractionJob(input, {
      retryFailed: true,
    });
    expect(retried.job.status).toBe('READY');
    expect(retried.job.retryCount).toBe(1);

    // Already READY job cannot be cancelled
    await expect(jobService.cancelJob(retried.job.jobId)).rejects.toMatchObject(
      { status: 409, code: 'JOB_ALREADY_COMPLETED' },
    );

    // Simulate stale interrupted jobs from crash
    await FeatureExtractionJob.create({
      jobId: 'job_stale_1',
      canonicalRecordingId: 'canon:stale_1',
      featureSchemaVersion: '1.0.0',
      status: 'EXTRACTING_FEATURES',
      provider: 'fma_small',
      sourceExternalId: '999',
    });
    const rec = await jobService.recoverInterruptedJobs();
    expect(rec.recoveredCount).toBe(1);
    const recoveredJob = await jobService.getJob('job_stale_1');
    expect(recoveredJob.status).toBe('FAILED');
    expect(recoveredJob.failureReason).toBe('INTERRUPTED_BY_PROCESS_RESTART');
  });

  it('requires JWT authentication on extraction-jobs HTTP endpoints and executes end-to-end when authenticated', async () => {
    const config = makeConfig();
    const fakeClient = {
      getCatalog: async () => ({
        items: [],
        total: 0,
        has_more: false,
        corpus_size: 2802,
        playable_count: 2797,
        restricted_count: 5,
      }),
      ingestDynamicRecording: async (payload) => ({
        status: 'ok',
        research_track_id: payload.research_track_id,
        catalog_version: 'dyn_http_ok',
        baseline_count: 2802,
        dynamic_count: 1,
        predicted_valence: 0.2,
        predicted_arousal: 0.4,
        ood_warning: false,
        reliability_tier: 'high',
      }),
    };
    const app = createApp({ config, recommendationClient: fakeClient });

    // Unauthenticated request refused with 401
    const unauth = await request(app)
      .post('/api/v1/music-intelligence/extraction-jobs')
      .send({});
    expect(unauth.status).toBe(401);

    // Register & get JWT + CSRF
    const agent = request.agent(app);
    const csrfRes = await agent
      .get('/api/v1/auth/csrf')
      .set('Origin', 'http://localhost:5173');
    const regRes = await agent
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', csrfRes.body.data.csrfToken)
      .send({
        displayName: 'CP3 Tester',
        email: 'cp3@example.test',
        password: 'long fictional test passphrase',
        confirmPassword: 'long fictional test passphrase',
      });
    expect(regRes.status).toBe(201);
    const token = regRes.body.data.accessToken;

    const nonAdminRes = await agent
      .post('/api/v1/music-intelligence/extraction-jobs')
      .set('Origin', 'http://localhost:5173')
      .set('Authorization', `Bearer ${token}`)
      .send({
        researchTrackId: 'fma_small:2',
        canonicalRecordingId: 'canon:http_2',
        title: 'Food',
        audioPath: VALID_FMA_REL,
        license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
      });
    expect(nonAdminRes.status).toBe(403);
    expect(nonAdminRes.body.error.code).toBe('ADMIN_REQUIRED');

    await User.updateOne(
      { _id: regRes.body.data.user.id },
      { $set: { role: 'admin' } },
    );

    const createRes = await agent
      .post('/api/v1/music-intelligence/extraction-jobs')
      .set('Origin', 'http://localhost:5173')
      .set('Authorization', `Bearer ${token}`)
      .send({
        researchTrackId: 'fma_small:2',
        canonicalRecordingId: 'canon:http_2',
        title: 'Food',
        audioPath: VALID_FMA_REL,
        license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
      });
    expect(createRes.status).toBe(201);
    const jobId = createRes.body.data.job.jobId;

    const getRes = await agent
      .get(`/api/v1/music-intelligence/extraction-jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.job.status).toBe('READY');

    // Second regular user cannot inspect or cancel another user's job
    const agentB = request.agent(app);
    const csrfB = await agentB
      .get('/api/v1/auth/csrf')
      .set('Origin', 'http://localhost:5173');
    const regB = await agentB
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', csrfB.body.data.csrfToken)
      .send({
        displayName: 'Other User',
        email: 'other@example.test',
        password: 'long fictional test passphrase',
        confirmPassword: 'long fictional test passphrase',
      });
    const forbiddenGet = await agentB
      .get(`/api/v1/music-intelligence/extraction-jobs/${jobId}`)
      .set('Authorization', `Bearer ${regB.body.data.accessToken}`);
    expect(forbiddenGet.status).toBe(403);
    expect(forbiddenGet.body.error.code).toBe('FORBIDDEN');
  });
});
