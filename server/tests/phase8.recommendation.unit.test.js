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
import { classifyLicensePermissions } from '../src/services/playbackEligibility.service.js';
import { ApiError } from '../src/utils/ApiError.js';

let mongo;
let tempResearchRoot;
const secret = randomBytes(48).toString('hex');

const CATALOG_ENTRIES = {
  'deam:2': {
    research_track_id: 'deam:2',
    recording_group_id: 'grp_deam_2',
    dataset_id: 'deam',
    dataset_split: 'train',
    title: 'DEAM Track 2',
    artists: ['The New Mystikal Troubadours'],
    album: 'DEAM Research',
    genres: ['folk'],
    language: 'instrumental',
    duration_seconds: 45,
    license: 'CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)',
    audio_relative_path: 'deam/MEMD_audio/2.mp3',
    playback_eligibility: 'playable',
    mapping_status: 'verified',
    predicted_valence: 0.12,
    predicted_arousal: 0.08,
    reliability_tier: 'high',
    ood_warning: false,
    boundary_status: 'excerpt',
  },
  'deam:3': {
    research_track_id: 'deam:3',
    recording_group_id: 'grp_deam_3',
    dataset_id: 'deam',
    dataset_split: 'train',
    title: 'DEAM Track 3',
    artists: ['Kevin MacLeod'],
    album: 'DEAM Research',
    genres: ['ambient'],
    language: 'instrumental',
    duration_seconds: 45,
    license: 'CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)',
    audio_relative_path: 'deam/MEMD_audio/3.mp3',
    playback_eligibility: 'playable',
    mapping_status: 'verified',
    predicted_valence: 0.14,
    predicted_arousal: 0.05,
    reliability_tier: 'high',
    ood_warning: false,
    boundary_status: 'excerpt',
  },
  'fma_small:999001': {
    research_track_id: 'fma_small:999001',
    recording_group_id: 'grp_fma_restricted',
    dataset_id: 'fma_small',
    dataset_split: 'test',
    title: 'Restricted Sampling Plus Track',
    artists: ['Restricted Artist'],
    album: 'FMA Small',
    genres: ['rock'],
    language: 'en',
    duration_seconds: 30,
    license: 'Sampling Plus',
    audio_relative_path: 'fma_small/999001.mp3',
    playback_eligibility: 'playback_restricted',
    mapping_status: 'verified',
    predicted_valence: 0.0,
    predicted_arousal: 0.0,
    reliability_tier: 'moderate',
    ood_warning: false,
    boundary_status: 'excerpt',
  },
};

function makeAnchor(seedId, mode, direction) {
  return {
    anchor_version: '1.0.0',
    seed_recording_id: seedId,
    recording_group_id: 'grp_deam_2',
    acoustic_pca_ref_sha256: 'abc123',
    predicted_valence: 0.12,
    predicted_arousal: 0.08,
    reliability_tier: 'high',
    ood_warning: false,
    rms_db_mean: -14.2,
    tempo_bpm: 96.0,
    feature_quality_flags: 'clean',
    selected_mode: mode,
    progression_direction: direction,
  };
}

