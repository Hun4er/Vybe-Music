// Isolated browser-test API. Never imports dotenv or the development database.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { createApp } from '../server/src/app.js';
import { parseEnv } from '../server/src/config/env.js';
import { models, User } from '../server/src/models/index.js';
import { hashPassword } from '../server/src/services/auth.service.js';
import {
  resources,
  recordFixtureEvent,
} from '../server/src/services/resources.service.js';

const mongo = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  binary: { version: '8.2.3' },
});
await mongoose.connect(mongo.getUri(), {
  dbName: 'vybe_isolated_browser_tests',
});
await Promise.all(models.map((model) => model.init()));
const user = await User.create({
  displayName: 'Demo Listener',
  email: 'visual@example.test',
  passwordHash: await hashPassword('fictional browser passphrase'),
});
const track = await resources.fixtureTrack(user._id, {
  externalId: 'sunset-lover',
});
const session = await resources.createSession(user._id, {
  name: 'Evening Drift',
  seedTrackId: track._id.toString(),
  selectedMood: 'Warm',
});
await resources.sessionAction(user._id, session._id, 'save');
await resources.saveTrack(user._id, track._id);
const playlist = await resources.createPlaylist(user._id, {
  name: 'Evening collection',
  description: 'Private development fixture playlist.',
});
await resources.addItem(user._id, playlist._id, track._id);
await recordFixtureEvent(user._id.toString(), {
  trackId: track._id.toString(),
  sessionId: session._id.toString(),
  eventType: 'play',
  clientEventId: 'visual-fixture',
  occurredAt: new Date('2026-12-14T12:00:00Z'),
});
const config = parseEnv({
  NODE_ENV: 'test',
  PORT: 5011,
  CLIENT_URL: 'http://localhost:5178',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
});
const app = createApp({
  config,
  apiLimit: 2000,
  database: {
    ready: async () =>
      Boolean((await mongoose.connection.db.admin().ping()).ok),
  },
  logger: { info() {}, error() {} },
});
const server = app.listen(5011, 'localhost', () =>
  console.info('Isolated browser-test API ready on 5011'),
);
async function close() {
  server.close();
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
