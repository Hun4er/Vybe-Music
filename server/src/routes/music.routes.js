import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { authService } from '../services/auth.service.js';
import { musicController } from '../controllers/music.controller.js';
import * as schema from '../validation/schemas.js';

const createLimiter = (max) =>
  rateLimit({
    windowMs: 60_000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many music requests; try again shortly',
      },
    },
  });

export function musicRoutes({
  config,
  musicService,
  eligibilityService,
  searchLimit = 20,
  trackLimit = 60,
}) {
  const router = Router();
  const controller = musicController(musicService, { eligibilityService });

  router.get(
    '/music/search',
    createLimiter(searchLimit),
    validate({
      query: schema.musicSearchQuery,
      params: schema.empty,
      body: schema.empty,
    }),
    controller.search,
  );

  router.get(
    '/music/tracks/:provider/:externalId',
    createLimiter(trackLimit),
    validate({
      params: schema.musicTrackParams,
      query: schema.empty,
      body: schema.empty,
    }),
    controller.getTrack,
  );

  if (config?.JWT_ACCESS_SECRET) {
    const auth = requireAuth(authService(config));

    router.post(
      '/music/tracks/resolve',
      createLimiter(trackLimit),
      auth,
      validate({
        body: schema.resolveTrackBody,
        params: schema.empty,
        query: schema.empty,
      }),
      controller.resolveTrack,
    );

    router.post(
      '/history/events',
      createLimiter(trackLimit),
      auth,
      validate({
        body: schema.listeningEventBody,
        params: schema.empty,
        query: schema.empty,
      }),
      controller.recordEvent,
    );
  }

  return router;
}
