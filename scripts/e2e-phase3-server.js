// Isolated Phase 3 browser-test API. Never imports dotenv or server/.env.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { createApp } from '../server/src/app.js';
import { parseEnv } from '../server/src/config/env.js';
import { models, User } from '../server/src/models/index.js';
import { hashPassword } from '../server/src/services/auth.service.js';
import {
  providerNotConfiguredError,
  quotaExhaustedError,
  YouTubeProviderError,
} from '../server/src/providers/youtube/youtube.errors.js';

const CATALOG = [
  {
    sourceProvider: 'youtube',
    externalId: 'vid00000001',
    title: 'Sunset Horizon (Official Video)',
    artists: [],
    channelTitle: 'Lofi Horizon',
    album: null,
    artworkUrl: '/artwork/home-6.jpg',
    durationSeconds: 210,
    language: 'en',
    publishedAt: new Date('2025-05-01T00:00:00Z'),
    categoryId: '10',
    embeddable: true,
    regionRestricted: false,
    availabilityStatus: 'available',
    metadataSource: 'official-provider',
    lastVerifiedAt: new Date(),
  },
  {
    sourceProvider: 'youtube',
    externalId: 'vid00000002',
    title: 'Midnight Rain Acoustic (Hindi Indie)',
    artists: [],
    channelTitle: 'Acoustic India',
    album: null,
    artworkUrl: '/artwork/home-8.jpg',
    durationSeconds: 245,
    language: 'hi',
    publishedAt: new Date('2025-06-15T00:00:00Z'),
    categoryId: '10',
    embeddable: true,
    regionRestricted: false,
    availabilityStatus: 'available',
    metadataSource: 'official-provider',
    lastVerifiedAt: new Date(),
  },
  {
    sourceProvider: 'youtube',
    externalId: 'vid00000003',
    title: 'Velvet Drift',
    artists: [],
    channelTitle: 'Ambient Waves',
    album: null,
    artworkUrl: '/artwork/home-7.jpg',
    durationSeconds: 195,
    language: 'en',
    publishedAt: new Date('2025-07-10T00:00:00Z'),
    categoryId: '10',
    embeddable: true,
    regionRestricted: false,
    availabilityStatus: 'available',
    metadataSource: 'official-provider',
    lastVerifiedAt: new Date(),
  },
  {
    sourceProvider: 'youtube',
    externalId: 'vidRestrict',
    title: 'Restricted Vault Track',
    artists: [],
    channelTitle: 'Label Vault',
    album: null,
    artworkUrl: '/artwork/home-9.jpg',
    durationSeconds: 180,
    language: 'en',
    publishedAt: new Date('2025-02-10T00:00:00Z'),
    categoryId: '10',
    embeddable: false,
    regionRestricted: true,
    availabilityStatus: 'unavailable',
    metadataSource: 'official-provider',
    lastVerifiedAt: new Date(),
  },
];

const stubMusicService = {
  isConfigured: () => true,
  async search({ query }) {
    const q = query.trim().toLowerCase();
    if (q === 'quota-error') throw quotaExhaustedError();
    if (q === 'unconfigured-error') throw providerNotConfiguredError();
    if (q === 'empty-none') {
      return {
        items: [],
        nextPageToken: null,
        prevPageToken: null,
        totalResults: 0,
        query,
        provider: 'youtube',
        cached: false,
      };
    }
    return {
      items: CATALOG,
      nextPageToken: null,
      prevPageToken: null,
      totalResults: CATALOG.length,
      query,
      provider: 'youtube',
      cached: false,
    };
  },
  async getTrack(_provider, externalId) {
    const found = CATALOG.find((item) => item.externalId === externalId);
    if (!found) {
      throw new YouTubeProviderError(404, 'TRACK_NOT_FOUND', 'Track not found');
    }
    return found;
  },
  async getTracksBatch(_provider, ids) {
    const map = new Map();
    for (const id of ids) {
      const found = CATALOG.find((item) => item.externalId === id);
      if (found) map.set(id, found);
    }
    return map;
  },
  getQuotaStatus: () => ({ exhausted: false }),
};

const mongo = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  binary: { version: '8.2.3' },
});
await mongoose.connect(mongo.getUri(), {
  dbName: 'vybe_isolated_phase3_tests',
});
await Promise.all(models.map((model) => model.init()));

await User.create({
  displayName: 'Phase 3 Listener',
  email: 'phase3@example.test',
  passwordHash: await hashPassword('fictional browser passphrase'),
});

const config = parseEnv({
  NODE_ENV: 'test',
  PORT: 5012,
  CLIENT_URL: 'http://localhost:5179',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
});

const app = createApp({
  config,
  apiLimit: 3000,
  searchLimit: 300,
  trackLimit: 500,
  musicService: stubMusicService,
  database: {
    ready: async () =>
      Boolean((await mongoose.connection.db.admin().ping()).ok),
  },
  logger: { info() {}, error() {} },
});

const server = app.listen(5012, 'localhost', () =>
  console.info('Isolated Phase 3 browser-test API ready on 5012'),
);

async function close() {
  server.close();
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
