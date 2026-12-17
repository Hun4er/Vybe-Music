// Isolated Phase 8 live E2E test server:
// MongoMemoryReplSet + real Python FastAPI recommendation service + Express API.
// Never imports dotenv or server/.env.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../server/src/app.js';
import { parseEnv } from '../server/src/config/env.js';
import { models, User } from '../server/src/models/index.js';
import { hashPassword } from '../server/src/services/auth.service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const RESEARCH_DIR = path.join(REPO_ROOT, 'research');
const PYTHON_EXE = path.join(RESEARCH_DIR, '.venv', 'Scripts', 'python.exe');
const PY_PORT = 8018;
const API_PORT = 5018;
const CLIENT_URL = 'http://localhost:5180';
const INTERNAL_TOKEN = 'phase8-e2e-internal-token-0001';

const YT_STUB_TRACK = {
  sourceProvider: 'youtube',
  externalId: 'vid00000001',
  title: 'External YouTube Discovery Track',
  artists: [],
  channelTitle: 'External Channel',
  album: null,
  artworkUrl: '/artwork/home-6.jpg',
  durationSeconds: 185,
  language: 'en',
  publishedAt: new Date('2025-05-01T00:00:00Z'),
  categoryId: '10',
  embeddable: true,
  regionRestricted: false,
  availabilityStatus: 'available',
  metadataSource: 'official-provider',
  lastVerifiedAt: new Date(),
};

const stubMusicService = {
  isConfigured: () => true,
  async search({ query }) {
    return {
      items: [YT_STUB_TRACK],
      nextPageToken: null,
      prevPageToken: null,
      totalResults: 1,
      query,
      provider: 'youtube',
      cached: false,
    };
  },
  async getTrack(_provider, externalId) {
    return { ...YT_STUB_TRACK, externalId };
  },
  async getTracksBatch(_provider, ids) {
    const map = new Map();
    for (const id of ids) map.set(id, { ...YT_STUB_TRACK, externalId: id });
    return map;
  },
  getQuotaStatus: () => ({ exhausted: false }),
};

async function waitForPython(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health/ready`);
      if (res.status === 200) {
        const body = await res.json();
        if (body?.ready) return;
      }
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Phase 8 Python recommendation engine');
}

const pyProc = spawn(
  PYTHON_EXE,
  [
    '-m',
    'uvicorn',
    'src.serving.app:app',
    '--host',
    '127.0.0.1',
    '--port',
    String(PY_PORT),
  ],
  {
    cwd: RESEARCH_DIR,
    env: {
      ...process.env,
      VYBE_REC_ENV: 'test',
      VYBE_REC_HOST: '127.0.0.1',
      VYBE_REC_PORT: String(PY_PORT),
      VYBE_REC_INTERNAL_TOKEN: INTERNAL_TOKEN,
    },
    stdio: 'ignore',
  },
);

await waitForPython(`http://127.0.0.1:${PY_PORT}`);

const mongo = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  binary: { version: '8.2.3' },
});
await mongoose.connect(mongo.getUri(), {
  dbName: 'vybe_isolated_phase8_e2e',
});
await Promise.all(models.map((m) => m.init()));

await User.create({
  displayName: 'Phase 8 Listener',
  email: 'phase8@example.test',
  passwordHash: await hashPassword('fictional browser passphrase'),
});

const config = parseEnv({
  NODE_ENV: 'test',
  PORT: API_PORT,
  CLIENT_URL,
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
  RECOMMENDATION_SERVICE_URL: `http://127.0.0.1:${PY_PORT}`,
  RECOMMENDATION_INTERNAL_TOKEN: INTERNAL_TOKEN,
  RECOMMENDATION_RESEARCH_ROOT: RESEARCH_DIR,
});

const app = createApp({
  config,
  apiLimit: 3000,
  searchLimit: 300,
  trackLimit: 500,
  recommendationLimit: 3000,
  musicService: stubMusicService,
  database: {
    ready: async () =>
      Boolean((await mongoose.connection.db.admin().ping()).ok),
  },
  logger: { info() {}, error() {} },
});

const server = app.listen(API_PORT, 'localhost', () =>
  console.info(`Isolated Phase 8 E2E API + Python ready on ${API_PORT}`),
);

async function shutdown() {
  server.close();
  if (!pyProc.killed) pyProc.kill('SIGTERM');
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
