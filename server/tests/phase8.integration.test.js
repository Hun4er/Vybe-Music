import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { models } from '../src/models/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const RESEARCH_DIR = path.join(REPO_ROOT, 'research');
const PYTHON_EXE = path.join(RESEARCH_DIR, '.venv', 'Scripts', 'python.exe');
const INTERNAL_TOKEN = 'phase8-real-integration-token-0001';

let pyProc;
let pyPort;
let mongo;
let app;
const jwtSecret = randomBytes(48).toString('hex');

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForPythonReady(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health/ready`);
      if (res.status === 200) {
        const body = await res.json();
        if (body?.ready) return body;
      }
    } catch {
      /* waiting for startup */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    'Timed out waiting for Python FastAPI recommendation service',
  );
}

async function stopPythonService() {
  if (!pyProc || pyProc.killed) return;
  pyProc.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        pyProc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 3000);
    pyProc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function registerListener(email) {
  const agent = request.agent(app);
  const csrf = (
    await agent.get('/api/v1/auth/csrf').set('Origin', 'http://localhost:5173')
  ).body.data.csrfToken;
  const reg = await agent
    .post('/api/v1/auth/register')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrf)
    .send({
      displayName: 'Integration Listener',
      email,
      password: 'correct horse battery staple',
      confirmPassword: 'correct horse battery staple',
    });
  return { token: reg.body.data.accessToken };
}

beforeAll(async () => {
  pyPort = await getFreePort();
  pyProc = spawn(
    PYTHON_EXE,
    [
      '-m',
      'uvicorn',
      'src.serving.app:app',
      '--host',
      '127.0.0.1',
      '--port',
      String(pyPort),
    ],
    {
      cwd: RESEARCH_DIR,
      env: {
        ...process.env,
        VYBE_REC_ENV: 'test',
        VYBE_REC_HOST: '127.0.0.1',
        VYBE_REC_PORT: String(pyPort),
        VYBE_REC_INTERNAL_TOKEN: INTERNAL_TOKEN,
      },
      stdio: 'ignore',
    },
  );

  await waitForPythonReady(`http://127.0.0.1:${pyPort}`, 45000);

  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), { dbName: 'vybe_phase8_integration' });
  await Promise.all(models.map((m) => m.init()));
}, 180000);

afterAll(async () => {
  await stopPythonService();
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  await Promise.all(models.map((m) => m.deleteMany({})));
  const config = parseEnv({
    NODE_ENV: 'test',
    PORT: 5000,
    CLIENT_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: jwtSecret,
    RECOMMENDATION_SERVICE_URL: `http://127.0.0.1:${pyPort}`,
    RECOMMENDATION_INTERNAL_TOKEN: INTERNAL_TOKEN,
    RECOMMENDATION_RESEARCH_ROOT: RESEARCH_DIR,
  });
  app = createApp({
    config,
    database: { ready: async () => true },
    logger: { info() {}, error() {} },
    apiLimit: 2000,
    recommendationLimit: 2000,
  });
});

describe('Phase 8 Live Node.js <-> Python FastAPI Integration', () => {
  it('executes full session lifecycle across Stay in the Vibe, Go Deeper, real audio Range streaming, progression advancement, reload & outage degradation', async () => {
    const cov = await request(app).get('/api/v1/recommendations/coverage');
    expect(cov.status).toBe(200);
    expect(cov.body.data.engineReady).toBe(true);
    expect(cov.body.data.baselineCount).toBe(2802);
    expect(cov.body.data.dynamicCount).toBeGreaterThanOrEqual(0);
    expect(cov.body.data.corpusSize).toBe(2802 + cov.body.data.dynamicCount);
    expect(cov.body.data.playableCount).toBe(2797 + cov.body.data.dynamicCount);
    expect(cov.body.data.restrictedCount).toBe(5);

    const catalog = await request(app).get(
      '/api/v1/recommendations/supported-tracks?limit=5',
    );
    expect(catalog.status).toBe(200);
    expect(catalog.body.data.items.length).toBe(5);

    // Stream real DEAM MP3 audio byte range
    const streamRes = await request(app)
      .get('/api/v1/recommendations/audio/deam:2')
      .set('Range', 'bytes=0-1023');
    expect(streamRes.status).toBe(206);
    expect(streamRes.headers['content-type']).toBe('audio/mpeg');
    expect(streamRes.headers['cross-origin-resource-policy']).toBe(
      'cross-origin',
    );

    const { token } = await registerListener('real-p8@example.test');

    // Start Stay session on real corpus recording deam:2
    const start = await request(app)
      .post('/api/v1/vibe-sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ seedRecordingId: 'deam:2', mode: 'stay' });
    expect(start.status).toBe(201);
    expect(start.body.data.supported).toBe(true);
    const sid = start.body.data.session.id;
    const stayTop = start.body.data.queueTracks.map((t) => t.id);
    expect(stayTop.length).toBeGreaterThanOrEqual(5);

    // Switch to Go Deeper (calmer) and verify ranking differs cleanly from Stay
    const deeper = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/mode`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'deeper',
        progressionDirection: 'calmer',
        expectedStateRevision: 0,
      });
    expect(deeper.status).toBe(200);
    expect(deeper.body.data.session.stateRevision).toBe(1);
    expect(
      deeper.body.data.session.original_anchor?.seed_recording_id ??
        deeper.body.data.session.anchorState.seed_recording_id,
    ).toBe('deam:2');
    const deeperTop = deeper.body.data.queueTracks.map((t) => t.id);
    expect(deeperTop).not.toEqual(stayTop);

    // Qualifying playback completion advances progression ONCE per playbackOccurrenceId
    const firstRec = deeperTop[0];
    const comp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        eventId: 'int-comp-1',
        eventType: 'complete',
        recordingId: firstRec,
        playbackOccurrenceId: 'occ-int-1',
        expectedStateRevision: 1,
        listenedDurationSeconds: 40,
        durationSeconds: 45,
        completionRatio: 0.89,
      });
    expect(comp.status).toBe(200);
    expect(comp.body.data.progressionAdvanced).toBe(true);
    expect(comp.body.data.session.progressionStepCount).toBe(1);

    // Duplicate completion with new eventId for SAME occurrence must NOT advance again
    const dupComp = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/events`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        eventId: 'int-comp-dup',
        eventType: 'complete',
        recordingId: firstRec,
        playbackOccurrenceId: 'occ-int-1',
        expectedStateRevision: 2,
        listenedDurationSeconds: 45,
        durationSeconds: 45,
        completionRatio: 1.0,
      });
    expect(dupComp.status).toBe(200);
    expect(dupComp.body.data.progressionAdvanced).toBe(false);
    expect(dupComp.body.data.session.progressionStepCount).toBe(1);

    // Reload persisted session + read-only query does NOT mutate revision or stepCount
    const reloaded = await request(app)
      .get(`/api/v1/vibe-sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`);
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.data.session.progressionStepCount).toBe(1);

    // Graceful degradation when Python service shuts down
    await stopPythonService();
    const degraded = await request(app)
      .post(`/api/v1/vibe-sessions/${sid}/mode`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'stay',
        expectedStateRevision: reloaded.body.data.session.stateRevision,
      });
    expect(degraded.status).toBe(503);
    expect(degraded.body.error.code).toBe('RECOMMENDATION_ENGINE_UNAVAILABLE');
  }, 60000);
});
