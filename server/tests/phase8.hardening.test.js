import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { models } from '../src/models/index.js';
import { createPlaybackEligibilityService } from '../src/services/playbackEligibility.service.js';
import {
  evaluateQualifyingCompletion,
  isQualifyingCompletion,
} from '../src/services/sessionOrchestrator.service.js';
import { ApiError } from '../src/utils/ApiError.js';

let mongo;
let tempResearchRoot;
const secret = randomBytes(48).toString('hex');

const HARDENING_CATALOG = {
  'fma_small:000002': {
    research_track_id: 'fma_small:000002',
    recording_group_id: 'grp_fma_2',
    dataset_id: 'fma_small',
    dataset_split: 'train',
    title: 'Food',
    artists: ['AWOL'],
    album: 'AWOL - A Way Of Life',
    genres: ['Hip-Hop'],
    language: 'en',
    duration_seconds: 30,
    license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
    source_url: 'https://freemusicarchive.org/music/AWOL/test',
    audio_relative_path: 'fma_small/000002.mp3',
    playback_eligibility: 'playable',
    local_research_playable: true,
    public_streaming_policy: 'public_noncommercial_with_attribution',
    requires_attribution: true,
    noncommercial_only: true,
    no_derivatives: false,
    share_alike: true,
    attribution_text:
      '"Food" by AWOL · Attribution-NonCommercial-ShareAlike 3.0 International (FMA_SMALL)',
    mapping_status: 'verified',
    predicted_valence: 0.1,
    predicted_arousal: 0.25,
    reliability_tier: 'high',
    ood_warning: false,
    boundary_status: 'excerpt',
  },
  'deam:2': {
    research_track_id: 'deam:2',
    recording_group_id: 'grp_deam_2',
    dataset_id: 'deam',
    dataset_split: 'train',
    title: 'DEAM Local Only Track',
    artists: ['Troubadours'],
    album: 'DEAM',
    genres: ['folk'],
    language: 'instrumental',
    duration_seconds: 45,
    license: 'CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)',
    source_url: 'https://cvml.unige.ch/databases/DEAM',
    audio_relative_path: 'deam/2.mp3',
    playback_eligibility: 'playable',
    local_research_playable: true,
    public_streaming_policy: 'local_research_only',
    requires_attribution: true,
    noncommercial_only: true,
    mapping_status: 'verified',
    predicted_valence: 0.12,
    predicted_arousal: 0.08,
    reliability_tier: 'high',
    ood_warning: false,
    boundary_status: 'excerpt',
  },
  'fma_small:004101': {
    research_track_id: 'fma_small:004101',
    recording_group_id: 'grp_fma_restricted',
    dataset_id: 'fma_small',
    dataset_split: 'test',
    title: 'Sampling Plus Track',
    artists: ['Restricted Artist'],
    album: 'FMA',
    genres: ['experimental'],
    language: 'en',
    duration_seconds: 30,
    license: 'Sampling Plus',
    audio_relative_path: 'fma_small/004101.mp3',
    playback_eligibility: 'playback_restricted',
    local_research_playable: false,
    public_streaming_policy: 'restricted',
    mapping_status: 'verified',
  },
  'fma_small:999888': {
    research_track_id: 'fma_small:999888',
    recording_group_id: 'grp_fma_unknown_lic',
    dataset_id: 'fma_small',
    dataset_split: 'test',
    title: 'Unknown License Track',
    artists: ['Unclear Artist'],
    album: 'FMA',
    genres: ['rock'],
    language: 'en',
    duration_seconds: 30,
    license: 'All Rights Reserved',
    audio_relative_path: 'fma_small/999888.mp3',
    playback_eligibility: 'verification_required',
    local_research_playable: false,
    public_streaming_policy: 'unknown',
    mapping_status: 'verified',
  },
};