function makeStubEngineClient() {
  const client = {
    getEngineInfo: vi.fn(async () => ({
      service: 'vybe-recommendation-service',
      contract_version: '2.0.0',
      algorithm_version: '0.7.0',
      feature_schema_version: '1.0.0',
      emotion_model_version: 'static_hgb_212_v1',
      configuration_version: '1.0.0',
      corpus_size: 2802,
      playable_count: 2797,
      restricted_count: 5,
      unavailable_count: 0,
      supported_modes: ['stay', 'deeper'],
      supported_directions: [
        'acoustic_immersion',
        'calmer',
        'energetic',
        'uplifting',
        'reflective',
        'custom_target',
      ],
      supported_strengths: ['gentle', 'moderate', 'strong'],
      default_planner: 'greedy',
      allow_dynamic_valence: false,
      runtime_rss_mb: 312.5,
      available_ram_gb: 5.5,
      load_duration_ms: 850.0,
    })),
    getCatalog: vi.fn(async ({ playableOnly = true } = {}) => {
      const all = Object.values(CATALOG_ENTRIES);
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
        const entry = CATALOG_ENTRIES[id] || null;
        recordings[id] = entry
          ? {
              supported: true,
              mapping_status: 'verified',
              playback_eligibility: entry.playback_eligibility,
              entry,
            }
          : {
              supported: false,
              mapping_status: 'unsupported',
              playback_eligibility: 'mapping_unverified',
              entry: null,
            };
      }
      return { recordings };
    }),
    initializeSession: vi.fn(async (payload) => ({
      session_id: payload.session_id || 'sess-1',
      state_revision: 0,
      original_anchor: makeAnchor(
        payload.seed_recording_id,
        payload.mode,
        payload.progression_direction,
      ),
      current_recording_id: payload.seed_recording_id,
      selected_mode: payload.mode,
      progression_direction: payload.progression_direction || null,
      progression_strength: payload.progression_strength || 'moderate',
      current_progression_target:
        payload.mode === 'deeper'
          ? {
              direction: payload.progression_direction || 'acoustic_immersion',
              target_valence: 0.1,
              target_arousal: 0.05,
            }
          : null,
      accepted_recording_history: [payload.seed_recording_id],
      recommended_recording_ids: [],
      queued_recording_ids: [],
      played_recording_ids: [],
      skipped_recording_ids: [],
      recent_artists: ['the new mystikal troubadours'],
      recent_acoustic_pca_centroid: new Array(32).fill(0.1),
      recent_emotional_centroid: { valence: 0.12, arousal: 0.08 },
      excluded_recording_ids: [],
      progression_step_count: 0,
      active_playback_occurrence_id: null,
      active_occurrence_recording_id: null,
      advanced_occurrence_ids: [],
      progression_advancement_policy: 'once_per_playback_occurrence',
      processed_event_ids: [],
      fallback_status: 'none',
    })),
    changeMode: vi.fn(async (payload) => ({
      ...payload.session_state,
      state_revision: payload.session_state.state_revision + 1,
      selected_mode: payload.new_mode,
      progression_direction:
        payload.new_mode === 'deeper'
          ? payload.new_direction || 'acoustic_immersion'
          : null,
      progression_strength: payload.new_strength || 'moderate',
    })),
    reseedSession: vi.fn(async (payload) => ({
      ...payload.session_state,
      state_revision: payload.session_state.state_revision + 1,
      original_anchor: makeAnchor(
        payload.seed_recording_id,
        payload.new_mode || 'stay',
        payload.new_direction || null,
      ),
      current_recording_id: payload.seed_recording_id,
      progression_step_count: 0,
      advanced_occurrence_ids: [],
    })),
    advanceSession: vi.fn(async ({ session_state, event }) => {
      if (event.expected_state_revision !== session_state.state_revision) {
        throw new ApiError(409, 'STATE_REVISION_CONFLICT', 'Stale revision');
      }
      if ((session_state.processed_event_ids || []).includes(event.event_id)) {
        return session_state;
      }
      const next = structuredClone(session_state);
      next.state_revision += 1;
      next.processed_event_ids = [...next.processed_event_ids, event.event_id];
      if (event.event_type === 'simulated_playback_completed') {
        next.played_recording_ids = [
          ...next.played_recording_ids,
          event.recording_id,
        ];
        const occ = event.playback_occurrence_id;
        if (
          next.selected_mode === 'deeper' &&
          event.advance_progression !== false &&
          (!occ || !next.advanced_occurrence_ids.includes(occ))
        ) {
          next.progression_step_count += 1;
          if (occ) next.advanced_occurrence_ids.push(occ);
        }
      }
      return next;
    }),
    queryRecommendations: vi.fn(async (payload) => ({
      recommendation: {
        status: 'ok',
        request_id: `req-${Date.now()}`,
        session_id: payload.session_id || 'sess-1',
        state_revision: payload.session_state?.state_revision ?? 0,
        selected_mode: payload.mode,
        anchor_state: makeAnchor(
          payload.seed_recording_id,
          payload.mode,
          payload.progression_direction,
        ),
        current_emotional_position: { valence: 0.12, arousal: 0.08 },
        proposed_progression_target:
          payload.mode === 'deeper'
            ? {
                direction:
                  payload.progression_direction || 'acoustic_immersion',
              }
            : null,
        progression_status:
          payload.mode === 'deeper' ? 'progressing' : 'maintaining_anchor',
        ranked_candidates: [
          {
            recording_id: 'deam:3',
            rank: 1,
            mode_compatibility_score: 0.84,
            acoustic_compatibility: 0.86,
            emotional_compatibility: 0.88,
            anchor_compatibility: 0.85,
            progression_target_compatibility:
              payload.mode === 'deeper' ? 0.83 : null,
            transition_compatibility: 0.79,
            recent_context_compatibility: 0.81,
            effective_component_weights: {},
            repetition_penalty: 0.0,
            diversity_contribution: 0.6,
            reliable_feature_coverage: 1.0,
            prediction_uncertainty: 'high',
            feature_quality_flags: 'clean',
            boundary_provenance: 'excerpt_boundary_pair',
            anchor_emotional_distance: 0.04,
            step_emotional_distance: 0.03,
            target_emotional_distance: null,
            direction_projection: null,
            explanation_codes: ['strong_acoustic_match', 'anchor_preserved'],
            human_readable_explanation: `Recommended by ${payload.mode === 'deeper' ? 'Go Deeper' : 'Stay in the Vibe'} via acoustic and emotional compatibility.`,
            playback_mapping_status: 'research_audio:verified',
          },
        ],
        proposed_sequence: null,
        drift_diagnostics: {},
        threshold_configuration: {},
        algorithm_version: '0.7.0',
        feature_version: '1.0.0',
        emotion_model_version: 'static_hgb_212_v1',
        configuration_version: '1.0.0',
        fallback_status: 'none',
        fallback_reason: null,
        execution_latency_ms: 14.2,
      },
      candidate_catalog: {
        'deam:3': CATALOG_ENTRIES['deam:3'],
      },
    })),
  };
  return client;
}

