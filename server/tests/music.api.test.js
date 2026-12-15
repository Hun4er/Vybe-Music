import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { models, Track, ListeningEvent } from '../src/models/index.js';
import { refreshStaleTracks } from '../src/services/track.service.js';

let mongo;
const secret = randomBytes(48).toString('hex');

const sampleTrack = {
  sourceProvider: 'youtube',
  externalId: 'dQw4w9WgXcQ',
  title: 'Night Drive Official Audio',
  artists: [],
  channelTitle: 'Night Drive Channel',
  album: null,
  artworkUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  durationSeconds: 213,
  language: 'en',
  publishedAt: new Date('2025-01-01T00:00:00Z'),
  categoryId: '10',
  embeddable: true,
  regionRestricted: false,
  availabilityStatus: 'available',
  metadataSource: 'official-provider',
  lastVerifiedAt: new Date(),
};

function makeStubMusicService() {
  return {
    isConfigured: () => true,
    search: vi.fn(async ({ query, pageToken }) => ({
      items: [sampleTrack],
      nextPageToken: pageToken ? null : 'PAGE_2',
      prevPageToken: null,
      totalResults: 1,
      query,
      provider: 'youtube',
      cached: false,
    })),
    getTrack: vi.fn(async (_provider, externalId) => ({
      ...sampleTrack,
      externalId,
    })),
    getTracksBatch: vi.fn(async (_provider, ids) => {
      const map = new Map();
      for (const id of ids) {
        if (id === 'removed12345') continue;
        map.set(id, {
          ...sampleTrack,
          externalId: id,
          title: 'Refreshed Title',
        });
      }
      return map;
    }),
    getQuotaStatus: () => ({ exhausted: false }),
  };
}

function makeApp(musicService = makeStubMusicService(), overrides = {}) {
  const config = parseEnv({
    NODE_ENV: 'test',
    CLIENT_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: secret,
  });
  return createApp({
    config,
    database: { ready: async () => true },
    logger: { info() {}, error() {} },
    musicService,
    apiLimit: 500,
    ...overrides,
  });
}

async function registerUser(app, email = 'listener@example.test') {
  const agent = request.agent(app);
  const csrfRes = await agent
    .get('/api/v1/auth/csrf')
    .set('Origin', 'http://localhost:5173');
  const csrf = csrfRes.body.data.csrfToken;
  const res = await agent
    .post('/api/v1/auth/register')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrf)
    .send({
      displayName: 'Phase 3 Listener',
      email,
      password: 'long enough passphrase',
      confirmPassword: 'long enough passphrase',
    });
  return {
    agent,
    csrf,
    token: res.body.data.accessToken,
    user: res.body.data.user,
  };
}

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), { dbName: 'vybe_phase3_api_tests' });
  await Promise.all(models.map((m) => m.init()));
}, 180_000);