function makeAnchor(seedId, mode = 'deeper', direction = 'calmer') {
  return {
    anchor_version: '1.0.0',
    seed_recording_id: seedId,
    recording_group_id: 'grp_seed',
    acoustic_pca_ref_sha256: 'abc123',
    predicted_valence: 0.1,
    predicted_arousal: 0.25,
    reliability_tier: 'high',
    ood_warning: false,
    rms_db_mean: -14,
    tempo_bpm: 96,
    feature_quality_flags: 'clean',
    selected_mode: mode,
    progression_direction: direction,
  };
}

function makeStubEngine() {
  return {
    getCatalog: vi.fn(async ({ playableOnly = true } = {}) => {
      const all = Object.values(HARDENING_CATALOG);
      const items = playableOnly
        ? all.filter((e) => e.playback_eligibility === 'playable')
        : all;
      return {
        items,
        total: items.length,
        page: 1,
        limit: 100,
        has_more: false,
        corpus_size: 2802,
        playable_count: 2797,
        restricted_count: 5,
      };
    }),
    validateRecordings: vi.fn(async (ids) => {
      const recordings = {};
      for (const id of ids) {
        const entry = HARDENING_CATALOG[id] || null;
        recordings[id] = entry
          ? {
              supported: true,
              mapping_status: 'verified',
              playback_eligibility: entry.playback_eligibility,
              entry,
            }
          : { supported: false, mapping_status: 'unsupported', entry: null };
      }
      return { recordings };
    }),
    initializeSession: vi.fn(async (payload) => ({
      session_id: payload.session_id || 'sess-h1',
      state_revision: 0,
      original_anchor: makeAnchor(
        payload.seed_recording_id,
        payload.mode,
        payload.progression_direction,
      ),
      selected_mode: payload.mode || 'deeper',
      progression_direction: payload.progression_direction || 'calmer',
      progression_strength: payload.progression_strength || 'moderate',
      progression_step_count: 0,
      progression_advancement_policy: 'once_per_playback_occurrence',
      active_playback_occurrence_id: null,
      active_occurrence_recording_id: null,
      advanced_occurrence_ids: [],
      accepted_recording_history: [payload.seed_recording_id],
      recommended_recording_ids: [],
      queued_recording_ids: [],
      played_recording_ids: [],
      skipped_recording_ids: [],
      recent_artists: [],
      excluded_recording_ids: [],
      processed_event_ids: [],
      fallback_status: 'none',
    })),
    queryRecommendations: vi.fn(async (payload) => ({
      recommendation: {
        request_id: 'req-h1',
        session_id: payload.session_id || 'sess-h1',
        state_revision: payload.session_state?.state_revision ?? 0,
        selected_mode: payload.mode,
        progression_direction: payload.progression_direction || null,
        original_anchor:
          payload.session_state?.original_anchor ||
          makeAnchor(payload.seed_recording_id, payload.mode),
        progression_step_count:
          payload.session_state?.progression_step_count ?? 0,
        ranked_candidates: [
          {
            recording_id: 'deam:2',
            rank: 1,
            mode_compatibility_score: 0.91,
            acoustic_compatibility: 0.89,
            emotional_compatibility: 0.93,
            anchor_compatibility: 0.88,
            progression_target_compatibility: 0.9,
            transition_compatibility: 0.86,
            human_readable_explanation: 'Calm acoustic compatibility.',
            reliability_tier: 'high',
            ood_warning: false,
            boundary_status: 'excerpt',
          },
        ],
        proposed_sequence: { horizon: 1, steps: [] },
        updated_session_state: payload.session_state,
      },
      candidate_catalog: { 'deam:2': HARDENING_CATALOG['deam:2'] },
    })),
    advanceSession: vi.fn(async ({ session_state, event }) => {
      if (event.expected_state_revision !== session_state.state_revision) {
        throw new ApiError(409, 'STATE_REVISION_CONFLICT', 'Stale revision');
      }
      const next = structuredClone(session_state);
      next.state_revision += 1;
      if (
        event.event_type === 'simulated_playback_completed' &&
        event.advance_progression &&
        !(next.advanced_occurrence_ids || []).includes(
          event.playback_occurrence_id,
        )
      ) {
        next.progression_step_count += 1;
        next.advanced_occurrence_ids.push(event.playback_occurrence_id);
        next.fallback_status = 'none';
      } else if (
        event.playback_occurrence_id &&
        (next.advanced_occurrence_ids || []).includes(
          event.playback_occurrence_id,
        )
      ) {
        next.fallback_status = 'progression_already_advanced_for_occurrence';
      }
      next.processed_event_ids.push(event.event_id);
      return next;
    }),
  };
}

function buildConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    CLIENT_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: secret,
    RECOMMENDATION_SERVICE_URL: 'http://127.0.0.1:8001',
    RECOMMENDATION_INTERNAL_TOKEN: 'phase8-hardening-token-123456',
    RECOMMENDATION_RESEARCH_ROOT: tempResearchRoot,
    ...overrides,
  });
}

describe('Phase 8 Hardening: Completion Policy, Transactions & Audio Security', () => {
  let app;
  let ownerToken;
  let outsideSecretPath;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
    await Promise.all(models.map((m) => m.init()));

    tempResearchRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'vybe-phase8-hardening-'),
    );
    fs.mkdirSync(path.join(tempResearchRoot, 'data', 'raw', 'fma_small'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(tempResearchRoot, 'data', 'raw', 'deam'), {
      recursive: true,
    });

    const samplePayload = Buffer.alloc(4096);
    for (let i = 0; i < samplePayload.length; i += 1) {
      samplePayload[i] = i % 256;
    }
    fs.writeFileSync(
      path.join(tempResearchRoot, 'data', 'raw', 'fma_small', '000002.mp3'),
      samplePayload,
    );
    fs.writeFileSync(
      path.join(tempResearchRoot, 'data', 'raw', 'fma_small', '004101.mp3'),
      samplePayload,
    );
    fs.writeFileSync(
      path.join(tempResearchRoot, 'data', 'raw', 'fma_small', '999888.mp3'),
      samplePayload,
    );
    fs.writeFileSync(
      path.join(tempResearchRoot, 'data', 'raw', 'deam', '2.mp3'),
      Buffer.from('DEAM_AUDIO_BYTES'),
    );

    outsideSecretPath = path.join(tempResearchRoot, 'outside-secret.txt');
    fs.writeFileSync(outsideSecretPath, 'TOP_SECRET_OUTSIDE_FILE');
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
    if (tempResearchRoot) {
      fs.rmSync(tempResearchRoot, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await Promise.all(models.map((m) => m.init()));
    app = createApp({
      config: buildConfig(),
      recommendationClient: makeStubEngine(),
    });
    const agent = request.agent(app);
    const csrf = (
      await agent
        .get('/api/v1/auth/csrf')
        .set('Origin', 'http://localhost:5173')
    ).body.data.csrfToken;
    const res = await agent
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', csrf)
      .send({
        displayName: 'Hardening Tester',
        email: 'hardening@example.com',
        password: 'Password123!Long',
        confirmPassword: 'Password123!Long',
      });
    ownerToken = res.body.data.accessToken;
  });

  it('Section 3: enforces server-side qualifying completion and rejects ratio spoofing', () => {
    // Full-length track (240s): requires >= 20s regardless of ratio
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 19.5,
        durationSeconds: 240,
      }),
    ).toBe(false);
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 20,
        durationSeconds: 240,
      }),
    ).toBe(true);

    // 30s FMA excerpt: requires >= 15s (0.5 * 30)
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 14.4,
        durationSeconds: 30,
      }),
    ).toBe(false);
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 15,
        durationSeconds: 30,
      }),
    ).toBe(true);

    // Short 12s excerpt: requires >= 6s (0.5 * 12)
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 5.9,
        durationSeconds: 12,
      }),
    ).toBe(false);
    expect(
      isQualifyingCompletion({
        listenedDurationSeconds: 6,
        durationSeconds: 12,
      }),
    ).toBe(true);

    // Spoofed client completionRatio cannot override insufficient listenedDurationSeconds
    const spoofed = evaluateQualifyingCompletion({
      listenedDurationSeconds: 1.2,
      durationSeconds: 45,
      completionRatio: 0.99,
    });
    expect(spoofed.qualified).toBe(false);
    expect(spoofed.observedRatio).toBeLessThan(0.05);
  });

  it('Section 4: rolls back VibeSession and ListeningEvent atomically if SessionEventReceipt persistence fails, then recovers on retry', async () => {
    const start = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        seedRecordingId: 'fma_small:000002',
        mode: 'deeper',
        progressionDirection: 'calmer',
      });
    expect(start.status).toBe(201);
    const sid = start.body.data.session.id;

    // Force failure during SessionEventReceipt.create inside the transaction
    const spyReceipt = vi
      .spyOn(
        models.find((m) => m.modelName === 'SessionEventReceipt'),
        'create',
      )
      .mockRejectedValueOnce(new Error('Simulated receipt disk failure'));

    const failedResp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-tx-fail-1',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-tx-1',
        expectedStateRevision: 0,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
        completionRatio: 0.99,
      });
    expect(failedResp.status).toBe(500);
    spyReceipt.mockRestore();

    // Verify full rollback: session revision & steps stayed 0, no receipt & no ListeningEvent persisted
    const SessionModel = models.find((m) => m.modelName === 'VibeSession');
    const ReceiptModel = models.find(
      (m) => m.modelName === 'SessionEventReceipt',
    );
    const EventModel = models.find((m) => m.modelName === 'ListeningEvent');
    const dbSessionAfterFail = await SessionModel.findById(sid).lean();
    expect(dbSessionAfterFail.stateRevision).toBe(0);
    expect(dbSessionAfterFail.progressionStepCount).toBe(0);
    expect(await ReceiptModel.countDocuments({ sessionId: sid })).toBe(0);
    expect(await EventModel.countDocuments({ sessionId: sid })).toBe(0);

    // Retry with the exact same eventId succeeds cleanly and advances once
    const retryResp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-tx-fail-1',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-tx-1',
        expectedStateRevision: 0,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
      });
    expect(retryResp.status).toBe(200);
    expect(retryResp.body.data.progressionAdvanced).toBe(true);
    expect(retryResp.body.data.session.progressionStepCount).toBe(1);
    expect(retryResp.body.data.session.stateRevision).toBe(1);
    expect(await ReceiptModel.countDocuments({ sessionId: sid })).toBe(1);
    expect(await EventModel.countDocuments({ sessionId: sid })).toBe(1);

    // Also verify rollback when VibeSession update throws mid-transaction
    const spySession = vi
      .spyOn(SessionModel, 'findOneAndUpdate')
      .mockRejectedValueOnce(new Error('Simulated session write failure'));
    const failSessionWrite = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-tx-fail-2',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-tx-2',
        expectedStateRevision: 1,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
      });
    expect(failSessionWrite.status).toBe(500);
    spySession.mockRestore();
    expect(await ReceiptModel.countDocuments({ sessionId: sid })).toBe(1);
    expect(await EventModel.countDocuments({ sessionId: sid })).toBe(1);
  });

  it('Section 4: serializes concurrent completions for the same occurrence so progression advances at most once', async () => {
    const start = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        seedRecordingId: 'fma_small:000002',
        mode: 'deeper',
        progressionDirection: 'calmer',
      });
    const sid = start.body.data.session.id;

    // Two concurrent requests with DIFFERENT eventIds for the SAME playbackOccurrenceId
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/vibe-sessions/${sid}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          eventId: 'ev-race-1',
          eventType: 'complete',
          recordingId: 'deam:2',
          playbackOccurrenceId: 'occ-race',
          expectedStateRevision: 0,
          listenedDurationSeconds: 42,
          durationSeconds: 45,
        }),
      request(app)
        .post(`/api/v1/vibe-sessions/${sid}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          eventId: 'ev-race-2',
          eventType: 'complete',
          recordingId: 'deam:2',
          playbackOccurrenceId: 'occ-race',
          expectedStateRevision: 0,
          listenedDurationSeconds: 42,
          durationSeconds: 45,
        }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const latest = await request(app)
      .get(`/api/v1/vibe-sessions/${sid}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(latest.body.data.session.progressionStepCount).toBe(1);
    expect(latest.body.data.session.stateRevision).toBe(1);

    // Retrying the loser with updated revision 1 must NOT advance progression again
    const loserRetry = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-race-retry',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-race',
        expectedStateRevision: 1,
        listenedDurationSeconds: 42,
        durationSeconds: 45,
      });
    expect(loserRetry.status).toBe(200);
    expect(loserRetry.body.data.progressionAdvanced).toBe(false);
    expect(loserRetry.body.data.session.progressionStepCount).toBe(1);
  });

  it('Section 3+4: rejects spoofed completion via live API route and preserves stale-revision 409', async () => {
    const start = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        seedRecordingId: 'fma_small:000002',
        mode: 'deeper',
        progressionDirection: 'calmer',
      });
    const sid = start.body.data.session.id;

    const spoofAttempt = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-spoof-1',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-spoof',
        expectedStateRevision: 0,
        listenedDurationSeconds: 1.5,
        durationSeconds: 45,
        completionRatio: 0.99,
      });
    expect(spoofAttempt.status).toBe(200);
    expect(spoofAttempt.body.data.progressionAdvanced).toBe(false);
    expect(spoofAttempt.body.data.eventOutcome).toBe(
      'non_qualifying_completion_held',
    );
    expect(spoofAttempt.body.data.session.progressionStepCount).toBe(0);

    const staleAttempt = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-stale-1',
        eventType: 'complete',
        recordingId: 'deam:2',
        playbackOccurrenceId: 'occ-stale',
        expectedStateRevision: 0,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
      });
    expect(staleAttempt.status).toBe(409);
  });

  it('Section 5: hardens audio streaming against traversal, restricted/unknown licenses, malformed/unsatisfiable ranges, concurrency, symlinks & production exposure', async () => {
    // 1. Traversal & malformed IDs
    const trav1 = await request(app).get(
      '/api/v1/recommendations/audio/..%2Fpackage.json',
    );
    expect([400, 404]).toContain(trav1.status);
    const trav2 = await request(app).get(
      '/api/v1/recommendations/audio/%2e%2e%2fsecret',
    );
    expect([400, 404]).toContain(trav2.status);
    const badId = await request(app).get(
      '/api/v1/recommendations/audio/invalid_no_colon',
    );
    expect(badId.status).toBe(400);

    // 2. Restricted Sampling Plus -> 403
    const restricted = await request(app).get(
      '/api/v1/recommendations/audio/fma_small%3A004101',
    );
    expect(restricted.status).toBe(403);
    expect(restricted.body.error.code).toBe('PLAYBACK_RESTRICTED');

    // 3. Unknown / unverified license -> fail-closed 403
    const unknownLic = await request(app).get(
      '/api/v1/recommendations/audio/fma_small%3A999888',
    );
    expect(unknownLic.status).toBe(403);

    // 4. Malformed and unsatisfiable Range headers -> 416
    const badRanges = [
      'bytes=-',
      'bytes=abc-def',
      'bytes=0-10, 20-30',
      'items=0-10',
      'bytes=999999-1000000',
      'bytes=500-100',
      'bytes=-0',
    ];
    for (const r of badRanges) {
      const resp = await request(app)
        .get('/api/v1/recommendations/audio/fma_small%3A000002')
        .set('Range', r);
      expect(resp.status).toBe(416);
      expect(resp.headers['content-range']).toBe('bytes */4096');
    }

    // 5. Valid 200 full stream, 206 partial range, and 206 suffix range
    const full = await request(app).get(
      '/api/v1/recommendations/audio/fma_small%3A000002',
    );
    expect(full.status).toBe(200);
    expect(Number(full.headers['content-length'])).toBe(4096);
    expect(full.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(full.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173',
    );

    const partial = await request(app)
      .get('/api/v1/recommendations/audio/fma_small%3A000002')
      .set('Range', 'bytes=0-1023');
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe('bytes 0-1023/4096');
    expect(Number(partial.headers['content-length'])).toBe(1024);

    const suffix = await request(app)
      .get('/api/v1/recommendations/audio/fma_small%3A000002')
      .set('Range', 'bytes=-256');
    expect(suffix.status).toBe(206);
    expect(suffix.headers['content-range']).toBe('bytes 3840-4095/4096');
    expect(Number(suffix.headers['content-length'])).toBe(256);

    // 6. Concurrent streaming requests (8 parallel Range reads)
    const concurrent = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        request(app)
          .get('/api/v1/recommendations/audio/fma_small%3A000002')
          .set('Range', `bytes=${idx * 256}-${idx * 256 + 127}`),
      ),
    );
    for (const resp of concurrent) {
      expect(resp.status).toBe(206);
      expect(Number(resp.headers['content-length'])).toBe(128);
    }

    // 7. Symlink containment test via realpathSync
    const eligibility = createPlaybackEligibilityService({
      config: buildConfig(),
      engineClient: makeStubEngine(),
    });
    const symlinkTarget = path.join(
      tempResearchRoot,
      'data',
      'raw',
      'fma_small',
      'symlink-escape.mp3',
    );
    try {
      fs.symlinkSync(outsideSecretPath, symlinkTarget, 'file');
      expect(
        eligibility.resolveAuthorizedAudioFile({
          ...HARDENING_CATALOG['fma_small:000002'],
          audio_relative_path: 'fma_small/symlink-escape.mp3',
        }),
      ).toBeNull();
    } catch {
      // Fall back to junction link on a subdir if Windows Developer Mode disables file symlinks
      const linkDir = path.join(tempResearchRoot, 'data', 'raw', 'escape_dir');
      const outsideDir = path.join(tempResearchRoot, 'outside_dir');
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.writeFileSync(path.join(outsideDir, 'secret.mp3'), 'SECRET');
      fs.symlinkSync(outsideDir, linkDir, 'junction');
      expect(
        eligibility.resolveAuthorizedAudioFile({
          ...HARDENING_CATALOG['fma_small:000002'],
          audio_relative_path: 'escape_dir/secret.mp3',
        }),
      ).toBeNull();
    }

    // 8. Production fail-closed gate
    const prodAppDisabled = createApp({
      config: buildConfig({
        NODE_ENV: 'production',
        MONGODB_URI: mongo.getUri(),
        RECOMMENDATION_INTERNAL_TOKEN:
          'prod-internal-token-phase8-hardening-0001',
        ALLOW_LOCAL_RESEARCH_AUDIO_STREAMING: 'false',
      }),
      recommendationClient: makeStubEngine(),
    });
    const prodBlocked = await request(prodAppDisabled).get(
      '/api/v1/recommendations/audio/fma_small%3A000002',
    );
    expect(prodBlocked.status).toBe(403);
    expect(prodBlocked.body.error.code).toBe('LOCAL_RESEARCH_AUDIO_DISABLED');

    // Even when explicitly opted in for commercial-compatible CC tracks, DEAM local_research_only remains blocked in production
    const prodAppOptIn = createApp({
      config: buildConfig({
        NODE_ENV: 'production',
        MONGODB_URI: mongo.getUri(),
        RECOMMENDATION_INTERNAL_TOKEN:
          'prod-internal-token-phase8-hardening-0001',
        ALLOW_LOCAL_RESEARCH_AUDIO_STREAMING: 'true',
      }),
      recommendationClient: makeStubEngine(),
    });
    const deamProdBlocked = await request(prodAppOptIn).get(
      '/api/v1/recommendations/audio/deam%3A2',
    );
    expect(deamProdBlocked.status).toBe(403);
    const fmaProdAllowed = await request(prodAppOptIn).get(
      '/api/v1/recommendations/audio/fma_small%3A000002',
    );
    expect(fmaProdAllowed.status).toBe(200);

    // 9. Session routes remain JWT protected
    const unauthSession = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .send({ seedRecordingId: 'fma_small:000002', mode: 'stay' });
    expect(unauthSession.status).toBe(401);
  });
});
