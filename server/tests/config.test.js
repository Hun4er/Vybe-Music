import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { createDatabase } from '../src/config/database.js';
describe('environment validation', () => {
  it('permits credential-free local UI development', () => {
    expect(parseEnv({})).toMatchObject({
      PORT: 5000,
      MONGODB_URI: '',
      CLIENT_URL: 'http://localhost:5173',
    });
  });
  it.each([
    { PORT: 'abc' },
    { PORT: '0' },
    { CLIENT_URL: 'file:///secret' },
    { NODE_ENV: 'invalid' },
    { MONGODB_URI: 'https://wrong.example' },
    { YOUTUBE_API_BASE_URL: 'http://127.0.0.1:8080/youtube' },
    { YOUTUBE_API_BASE_URL: 'https://evil.example/youtube/v3' },
    { YOUTUBE_SEARCH_CACHE_TTL_SECONDS: '5' },
    { YOUTUBE_SEARCH_MAX_RESULTS: '100' },
  ])('rejects invalid environment %j', (source) => {
    expect(() => parseEnv(source)).toThrow('Invalid environment fields:');
  });
  it('applies safe YouTube defaults when optional config is omitted', () => {
    expect(parseEnv({})).toMatchObject({
      YOUTUBE_API_KEY: '',
      YOUTUBE_API_BASE_URL: 'https://www.googleapis.com/youtube/v3',
      YOUTUBE_SEARCH_CACHE_TTL_SECONDS: 600,
      YOUTUBE_REQUEST_TIMEOUT_MS: 10000,
      YOUTUBE_SEARCH_MAX_RESULTS: 20,
    });
  });
  it('redacts bad configuration values', () => {
    expect(() => parseEnv({ PORT: 'secret-port-value' })).toThrow(
      'Invalid environment fields: PORT',
    );
  });
  it('requires MongoDB configuration for production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(
      'MONGODB_URI is required',
    );
  });
});
describe('database adapter', () => {
  it('does not connect when no URI is configured', async () => {
    const connection = { connect: vi.fn() };
    expect(await createDatabase(connection).connect('')).toBe(false);
    expect(connection.connect).not.toHaveBeenCalled();
  });
  it('requires an actual connected state before pinging', async () => {
    expect(
      await createDatabase({ connection: { readyState: 0 } }).ready(),
    ).toBe(false);
  });
  it('pings MongoDB before claiming readiness', async () => {
    const ping = vi.fn().mockResolvedValue({ ok: 1 });
    const db = createDatabase({
      connection: { readyState: 1, db: { admin: () => ({ ping }) } },
    });
    expect(await db.ready()).toBe(true);
    expect(ping).toHaveBeenCalledOnce();
  });
  it('returns unavailable when ping fails', async () => {
    const db = createDatabase({
      connection: {
        readyState: 1,
        db: {
          admin: () => ({
            ping: vi.fn().mockRejectedValue(new Error('offline')),
          }),
        },
      },
    });
    expect(await db.ready()).toBe(false);
  });
  it('closes through the Mongoose adapter', async () => {
    const disconnect = vi.fn();
    await createDatabase({ disconnect }).close();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
