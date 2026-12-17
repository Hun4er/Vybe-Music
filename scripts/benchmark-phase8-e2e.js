// End-to-end Phase 8 benchmark harness measuring cold startup, Python query latency,
// Express API latency, identity mapping, playback eligibility filtering, MongoDB session ops,
// end-to-end queue generation, and combined Node + Python RSS & minimum available RAM.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../server/src/app.js';
import { parseEnv } from '../server/src/config/env.js';
import { models, Track, User } from '../server/src/models/index.js';
import { hashPassword } from '../server/src/services/auth.service.js';
import { createRecommendationEngineClient } from '../server/src/services/recommendationEngine.client.js';
import { createPlaybackEligibilityService } from '../server/src/services/playbackEligibility.service.js';
import { createRecordingIdentityService } from '../server/src/services/recordingIdentity.service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const RESEARCH_DIR = path.join(REPO_ROOT, 'research');
const PYTHON_EXE = path.join(RESEARCH_DIR, '.venv', 'Scripts', 'python.exe');
const OUTPUT_PATH = path.join(
  RESEARCH_DIR,
  'data',
  'recommendations',
  'phase8_benchmarks.json',
);

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const median =
    n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95Idx = Math.min(n - 1, Math.floor(0.95 * n));
  return {
    n,
    mean_ms: Number((sum / n).toFixed(3)),
    median_ms: Number(median.toFixed(3)),
    p95_ms: Number(sorted[p95Idx].toFixed(3)),
    max_ms: Number(sorted[n - 1].toFixed(3)),
  };
}

async function spawnPythonAndMeasureColdStart(port, token) {
  const t0 = performance.now();
  const proc = spawn(
    PYTHON_EXE,
    [
      '-m',
      'uvicorn',
      'src.serving.app:app',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
    ],
    {
      cwd: RESEARCH_DIR,
      env: {
        ...process.env,
        VYBE_REC_ENV: 'test',
        VYBE_REC_HOST: '127.0.0.1',
        VYBE_REC_PORT: String(port),
        VYBE_REC_INTERNAL_TOKEN: token,
      },
      stdio: 'ignore',
    },
  );
  const deadline = Date.now() + 60_000;
  let readyBody = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
      if (res.status === 200) {
        readyBody = await res.json();
        if (readyBody?.ready) break;
      }
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const coldWallMs = Number((performance.now() - t0).toFixed(3));
  return { proc, coldWallMs, readyBody };
}