beforeEach(async () => {
  await Promise.all(models.map((m) => m.deleteMany({})));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

describe('Music search and track API', () => {
  it('supports public music search and track metadata with validation', async () => {
    const stub = makeStubMusicService();
    const app = makeApp(stub);

    const ok = await request(app).get('/api/v1/music/search?q=lofi%20beats');
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
    expect(ok.body.data.items).toHaveLength(1);
    expect(ok.body.data.items[0].channelTitle).toBe('Night Drive Channel');

    const trackRes = await request(app).get(
      '/api/v1/music/tracks/youtube/dQw4w9WgXcQ',
    );
    expect(trackRes.status).toBe(200);
    expect(trackRes.body.data.externalId).toBe('dQw4w9WgXcQ');

    for (const bad of [
      '/api/v1/music/search?q=%20%20',
      `/api/v1/music/search?q=${'a'.repeat(121)}`,
      '/api/v1/music/search?q=ok&maxResults=99',
      '/api/v1/music/tracks/spotify/dQw4w9WgXcQ',
      '/api/v1/music/tracks/youtube/bad-id',
    ]) {
      const res = await request(app).get(bad);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('rate-limits excessive music search requests', async () => {
    const app = makeApp(makeStubMusicService(), { searchLimit: 3 });
    let last;
    for (let i = 0; i < 4; i++) {
      last = await request(app).get('/api/v1/music/search?q=ambient');
    }
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });

  it('resolves YouTube tracks idempotently and integrates with library, playlists, sessions, and events', async () => {
    const stub = makeStubMusicService();
    const app = makeApp(stub);
    const { token } = await registerUser(app, 'owner@example.test');
    const other = await registerUser(app, 'other@example.test');

    // Resolve twice; should avoid duplicate Track rows and reuse fresh DB record.
    const r1 = await request(app)
      .post('/api/v1/music/tracks/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceProvider: 'youtube', externalId: 'dQw4w9WgXcQ' });
    const r2 = await request(app)
      .post('/api/v1/music/tracks/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceProvider: 'youtube', externalId: 'dQw4w9WgXcQ' });
    expect(r1.status).toBe(200);
    expect(r2.body.data._id).toBe(r1.body.data._id);
    expect(await Track.countDocuments({ sourceProvider: 'youtube' })).toBe(1);
    expect(stub.getTrack).toHaveBeenCalledTimes(1);

    const trackId = r1.body.data._id;

    // Save track & create playlist with real track.
    const saved = await request(app)
      .post('/api/v1/library/saved-tracks')
      .set('Authorization', `Bearer ${token}`)
      .send({ trackId });
    expect(saved.status).toBe(201);

    const pl = await request(app)
      .post('/api/v1/playlists')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Late Night YouTube' });
    const added = await request(app)
      .post(`/api/v1/playlists/${pl.body.data._id}/tracks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ trackId });
    expect(added.status).toBe(201);

    // Create Vibe Session seeded by real YouTube track.
    const session = await request(app)
      .post('/api/v1/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'YouTube Drift',
        seedTrackId: trackId,
        recommendationMode: 'deeper',
      });
    expect(session.status).toBe(201);
    const loadedSession = await request(app)
      .get(`/api/v1/sessions/${session.body.data._id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(loadedSession.body.data.seedTrackId.externalId).toBe('dQw4w9WgXcQ');

    // Record real playback event; enforce ownership and idempotency.
    const eventPayload = {
      trackId,
      sessionId: session.body.data._id,
      playbackInstanceId: 'inst-1',
      eventType: 'play',
      playbackPositionSeconds: 0,
      listenedDurationSeconds: 0,
      clientEventId: 'evt-1',
      occurredAt: new Date().toISOString(),
    };
    const ev1 = await request(app)
      .post('/api/v1/history/events')
      .set('Authorization', `Bearer ${token}`)
      .send(eventPayload);
    const ev2 = await request(app)
      .post('/api/v1/history/events')
      .set('Authorization', `Bearer ${token}`)
      .send(eventPayload);
    expect(ev1.status).toBe(201);
    expect(ev2.body.data._id).toBe(ev1.body.data._id);
    expect(ev1.body.data.source).toBe('youtube-iframe-player');
    expect(await ListeningEvent.countDocuments({})).toBe(1);

    // Other user cannot attach event to owner's session.
    const badOwner = await request(app)
      .post('/api/v1/history/events')
      .set('Authorization', `Bearer ${other.token}`)
      .send({ ...eventPayload, clientEventId: 'evt-other' });
    expect(badOwner.status).toBe(404);

    // Excessive listening duration rejected.
    const badDuration = await request(app)
      .post('/api/v1/history/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ...eventPayload,
        clientEventId: 'evt-huge',
        listenedDurationSeconds: 50000,
      });
    expect(badDuration.status).toBe(400);
    expect(badDuration.body.error.code).toBe('INVALID_LISTENING_DURATION');

    // Clear history removes events while keeping playlists & sessions.
    const cleared = await request(app)
      .delete('/api/v1/history')
      .set('Authorization', `Bearer ${token}`);
    expect(cleared.status).toBe(204);
    expect(await ListeningEvent.countDocuments({})).toBe(0);
  });

  it('refreshes stale 30-day metadata and marks missing videos unavailable without deleting references', async () => {
    const staleDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    await Track.create([
      {
        ...sampleTrack,
        externalId: 'dQw4w9WgXcQ',
        title: 'Old Title',
        lastVerifiedAt: staleDate,
      },
      {
        ...sampleTrack,
        externalId: 'removed12345',
        title: 'Soon Removed',
        lastVerifiedAt: staleDate,
      },
    ]);

    const tracks = await Track.find({ sourceProvider: 'youtube' }).lean();
    await refreshStaleTracks(makeStubMusicService(), tracks);

    const refreshed = await Track.findOne({ externalId: 'dQw4w9WgXcQ' }).lean();
    const removed = await Track.findOne({ externalId: 'removed12345' }).lean();
    expect(refreshed.title).toBe('Refreshed Title');
    expect(refreshed.availabilityStatus).toBe('available');
    expect(removed.availabilityStatus).toBe('unavailable');
    expect(removed.embeddable).toBe(false);
  });

  it('resolves allowlisted local-audio hybrid tracks and records html5-audio-player events', async () => {
    const app = makeApp(makeStubMusicService());
    const { token } = await registerUser(app, 'audio@example.test');

    const resolved = await request(app)
      .post('/api/v1/music/tracks/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceProvider: 'local-audio',
        externalId: 'iframe-companion-demo',
      });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.audioSource.streamUrl).toBe(
      '/audio/iframe-companion-demo.wav',
    );
    expect(resolved.body.data.videoSource.externalId).toBe('M7lc1UVf-VE');
    expect(resolved.body.data.verifiedRecordingMatch).toBe(true);

    const badLocal = await request(app)
      .post('/api/v1/music/tracks/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceProvider: 'local-audio', externalId: 'not-allowlisted' });
    expect(badLocal.status).toBe(400);

    const ev = await request(app)
      .post('/api/v1/history/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        trackId: resolved.body.data._id,
        playbackInstanceId: 'audio-inst-1',
        playbackEngine: 'audio',
        eventType: 'play',
        playbackPositionSeconds: 0,
        listenedDurationSeconds: 0,
        clientEventId: 'audio-evt-1',
        occurredAt: new Date().toISOString(),
      });
    expect(ev.status).toBe(201);
    expect(ev.body.data.source).toBe('html5-audio-player');
  });
});
