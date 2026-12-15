import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  models,
  User,
  RefreshSession,
  Track,
  VibeSession,
  ListeningEvent,
  PlaylistItem,
  SavedTrack,
} from '../src/models/index.js';
import { recordFixtureEvent } from '../src/services/resources.service.js';

const origin = 'http://localhost:5173';
const config = parseEnv({
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
});
let mongo, app, alice, bob, tracks;
const password = 'long fictional test passphrase';
const quiet = { info() {}, error() {} };
const payload = (name) => ({
  displayName: name,
  email: name + '@example.test',
  password,
  confirmPassword: password,
});
async function account(name) {
  const agent = request.agent(app);
  const csrfResponse = await agent.get('/api/v1/auth/csrf');
  const csrf = csrfResponse.body.data.csrfToken;
  const csrfCookie = csrfResponse.headers['set-cookie'][0].split(';')[0];
  const response = await agent
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .set('X-CSRF-Token', csrf)
    .send(payload(name));
  expect(response.status).toBe(201);
  return {
    agent,
    csrf,
    csrfCookie,
    token: response.body.data.accessToken,
    user: response.body.data.user,
    cookie: response.headers['set-cookie']
      .find((v) => v.startsWith('vybe_refresh='))
      .split(';')[0],
  };
}
const api = (actor, method, path, body) => {
  const call = actor.agent[method]('/api/v1' + path)
    .set('Origin', origin)
    .set('Authorization', 'Bearer ' + actor.token)
    .set('X-CSRF-Token', actor.csrf);
  return body === undefined ? call : call.send(body);
};
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.2.3' },
  });
  await mongoose.connect(mongo.getUri(), {
    dbName: 'vybe_isolated_phase2_tests',
  });
  await Promise.all(models.map((model) => model.init()));
}, 180000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  // This connection is created exclusively by MongoMemoryReplSet, never .env.
  await Promise.all(models.map((model) => model.deleteMany({})));
  app = createApp({
    config,
    database: { ready: async () => true },
    logger: quiet,
  });
  alice = await account('alice');
  bob = await account('bob');
  tracks = await Track.create(
    [0, 1, 2].map((i) => ({
      sourceProvider: 'fixture',
      externalId: 'fixture-' + i,
      title: 'Illustrative track ' + i,
      metadataSource: 'development-fixture',
    })),
  );
});

