import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { validate } from '../middleware/validate.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { authService } from '../services/auth.service.js';
import { createRecommendationController } from '../controllers/recommendation.controller.js';
import * as baseSchema from '../validation/schemas.js';
import * as recSchema from '../validation/recommendation.schemas.js';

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
        message: 'Too many recommendation requests; try again shortly',
      },
    },
  });

export function recommendationRoutes({
  config,
  engineClient,
  eligibilityService,
  orchestrator,
  providerRegistry,
  musicIntelligenceService,
  featureExtractionJobService,
  recommendationRouter,
  recommendationLimit = 120,
}) {
  const router = Router();
  const controller = createRecommendationController({
    config,
    engineClient,
    eligibilityService,
    orchestrator,
    providerRegistry,
    musicIntelligenceService,
    featureExtractionJobService,
    recommendationRouter,
  });

  router.get(
    '/recommendations/supported-tracks',
    createLimiter(recommendationLimit),
    validate({
      query: recSchema.supportedTracksQuerySchema,
      params: baseSchema.empty,
      body: baseSchema.empty,
    }),
    controller.listSupportedTracks,
  );

  router.get(
    '/recommendations/coverage',
    createLimiter(recommendationLimit),
    validate({
      query: baseSchema.empty,
      params: baseSchema.empty,
      body: baseSchema.empty,
    }),
    controller.getCoverage,
  );

  router.get(
    '/recommendations/audio/:recordingId',
    createLimiter(recommendationLimit * 4),
    validate({
      params: recSchema.audioRecordingParamsSchema,
      query: baseSchema.empty,
      body: baseSchema.empty,
    }),
    controller.streamAudio,
  );

  router.post(
    '/recommendations/preview',
    createLimiter(recommendationLimit),
    validate({
      body: recSchema.previewRecommendationsBodySchema,
      params: baseSchema.empty,
      query: baseSchema.empty,
    }),
    controller.preview,
  );

  router.post(
    '/recommendations/routed',
    createLimiter(recommendationLimit),
    validate({
      body: recSchema.routedRecommendationsBodySchema,
      params: baseSchema.empty,
      query: baseSchema.empty,
    }),
    controller.routedRecommendations,
  );

  router.get(
    '/music-intelligence/providers',
    createLimiter(recommendationLimit),
    validate({
      params: baseSchema.empty,
      query: baseSchema.empty,
      body: baseSchema.empty,
    }),
    controller.getProviders,
  );

  router.post(
    '/music-intelligence/resolve',
    createLimiter(recommendationLimit),
    validate({
      body: recSchema.resolveMusicIntelligenceBodySchema,
      params: baseSchema.empty,
      query: baseSchema.empty,
    }),
    controller.resolveIntelligence,
  );

  if (config?.JWT_ACCESS_SECRET) {
    const auth = requireAuth(authService(config));

    router.use('/vibe-sessions', (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    });

    router.post(
      '/vibe-sessions/start',
      createLimiter(recommendationLimit),
      auth,
      validate({
        body: recSchema.startVibeSessionBodySchema,
        params: baseSchema.empty,
        query: baseSchema.empty,
      }),
      controller.startSession,
    );

    router.get(
      '/vibe-sessions/:id',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: baseSchema.idParams,
        query: baseSchema.empty,
        body: baseSchema.empty,
      }),
      controller.getSession,
    );

    router.post(
      '/vibe-sessions/:id/recommendations',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: baseSchema.idParams,
        body: recSchema.querySessionRecommendationsBodySchema,
        query: baseSchema.empty,
      }),
      controller.queryRecommendations,
    );

    router.post(
      '/vibe-sessions/:id/mode',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: baseSchema.idParams,
        body: recSchema.changeSessionModeBodySchema,
        query: baseSchema.empty,
      }),
      controller.changeMode,
    );

    router.post(
      '/vibe-sessions/:id/reseed',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: baseSchema.idParams,
        body: recSchema.reseedSessionBodySchema,
        query: baseSchema.empty,
      }),
      controller.reseed,
    );

    router.post(
      '/vibe-sessions/:id/events',
      createLimiter(recommendationLimit * 2),
      auth,
      validate({
        params: baseSchema.idParams,
        body: recSchema.sessionPlaybackEventBodySchema,
        query: baseSchema.empty,
      }),
      controller.recordEvent,
    );

    router.post(
      '/music-intelligence/extraction-jobs',
      createLimiter(Math.max(10, Math.floor(recommendationLimit / 4))),
      auth,
      requireAdmin,
      validate({
        body: recSchema.createExtractionJobBodySchema,
        params: baseSchema.empty,
        query: baseSchema.empty,
      }),
      controller.createExtractionJob,
    );

    router.get(
      '/music-intelligence/extraction-jobs/:jobId',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: recSchema.extractionJobParamsSchema,
        query: baseSchema.empty,
        body: baseSchema.empty,
      }),
      controller.getExtractionJob,
    );

    router.post(
      '/music-intelligence/extraction-jobs/:jobId/cancel',
      createLimiter(recommendationLimit),
      auth,
      validate({
        params: recSchema.extractionJobParamsSchema,
        query: baseSchema.empty,
        body: baseSchema.empty,
      }),
      controller.cancelExtractionJob,
    );
  }

  return router;
}
