import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
const logger = { info: vi.fn(), error: vi.fn() };
const database = { ready: vi.fn() };
function app(registerRoutes) {
  return createApp({
    config: { CLIENT_URL: 'http://localhost:5173' },
    database,
    logger,
    registerRoutes,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  database.ready.mockResolvedValue(false);
});
describe('API foundation', () => {
  it('reports liveness independently of MongoDB', async () => {
    const response = await request(app()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: { status: 'ok', service: 'vybe-api' },
    });
    expect(database.ready).not.toHaveBeenCalled();
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
  it('returns 503 when MongoDB is disconnected', async () => {
    const response = await request(app()).get('/api/v1/ready');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      data: { status: 'not_ready', dependencies: { mongodb: 'unavailable' } },
    });
  });
  it('returns ready only when the dependency check succeeds', async () => {
    database.ready.mockResolvedValue(true);
    const response = await request(app()).get('/api/v1/ready');
    expect(response.status).toBe(200);
    expect(response.body.data.dependencies.mongodb).toBe('connected');
  });
  it('handles rejected readiness checks as unavailable', async () => {
    database.ready.mockRejectedValue(new Error('private connection details'));
    const response = await request(app()).get('/api/v1/ready');
    expect(response.status).toBe(503);
    expect(response.text).not.toContain('private');
  });
  it('provides a consistent unknown-route response', async () => {
    const response = await request(app()).get('/api/v1/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
  it('handles async errors without leaking secrets or stack traces', async () => {
    const response = await request(
      app((server) =>
        server.get('/api/v1/fail', async () => {
          throw new Error('secret-password');
        }),
      ),
    ).get('/api/v1/fail');
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(response.text).not.toContain('secret-password');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      'secret-password',
    );
  });
  it('rejects malformed JSON', async () => {
    const response = await request(app())
      .post('/api/v1/unknown')
      .set('Content-Type', 'application/json')
      .send('{broken');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
  });
  it('limits request payload size', async () => {
    const response = await request(app())
      .post('/api/v1/unknown')
      .send({ large: 'x'.repeat(17000) });
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
  it('allows the configured frontend origin', async () => {
    const response = await request(app())
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173');
    expect(response.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173',
    );
  });
  it('rejects other origins with a sanitized error', async () => {
    const response = await request(app())
      .get('/api/v1/health')
      .set('Origin', 'https://untrusted.example');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
  it('does not log query strings or request bodies', async () => {
    await request(app()).get('/api/v1/health?api_key=private-value');
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(
      'private-value',
    );
  });
  it('limits repeated API requests with a consistent response', async () => {
    const server = app();
    let response;
    for (let i = 0; i < 121; i++)
      response = await request(server).get('/api/v1/health');
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMITED');
  });
});