let app;
let engineClient;

function makeConfig() {
  return parseEnv({
    NODE_ENV: 'test',
    PORT: 5000,
    CLIENT_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: secret,
    RECOMMENDATION_RESEARCH_ROOT: tempResearchRoot,
  });
}

async function registerUser(email) {
  const agent = request.agent(app);
  const csrf = (
    await agent.get('/api/v1/auth/csrf').set('Origin', 'http://localhost:5173')
  ).body.data.csrfToken;
  const reg = await agent
    .post('/api/v1/auth/register')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrf)
    .send({
      displayName: 'Phase 8 Listener',
      email,
      password: 'correct horse battery staple',
      confirmPassword: 'correct horse battery staple',
    });
  return { agent, csrf, token: reg.body.data.accessToken };
}

beforeAll(async () => {
  tempResearchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vybe-p8-unit-'));
  const deamDir = path.join(
    tempResearchRoot,
    'data',
    'raw',
    'deam',
    'MEMD_audio',
  );
  fs.mkdirSync(deamDir, { recursive: true });
  fs.writeFileSync(
    path.join(deamDir, '2.mp3'),
    Buffer.from('ID3_FAKE_MP3_PAYLOAD_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
  );
  fs.writeFileSync(
    path.join(deamDir, '3.mp3'),
    Buffer.from('ID3_FAKE_MP3_TRACK3_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
  );

  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), { dbName: 'vybe_phase8_unit' });
  await Promise.all(models.map((m) => m.init()));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  fs.rmSync(tempResearchRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all(models.map((m) => m.deleteMany({})));
  engineClient = makeStubEngineClient();
  app = createApp({
    config: makeConfig(),
    database: { ready: async () => true },
    logger: { info() {}, error() {} },
    apiLimit: 1000,
    recommendationLimit: 1000,
    recommendationClient: engineClient,
  });
});

describe('Phase 8 Backend Recommendation Orchestration & Security', () => {
  it('lists supported tracks excluding Sampling Plus and enforces audio Range & license checks', async () => {
    const sup = await request(app).get(
      '/api/v1/recommendations/supported-tracks',
    );
    expect(sup.status).toBe(200);
    expect(sup.body.data.items.map((t) => t.id)).toEqual(['deam:2', 'deam:3']);

    // Range request returns 206 with Cross-Origin-Resource-Policy: cross-origin
    const audioRange = await request(app)
      .get('/api/v1/recommendations/audio/deam:2')
      .set('Range', 'bytes=0-9');
    expect(audioRange.status).toBe(206);
    expect(audioRange.headers['cross-origin-resource-policy']).toBe(
      'cross-origin',
    );
    expect(audioRange.headers['content-range']).toMatch(/^bytes 0-9\//);

    // Sampling Plus restricted track refuses playback with 403
    const restricted = await request(app).get(
      '/api/v1/recommendations/audio/fma_small:999001',
    );
    expect(restricted.status).toBe(403);
    expect(restricted.body.error.code).toBe('PLAYBACK_RESTRICTED');

    // Path traversal or invalid recording ID is rejected cleanly
    const traversal = await request(app).get(
      '/api/v1/recommendations/audio/..%2F..%2Fsecret',
    );
    expect(traversal.status).toBe(400);
  });

  it('starts supported session, handles Stay -> Go Deeper mode switches cleanly, and prevents non-qualifying or duplicate progression advancement', async () => {
    const { token: ownerToken } = await registerUser('owner@example.com');
    const { token: otherToken } = await registerUser('other@example.com');

    // Start Stay session on deam:2
    const startRes = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ seedRecordingId: 'deam:2', mode: 'stay' });
    expect(startRes.status).toBe(201);
    expect(startRes.body.data.supported).toBe(true);
    const sid = startRes.body.data.session.id;
    expect(startRes.body.data.queueTracks[0].id).toBe('deam:3');

    // Ownership isolation check
    const otherRes = await request(app)
      .get(`/api/v1/vibe-sessions/${sid}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherRes.status).toBe(404);

    // Read-only recommendation query NEVER mutates stateRevision
    const qRes = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/recommendations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ requestedTopK: 5 });
    expect(qRes.status).toBe(200);
    expect(qRes.body.data.session.stateRevision).toBe(0);

    // Switch to Go Deeper (stateRevision 0 -> 1)
    const modeRes = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/mode`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        mode: 'deeper',
        progressionDirection: 'calmer',
        expectedStateRevision: 0,
      });
    expect(modeRes.status).toBe(200);
    expect(modeRes.body.data.session.recommendationMode).toBe('deeper');
    expect(modeRes.body.data.session.progressionDirection).toBe('calmer');
    expect(modeRes.body.data.session.stateRevision).toBe(1);

    // Stale revision rejected with 409
    const staleMode = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/mode`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'stay', expectedStateRevision: 0 });
    expect(staleMode.status).toBe(409);

    // Short non-qualifying completion does NOT advance progression
    const shortComp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-short-1',
        eventType: 'complete',
        recordingId: 'deam:3',
        playbackOccurrenceId: 'occ-short',
        expectedStateRevision: 1,
        listenedDurationSeconds: 2,
        durationSeconds: 45,
        completionRatio: 0.04,
      });
    expect(shortComp.status).toBe(200);
    expect(shortComp.body.data.progressionAdvanced).toBe(false);
    expect(shortComp.body.data.session.progressionStepCount).toBe(0);

    // Qualifying completion advances progression ONCE for occ-full
    const fullComp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-full-1',
        eventType: 'complete',
        recordingId: 'deam:3',
        playbackOccurrenceId: 'occ-full',
        expectedStateRevision: 2,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
        completionRatio: 0.89,
      });
    expect(fullComp.status).toBe(200);
    expect(fullComp.body.data.progressionAdvanced).toBe(true);
    expect(fullComp.body.data.session.progressionStepCount).toBe(1);

    // Different eventId for SAME playbackOccurrenceId MUST NOT advance again
    const dupOccComp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-full-dup-2',
        eventType: 'complete',
        recordingId: 'deam:3',
        playbackOccurrenceId: 'occ-full',
        expectedStateRevision: 3,
        listenedDurationSeconds: 45,
        durationSeconds: 45,
        completionRatio: 1.0,
      });
    expect(dupOccComp.status).toBe(200);
    expect(dupOccComp.body.data.progressionAdvanced).toBe(false);
    expect(dupOccComp.body.data.session.progressionStepCount).toBe(1);

    // Exact eventId replay is idempotent
    const replayComp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        eventId: 'ev-full-1',
        eventType: 'complete',
        recordingId: 'deam:3',
        playbackOccurrenceId: 'occ-full',
        expectedStateRevision: 99,
      });
    expect(replayComp.status).toBe(200);
    expect(replayComp.body.data.idempotentReplay).toBe(true);
  });

  it('honestly marks unmapped tracks unsupported and degrades gracefully when engine is down', async () => {
    const { token } = await registerUser('unsup@example.com');
    const unsupRes = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ seedRecordingId: 'youtube:dQw4w9WgXcQ', mode: 'stay' });
    expect(unsupRes.status).toBe(201);
    expect(unsupRes.body.data.supported).toBe(false);
    expect(unsupRes.body.data.queueTracks).toEqual([]);

    engineClient.queryRecommendations.mockRejectedValueOnce(
      new ApiError(
        503,
        'RECOMMENDATION_ENGINE_UNAVAILABLE',
        'Recommendation service is unreachable right now',
      ),
    );
    const downRes = await request(app)
      .post('/api/v1/recommendations/preview')
      .send({ seedRecordingId: 'deam:2', mode: 'stay' });
    expect(downRes.status).toBe(503);
    expect(downRes.body.error.code).toBe('RECOMMENDATION_ENGINE_UNAVAILABLE');
  });

  it('classifies local research vs public streaming permissions fail-closed', () => {
    const deam = classifyLicensePermissions(
      'CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)',
      'deam',
      { artists: ['Troubadour'], title: 'Track 2' },
    );
    expect(deam.localResearchPlayable).toBe(true);
    expect(deam.publicStreamingPolicy).toBe('local_research_only');
    expect(deam.attributionText).toContain('Troubadour');

    const pd = classifyLicensePermissions(
      'Public Domain Mark 1.0',
      'fma_small',
    );
    expect(pd.localResearchPlayable).toBe(true);
    expect(pd.publicStreamingPolicy).toBe('public_commercial_open');

    const byNcNd = classifyLicensePermissions(
      'Attribution-NonCommercial-NoDerivatives 4.0 International',
      'fma_small',
    );
    expect(byNcNd.localResearchPlayable).toBe(true);
    expect(byNcNd.publicStreamingPolicy).toBe(
      'public_noncommercial_with_attribution',
    );
    expect(byNcNd.noDerivatives).toBe(true);

    const sampling = classifyLicensePermissions('Sampling Plus', 'fma_small');
    expect(sampling.localResearchPlayable).toBe(false);
    expect(sampling.eligibilityStatus).toBe('playback_restricted');

    const empty = classifyLicensePermissions('', 'fma_small');
    expect(empty.localResearchPlayable).toBe(false);
    expect(empty.eligibilityStatus).toBe('verification_required');

    const unknown = classifyLicensePermissions(
      'All Rights Reserved',
      'fma_small',
    );
    expect(unknown.localResearchPlayable).toBe(false);
    expect(unknown.publicStreamingPolicy).toBe('unknown');
  });
});