async function run() {
  const token = 'bench-internal-token-phase8-0001';
  const coldSamples = [];
  let liveProc = null;
  const basePort = 8041;

  for (let i = 0; i < 3; i += 1) {
    const port = basePort + i;
    const { proc, coldWallMs } = await spawnPythonAndMeasureColdStart(
      port,
      token,
    );
    coldSamples.push(coldWallMs);
    if (i < 2) {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    } else {
      liveProc = proc;
    }
  }

  const pyUrl = `http://127.0.0.1:${basePort + 2}`;
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), { dbName: 'vybe_bench_phase8' });
  await Promise.all(models.map((m) => m.init()));

  const secret = randomBytes(48).toString('hex');
  const config = parseEnv({
    NODE_ENV: 'test',
    PORT: 5043,
    CLIENT_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: secret,
    RECOMMENDATION_SERVICE_URL: pyUrl,
    RECOMMENDATION_INTERNAL_TOKEN: token,
    RECOMMENDATION_RESEARCH_ROOT: RESEARCH_DIR,
  });

  const engineClient = createRecommendationEngineClient(config);
  const eligibilityService = createPlaybackEligibilityService({
    config,
    engineClient,
  });
  const identityService = createRecordingIdentityService({
    eligibilityService,
  });
  const app = createApp({
    config,
    apiLimit: 5000,
    searchLimit: 500,
    trackLimit: 500,
    recommendationLimit: 5000,
    logger: { info() {}, error() {} },
  });

  await User.create({
    displayName: 'Benchmark User',
    email: 'bench@example.com',
    passwordHash: await hashPassword('BenchmarkPass123!'),
  });

  const agent = request.agent(app);
  const csrfRes = await agent
    .get('/api/v1/auth/csrf')
    .set('Origin', 'http://localhost:5173');
  const csrf = csrfRes.body.data.csrfToken;
  const loginRes = await agent
    .post('/api/v1/auth/login')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrf)
    .send({ email: 'bench@example.com', password: 'BenchmarkPass123!' });
  const authHeader = `Bearer ${loginRes.body.data.accessToken}`;

  // Warm caches cleanly
  await eligibilityService.ensureLoaded();
  const warmInit = await agent
    .post('/api/v1/vibe-sessions/start')
    .set('Authorization', authHeader)
    .send({ seedRecordingId: 'fma_small:10', mode: 'stay' });
  const sessionId = warmInit.body.data.session.id;

  const sampleMemory = async () => {
    const ready = await fetch(`${pyUrl}/health/ready`).then((r) => r.json());
    const nodeRssMb = Number(
      (process.memoryUsage().rss / (1024 * 1024)).toFixed(2),
    );
    const pyRssMb = Number(ready?.rss_mb || 0);
    return {
      node_rss_mb: nodeRssMb,
      python_rss_mb: pyRssMb,
      combined_rss_mb: Number((nodeRssMb + pyRssMb).toFixed(2)),
      available_ram_gb: Number(ready?.available_ram_gb || 0),
    };
  };

  const memSamples = [await sampleMemory()];

  // 1. Warm Python recommendation query latency (N=25 Stay, N=25 Deeper)
  const pyStaySamples = [];
  const pyDeeperSamples = [];
  for (let i = 0; i < 25; i += 1) {
    const t0 = performance.now();
    await engineClient.queryRecommendations({
      mode: 'stay',
      seed_recording_id: 'fma_small:10',
      requested_top_k: 10,
      planning_horizon: 3,
      playable_only: true,
    });
    pyStaySamples.push(performance.now() - t0);

    const t1 = performance.now();
    await engineClient.queryRecommendations({
      mode: 'deeper',
      seed_recording_id: 'fma_small:10',
      progression_direction: 'calmer',
      requested_top_k: 10,
      planning_horizon: 3,
      playable_only: true,
    });
    pyDeeperSamples.push(performance.now() - t1);
  }
  memSamples.push(await sampleMemory());

  // 2. Warm Express API recommendation latency & Mode switch latency (N=25 each)
  const expressQuerySamples = [];
  const expressModeSamples = [];
  const e2eQueueGenSamples = [];
  for (let i = 0; i < 25; i += 1) {
    const tq = performance.now();
    const qRes = await agent
      .post(`/api/v1/vibe-sessions/${sessionId}/recommendations`)
      .set('Authorization', authHeader)
      .send({ requestedTopK: 10, planningHorizon: 3 });
    if (qRes.status !== 200) throw new Error(`Query failed ${qRes.status}`);
    expressQuerySamples.push(performance.now() - tq);

    const tm = performance.now();
    const nextMode = i % 2 === 0 ? 'deeper' : 'stay';
    const mRes = await agent
      .post(`/api/v1/vibe-sessions/${sessionId}/mode`)
      .set('Authorization', authHeader)
      .send({
        mode: nextMode,
        ...(nextMode === 'deeper' ? { progressionDirection: 'calmer' } : {}),
        requestedTopK: 10,
        planningHorizon: 3,
      });
    if (mRes.status !== 200)
      throw new Error(`Mode switch failed ${mRes.status}`);
    const dt = performance.now() - tm;
    expressModeSamples.push(dt);
    e2eQueueGenSamples.push(dt);
  }
  memSamples.push(await sampleMemory());

  // 3. Recording identity mapping latency (N=50: mix of verified research-audio + unmapped DB lookup)
  const mappingSamples = [];
  const ytDummyTrack = {
    sourceProvider: 'youtube',
    externalId: 'benchVid001',
    title: 'Benchmark Video',
  };
  for (let i = 0; i < 50; i += 1) {
    const targetTrack =
      i % 2 === 0
        ? {
            sourceProvider: 'research-audio',
            externalId: i % 4 === 0 ? 'fma_small:10' : 'deam:2',
            researchRecordingId: i % 4 === 0 ? 'fma_small:10' : 'deam:2',
          }
        : ytDummyTrack;
    const t0 = performance.now();
    await identityService.resolveIdentity(targetTrack);
    mappingSamples.push(performance.now() - t0);
  }

  // 4. Playback eligibility filtering + audio path check latency (N=100)
  const eligibilitySamples = [];
  const deamEntry = await eligibilityService.getEntryById('deam:2');
  const fmaEntry = await eligibilityService.getEntryById('fma_small:10');
  const restrictedEntry =
    await eligibilityService.getEntryById('fma_small:11262');
  const sampleEntries = [fmaEntry, deamEntry, restrictedEntry].filter(Boolean);
  for (let i = 0; i < 100; i += 1) {
    const entry = sampleEntries[i % sampleEntries.length];
    const t0 = performance.now();
    eligibilityService.resolveAuthorizedAudioFile(entry);
    eligibilityService.toClientTrack(entry);
    eligibilitySamples.push(performance.now() - t0);
  }

  // 5. MongoDB transactional playback event & session operations latency (N=25 each)
  const mongoStartSamples = [];
  const mongoGetSamples = [];
  const mongoEventSamples = [];
  const seedTrack = await Track.findOne({ externalId: 'fma_small:10' });
  for (let i = 0; i < 25; i += 1) {
    const ts = performance.now();
    const sRes = await agent
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', authHeader)
      .send({
        seedRecordingId: 'fma_small:10',
        mode: 'deeper',
        progressionDirection: 'calmer',
      });
    mongoStartSamples.push(performance.now() - ts);
    const sid = sRes.body.data.session.id;

    const tg = performance.now();
    await agent
      .get(`/api/v1/vibe-sessions/${sid}`)
      .set('Authorization', authHeader);
    mongoGetSamples.push(performance.now() - tg);

    const te = performance.now();
    const evRes = await agent
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', authHeader)
      .send({
        eventId: `bench-ev-${i}`,
        eventType: 'complete',
        trackId: String(seedTrack._id),
        recordingId: 'fma_small:10',
        playbackOccurrenceId: `bench-occ-${i}`,
        expectedStateRevision: 0,
        listenedDurationSeconds: 28,
        durationSeconds: 30,
      });
    if (evRes.status !== 200) throw new Error(`Event failed ${evRes.status}`);
    mongoEventSamples.push(performance.now() - te);
  }
  memSamples.push(await sampleMemory());

  const peakPyRss = Math.max(...memSamples.map((m) => m.python_rss_mb));
  const peakNodeRss = Math.max(...memSamples.map((m) => m.node_rss_mb));
  const peakCombinedRss = Math.max(...memSamples.map((m) => m.combined_rss_mb));
  const minAvailRamGb = Math.min(...memSamples.map((m) => m.available_ram_gb));

  const report = {
    generated_at: new Date().toISOString(),
    environment: {
      node_version: process.version,
      workers_python: 1,
      mongodb_topology: 'single-node replica set (isolated)',
    },
    latencies: {
      cold_python_startup: stats(coldSamples),
      warm_python_stay_query: stats(pyStaySamples),
      warm_python_deeper_query: stats(pyDeeperSamples),
      warm_express_query: stats(expressQuerySamples),
      warm_express_mode_switch_and_queue: stats(expressModeSamples),
      recording_identity_mapping: stats(mappingSamples),
      playback_eligibility_filter: stats(eligibilitySamples),
      mongodb_session_start: stats(mongoStartSamples),
      mongodb_session_get: stats(mongoGetSamples),
      mongodb_transactional_playback_event: stats(mongoEventSamples),
      e2e_queue_generation: stats(e2eQueueGenSamples),
    },
    memory: {
      samples: memSamples,
      peak_python_rss_mb: peakPyRss,
      peak_node_rss_mb: peakNodeRss,
      peak_combined_rss_mb: peakCombinedRss,
      min_available_ram_gb: minAvailRamGb,
      ceiling_rss_mb: 4096,
      min_host_ram_floor_gb: 2.0,
    },
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  if (liveProc && !liveProc.killed) liveProc.kill('SIGTERM');
  await mongoose.disconnect();
  await mongo.stop();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
