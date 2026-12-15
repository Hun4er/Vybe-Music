import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authService } from '../services/auth.service.js';
import { authController } from '../controllers/auth.controller.js';
import { resourceController as resource } from '../controllers/resources.controller.js';
import { cookieSecurity, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as schema from '../validation/schemas.js';

const limit = (max) =>
  rateLimit({
    windowMs: 15 * 60_000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts; try again later',
      },
    },
  });
export function accountRoutes(config) {
  const router = Router();
  const service = authService(config);
  const cookies = cookieSecurity(config);
  const auth = requireAuth(service);
  const controller = authController(service, cookies);
  const check = (
    body = schema.empty,
    params = schema.empty,
    query = schema.empty,
  ) => validate({ body, params, query });
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/auth/csrf', limit(120), check(), cookies.csrfToken);
  router.post(
    '/auth/register',
    limit(10),
    check(schema.registerBody),
    cookies.csrf,
    controller.register,
  );
  router.post(
    '/auth/login',
    limit(20),
    check(schema.loginBody),
    cookies.csrf,
    controller.login,
  );
  router.post(
    '/auth/refresh',
    limit(120),
    check(),
    cookies.csrf,
    controller.refresh,
  );
  router.post('/auth/logout', check(), cookies.csrf, controller.logout);
  router.post(
    '/auth/logout-all',
    check(),
    cookies.csrf,
    auth,
    controller.logoutAll,
  );
  router.get('/auth/me', check(), auth, controller.me);
  router.post(
    '/tracks/fixtures',
    check(schema.fixtureBody),
    auth,
    resource('fixtureTrack', ({ body }) => [body], 201),
  );
  router.get('/users/me', check(), auth, controller.me);
  router.patch(
    '/users/me',
    check(schema.profileBody),
    auth,
    resource('profile', ({ body }) => [body]),
  );
  router.get('/users/me/preferences', check(), auth, (req, res) =>
    res.json({ success: true, data: req.auth.user.preferences }),
  );
  router.patch(
    '/users/me/preferences',
    check(schema.preferenceBody),
    auth,
    resource('preferences', ({ body }) => [body]),
  );
  router.patch(
    '/users/me/password',
    limit(10),
    check(schema.passwordBody),
    auth,
    controller.password,
  );

  router.post(
    '/sessions',
    check(schema.sessionBody),
    auth,
    resource('createSession', ({ body }) => [body], 201),
  );
  router.get(
    '/sessions',
    check(schema.empty, schema.empty, schema.sessionQuery),
    auth,
    resource('listSessions', ({ query }) => [query]),
  );
  router.get(
    '/sessions/:id',
    check(schema.empty, schema.idParams),
    auth,
    resource('getSession', ({ params }) => [params.id]),
  );
  router.patch(
    '/sessions/:id',
    check(schema.sessionPatch, schema.idParams),
    auth,
    resource('updateSession', ({ params, body }) => [params.id, body]),
  );
  for (const action of ['save', 'resume', 'end'])
    router.post(
      '/sessions/:id/' + action,
      check(schema.empty, schema.idParams),
      auth,
      resource('sessionAction', ({ params }) => [params.id, action]),
    );
  router.delete(
    '/sessions/:id',
    check(schema.empty, schema.idParams),
    auth,
    resource('deleteSession', ({ params }) => [params.id], 204),
  );

  router.get(
    '/library/saved-tracks',
    check(schema.empty, schema.empty, schema.pagination),
    auth,
    resource('listSaved', ({ query }) => [query]),
  );
  router.post(
    '/library/saved-tracks',
    check(schema.trackBody),
    auth,
    resource('saveTrack', ({ body }) => [body.trackId], 201),
  );
  router.delete(
    '/library/saved-tracks/:trackId',
    check(schema.empty, schema.trackParams),
    auth,
    resource('removeSaved', ({ params }) => [params.trackId], 204),
  );
  router.get(
    '/playlists',
    check(schema.empty, schema.empty, schema.pagination),
    auth,
    resource('listPlaylists', ({ query }) => [query]),
  );
  router.post(
    '/playlists',
    check(schema.playlistBody),
    auth,
    resource('createPlaylist', ({ body }) => [body], 201),
  );
  router.get(
    '/playlists/:id',
    check(schema.empty, schema.idParams, schema.pagination),
    auth,
    resource('getPlaylist', ({ params, query }) => [params.id, query]),
  );
  router.patch(
    '/playlists/:id',
    check(schema.playlistPatch, schema.idParams),
    auth,
    resource('updatePlaylist', ({ params, body }) => [params.id, body]),
  );
  router.delete(
    '/playlists/:id',
    check(schema.empty, schema.idParams),
    auth,
    resource('deletePlaylist', ({ params }) => [params.id], 204),
  );
  router.post(
    '/playlists/:id/tracks',
    check(schema.trackBody, schema.idParams),
    auth,
    resource('addItem', ({ params, body }) => [params.id, body.trackId], 201),
  );
  router.delete(
    '/playlists/:id/tracks/:itemId',
    check(schema.empty, schema.itemParams),
    auth,
    resource('removeItem', ({ params }) => [params.id, params.itemId], 204),
  );
  router.patch(
    '/playlists/:id/tracks/reorder',
    check(schema.orderBody, schema.idParams),
    auth,
    resource('orderItem', ({ params, body }) => [params.id, body.itemId, body]),
  );
  router.get(
    '/history',
    check(schema.empty, schema.empty, schema.pagination),
    auth,
    resource('history', ({ query }) => [query]),
  );
  router.delete(
    '/history',
    check(),
    auth,
    resource('clearHistory', () => [], 204),
  );
  return router;
}