describe('authentication and cookie security', () => {
  it('registers with normalized email, Argon2id and no password exposure', async () => {
    const stored = await User.findById(alice.user.id).select('+passwordHash');
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(stored.passwordHash, password)).toBe(true);
    expect((await User.findById(alice.user.id)).passwordHash).toBeUndefined();
    expect(alice.user.passwordHash).toBeUndefined();
    const login = await api(alice, 'post', '/auth/login', {
      email: 'ALICE@example.test',
      password,
    });
    expect(login.status).toBe(200);
    expect(login.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(login.headers['set-cookie'][0]).toContain('SameSite=Strict');
    expect(login.body.data.refreshToken).toBeUndefined();
  });
  it('rejects duplicates and mass assignment', async () => {
    expect(
      (await api(alice, 'post', '/auth/register', payload('alice'))).status,
    ).toBe(409);
    expect(
      (
        await api(alice, 'post', '/auth/register', {
          ...payload('third'),
          role: 'admin',
        })
      ).status,
    ).toBe(400);
    expect(
      (await api(alice, 'post', '/users/me', { displayName: 'x' })).status,
    ).toBe(404);
    expect(
      (
        await api(alice, 'patch', '/users/me', {
          displayName: 'x',
          userId: bob.user.id,
        })
      ).status,
    ).toBe(400);
  });
  it.each([
    { email: 'alice@example.test', password: 'wrong' },
    { email: 'unknown@example.test', password: 'wrong' },
  ])('uses generic invalid credentials', async (body) => {
    const result = await api(alice, 'post', '/auth/login', body);
    expect(result.status).toBe(401);
    expect(result.body.error.code).toBe('INVALID_CREDENTIALS');
  });
  it('rejects unauthenticated, expired, wrong algorithm/issuer/audience and invalid signatures', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    for (const token of [
      'invalid',
      jwt.sign({ sub: alice.user.id, sid: 'family' }, 'wrong'),
      jwt.sign(
        { sub: alice.user.id, sid: 'family' },
        config.JWT_ACCESS_SECRET,
        { algorithm: 'HS384' },
      ),
      jwt.sign(
        { sub: alice.user.id, sid: 'family' },
        config.JWT_ACCESS_SECRET,
        {
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
          expiresIn: -1,
        },
      ),
      jwt.sign(
        { sub: alice.user.id, sid: 'family' },
        config.JWT_ACCESS_SECRET,
        { issuer: 'wrong', audience: config.JWT_AUDIENCE },
      ),
      jwt.sign(
        { sub: alice.user.id, sid: 'family' },
        config.JWT_ACCESS_SECRET,
        { issuer: config.JWT_ISSUER, audience: 'wrong' },
      ),
    ])
      expect(
        (
          await request(app)
            .get('/api/v1/auth/me')
            .set('Authorization', 'Bearer ' + token)
        ).status,
      ).toBe(401);
  });
  it('rotates refresh hashes without extending absolute expiry; detects reuse', async () => {
    const before = await RefreshSession.findOne({
      userId: alice.user.id,
    }).select('+tokenHash');
    const rotated = await api(alice, 'post', '/auth/refresh', {});
    expect(rotated.status).toBe(200);
    const after = await RefreshSession.findById(before._id).select(
      '+tokenHash',
    );
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(after.expiresAt).toEqual(before.expiresAt);
    expect(after.tokenHash).not.toContain(alice.cookie);
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', origin)
      .set('X-CSRF-Token', alice.csrf)
      .set('Cookie', [alice.cookie, alice.csrfCookie])
      .send({});
    expect(reuse.status).toBe(401);
    expect((await api(alice, 'post', '/auth/refresh', {})).status).toBe(401);
  });
  it('fails closed under concurrent refresh and revokes the family', async () => {
    const results = await Promise.all(
      [1, 2].map(() =>
        request(app)
          .post('/api/v1/auth/refresh')
          .set('Origin', origin)
          .set('X-CSRF-Token', alice.csrf)
          .set('Cookie', [alice.cookie, alice.csrfCookie])
          .send({}),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(
      (await RefreshSession.findOne({ userId: alice.user.id })).revokedAt,
    ).toBeTruthy();
  });
  it('rejects expired refresh tokens even before TTL removal', async () => {
    await RefreshSession.updateMany(
      { userId: alice.user.id },
      { expiresAt: new Date(Date.now() - 1000) },
    );
    expect((await api(alice, 'post', '/auth/refresh', {})).status).toBe(401);
  });
  it('logs out one family and all families', async () => {
    expect((await api(alice, 'post', '/auth/logout', {})).status).toBe(204);
    expect((await api(alice, 'post', '/auth/refresh', {})).status).toBe(401);
    await api(bob, 'post', '/auth/login', {
      email: 'bob@example.test',
      password,
    });
    expect((await api(bob, 'post', '/auth/logout-all', {})).status).toBe(204);
    expect(
      await RefreshSession.countDocuments({
        userId: bob.user.id,
        revokedAt: null,
      }),
    ).toBe(0);
  });
  it('requires matching trusted origin and signed CSRF token on cookie endpoints', async () => {
    expect(
      (await alice.agent.post('/api/v1/auth/refresh').send({})).status,
    ).toBe(403);
    expect(
      (
        await api(alice, 'post', '/auth/refresh', {}).set(
          'Origin',
          'https://evil.example',
        )
      ).status,
    ).toBe(403);
    expect(
      (await api(alice, 'post', '/auth/refresh', {}).set('X-CSRF-Token', 'bad'))
        .status,
    ).toBe(403);
    const response = await request(app)
      .get('/api/v1/auth/csrf')
      .set('Origin', origin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-origin']).toBe(origin);
  });
  it('rate limits repeated bad logins', async () => {
    let response;
    for (let i = 0; i < 21; i++)
      response = await api(alice, 'post', '/auth/login', {
        email: 'alice@example.test',
        password: 'wrong',
      });
    expect(response.status).toBe(429);
  });
  it('changes password with current verification and revokes other sessions', async () => {
    await api(alice, 'post', '/auth/login', {
      email: 'alice@example.test',
      password,
    });
    const body = {
      currentPassword: 'wrong',
      password: 'a new long test passphrase',
      confirmPassword: 'a new long test passphrase',
    };
    expect((await api(alice, 'patch', '/users/me/password', body)).status).toBe(
      401,
    );
    expect(
      (
        await api(alice, 'patch', '/users/me/password', {
          ...body,
          currentPassword: password,
        })
      ).status,
    ).toBe(204);
    expect(
      await RefreshSession.countDocuments({
        userId: alice.user.id,
        revokedAt: null,
      }),
    ).toBe(1);
    expect(
      (
        await api(alice, 'post', '/auth/login', {
          email: 'alice@example.test',
          password,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await api(alice, 'post', '/auth/login', {
          email: 'alice@example.test',
          password: body.password,
        })
      ).status,
    ).toBe(200);
  });
});

describe('private resources and database behavior', () => {
  it('materializes only allowlisted development fixtures and is idempotent', async () => {
    expect(
      (
        await request(app)
          .post('/api/v1/tracks/fixtures')
          .send({ externalId: 'sunset-lover' })
      ).status,
    ).toBe(401);
    expect(
      (
        await api(alice, 'post', '/tracks/fixtures', {
          externalId: 'arbitrary-provider-id',
        })
      ).status,
    ).toBe(400);
    const first = await api(alice, 'post', '/tracks/fixtures', {
      externalId: 'sunset-lover',
    });
    const again = await api(alice, 'post', '/tracks/fixtures', {
      externalId: 'sunset-lover',
    });
    expect(first.status).toBe(201);
    expect(first.body.data.metadataSource).toBe('development-fixture');
    expect(again.body.data._id).toBe(first.body.data._id);
  });
  it('persists profile and bounded preferences for the authenticated user only', async () => {
    expect(
      (await api(alice, 'patch', '/users/me', { displayName: 'New name' })).body
        .data.displayName,
    ).toBe('New name');
    expect(
      (
        await api(alice, 'patch', '/users/me/preferences', {
          languages: ['English'],
          defaultMode: 'deeper',
        })
      ).body.data.defaultMode,
    ).toBe('deeper');
    expect((await api(bob, 'get', '/users/me')).body.data.displayName).toBe(
      'bob',
    );
    expect(
      (
        await api(alice, 'patch', '/users/me/preferences', {
          moods: Array(21).fill('calm'),
        })
      ).status,
    ).toBe(400);
  });
  it('validates references, ObjectIds, query operators and required fields', async () => {
    expect((await api(alice, 'get', '/sessions/not-an-id')).status).toBe(400);
    expect(
      (
        await api(alice, 'post', '/sessions', {
          seedTrackId: new mongoose.Types.ObjectId().toString(),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(alice, 'post', '/auth/login', {
          email: { $ne: null },
          password,
        })
      ).status,
    ).toBe(400);
    expect(
      (await api(alice, 'get', '/sessions?userId=' + bob.user.id)).status,
    ).toBe(400);
    await expect(new Track({}).validate()).rejects.toThrow();
    await expect(
      Track.create({
        sourceProvider: 'fixture',
        externalId: 'fixture-0',
        title: 'Duplicate',
        metadataSource: 'development-fixture',
      }),
    ).rejects.toMatchObject({ code: 11000 });
    await expect(
      User.create({
        displayName: 'duplicate',
        email: 'alice@example.test',
        passwordHash: 'test-only',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
  it('enforces session ownership, lifecycle, pagination and history detachment', async () => {
    const created = (
      await api(alice, 'post', '/sessions', {
        name: 'Night',
        selectedMood: 'calm',
      })
    ).body.data;
    const id = created._id;
    for (const method of ['get', 'patch', 'delete'])
      expect(
        (
          await api(
            bob,
            method,
            '/sessions/' + id,
            method === 'patch' ? { name: 'stolen' } : undefined,
          )
        ).status,
      ).toBe(404);
    expect(
      (await api(alice, 'post', '/sessions/' + id + '/resume', {})).status,
    ).toBe(409);
    expect(
      (await api(alice, 'patch', '/sessions/' + id, { status: 'paused' }))
        .status,
    ).toBe(200);
    expect(
      (await api(alice, 'post', '/sessions/' + id + '/resume', {})).body.data
        .status,
    ).toBe('active');
    expect(
      (await api(alice, 'post', '/sessions/' + id + '/save', {})).body.data
        .savedAt,
    ).toBeTruthy();
    expect(
      (await api(alice, 'post', '/sessions/' + id + '/end', {})).body.data
        .status,
    ).toBe('completed');
    expect(
      (
        await api(alice, 'patch', '/sessions/' + id, {
          recommendationMode: 'deeper',
        })
      ).status,
    ).toBe(409);
    await api(alice, 'post', '/sessions', { name: 'Second' });
    expect(
      (await api(alice, 'get', '/sessions?limit=1')).body.data,
    ).toMatchObject({ total: 2, hasMore: true });
    expect(
      (await api(alice, 'get', '/sessions?saved=true')).body.data.total,
    ).toBe(1);
    await recordFixtureEvent(alice.user.id, {
      trackId: tracks[0].id,
      sessionId: id,
      eventType: 'play',
      clientEventId: 'event-1',
      occurredAt: new Date(),
    });
    expect((await api(alice, 'delete', '/sessions/' + id)).status).toBe(204);
    expect(
      (await ListeningEvent.findOne({ userId: alice.user.id })).sessionId,
    ).toBeUndefined();
    expect(await VibeSession.findById(id)).toBeNull();
  });
  it('deduplicates saved tracks and isolates deletion', async () => {
    const body = { trackId: tracks[0].id };
    await Promise.all([
      api(alice, 'post', '/library/saved-tracks', body),
      api(alice, 'post', '/library/saved-tracks', body),
    ]);
    expect(await SavedTrack.countDocuments({ userId: alice.user.id })).toBe(1);
    await api(bob, 'delete', '/library/saved-tracks/' + body.trackId);
    expect(
      (await api(alice, 'get', '/library/saved-tracks')).body.data.total,
    ).toBe(1);
    expect(
      (await api(bob, 'get', '/library/saved-tracks')).body.data.total,
    ).toBe(0);
  });
  it('serializes playlist edits, preserves ordering and removes items on deletion', async () => {
    const id = (await api(alice, 'post', '/playlists', { name: 'Private mix' }))
      .body.data._id;
    expect(
      (await api(bob, 'patch', '/playlists/' + id, { name: 'stolen' })).status,
    ).toBe(404);
    expect((await api(bob, 'get', '/playlists/' + id)).status).toBe(404);
    for (const track of tracks)
      expect(
        (
          await api(alice, 'post', '/playlists/' + id + '/tracks', {
            trackId: track.id,
          })
        ).status,
      ).toBe(201);
    await api(alice, 'post', '/playlists/' + id + '/tracks', {
      trackId: tracks[0].id,
    });
    const before = (await api(alice, 'get', '/playlists/' + id)).body.data;
    expect(before.tracks.total).toBe(3);
    expect(
      (
        await api(alice, 'patch', '/playlists/' + id + '/tracks/reorder', {
          itemId: before.tracks.items[2]._id,
          position: 0,
          revision: before.revision,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(alice, 'patch', '/playlists/' + id + '/tracks/reorder', {
          itemId: before.tracks.items[2]._id,
          position: 0,
          revision: before.revision,
        })
      ).status,
    ).toBe(409);
    const after = (await api(alice, 'get', '/playlists/' + id)).body.data;
    expect(after.tracks.items.map((item) => item.trackId._id)).toEqual([
      tracks[2].id,
      tracks[0].id,
      tracks[1].id,
    ]);
    await api(
      alice,
      'delete',
      '/playlists/' + id + '/tracks/' + before.tracks.items[0]._id,
    );
    expect(
      (await PlaylistItem.find({ playlistId: id }).sort({ position: 1 })).map(
        (item) => item.position,
      ),
    ).toEqual([0, 1]);
    expect((await api(alice, 'delete', '/playlists/' + id)).status).toBe(204);
    expect(await PlaylistItem.countDocuments({ playlistId: id })).toBe(0);
  });
  it('keeps fixture history private, idempotent and clearable without ingestion API', async () => {
    const event = {
      trackId: tracks[0].id,
      clientEventId: 'unique',
      eventType: 'play',
      occurredAt: new Date(),
    };
    await Promise.all([
      recordFixtureEvent(alice.user.id, event),
      recordFixtureEvent(alice.user.id, event),
    ]);
    expect((await api(alice, 'get', '/history')).body.data.total).toBe(1);
    expect((await api(bob, 'get', '/history')).body.data.total).toBe(0);
    expect((await api(alice, 'post', '/history', event)).status).toBe(404);
    await api(bob, 'delete', '/history');
    expect(await ListeningEvent.countDocuments({ userId: alice.user.id })).toBe(
      1,
    );
    await api(alice, 'delete', '/history');
    expect(await ListeningEvent.countDocuments({ userId: alice.user.id })).toBe(
      0,
    );
  });
  it('preserves unique contiguous positions under concurrent additions', async () => {
    const id = (
      await api(alice, 'post', '/playlists', { name: 'Concurrent mix' })
    ).body.data._id;
    const results = await Promise.all(
      tracks.map((track) =>
        api(alice, 'post', '/playlists/' + id + '/tracks', {
          trackId: track.id,
        }),
      ),
    );
    expect(results.every((result) => result.status === 201)).toBe(true);
    const items = await PlaylistItem.find({ playlistId: id }).sort({
      position: 1,
    });
    expect(items.map((item) => item.position)).toEqual([0, 1, 2]);
    expect(new Set(items.map((item) => item.trackId.toString())).size).toBe(3);
  });
});
