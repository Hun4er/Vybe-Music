import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { accountRoutes } from './routes/account.js';
import { musicRoutes } from './routes/music.routes.js';
import { recommendationRoutes } from './routes/recommendation.routes.js';
import { createMusicService } from './services/music.service.js';
import { createYouTubeProvider } from './providers/youtube/youtube.provider.js';
import { createYouTubeAdapter } from './providers/youtube/youtube.adapter.js';
import { createResearchCatalogAdapter } from './providers/research/researchCatalog.adapter.js';
import { createMusicBrainzAdapter } from './providers/musicbrainz/musicbrainz.adapter.js';
import { createAcousticBrainzAdapter } from './providers/acousticbrainz/acousticbrainz.adapter.js';
import { createLastFmAdapter } from './providers/lastfm/lastfm.adapter.js';
import { createJamendoAdapter } from './providers/jamendo/jamendo.adapter.js';
import { createProviderRegistryService } from './services/providerRegistry.service.js';
import { createCanonicalIdentityService } from './services/canonicalIdentity.service.js';
import { createMusicIntelligenceService } from './services/musicIntelligence.service.js';
import { createFeatureExtractionJobService } from './services/featureExtractionJob.service.js';
import { createPlaybackMapperService } from './services/playbackMapper.service.js';
import { createRecommendationRouterService } from './services/recommendationRouter.service.js';
import { createRecommendationEngineClient } from './services/recommendationEngine.client.js';
import { createPlaybackEligibilityService } from './services/playbackEligibility.service.js';
import { createRecordingIdentityService } from './services/recordingIdentity.service.js';
import { createSessionOrchestrator } from './services/sessionOrchestrator.service.js';
import { rateLimit } from 'express-rate-limit';
import { healthRoutes } from './routes/health.js';
import { requestLogger } from './middleware/requestLogger.js';
import { notFound, errorHandler } from './middleware/errors.js';
export function createApp({
  config,
  database,
  logger = console,
  registerRoutes,
  apiLimit = 120,
  searchLimit = 20,
  trackLimit = 60,
  recommendationLimit = 120,
  musicService,
  recommendationClient,
  providerRegistry: injectedProviderRegistry,
  canonicalIdentityService: injectedCanonicalIdentityService,
  musicIntelligenceService: injectedMusicIntelligenceService,
  featureExtractionJobService: injectedFeatureExtractionJobService,
  playbackMapper: injectedPlaybackMapper,
  recommendationRouter: injectedRecommendationRouter,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.locals.logger = logger;
  app.use(requestLogger(logger));
  app.use(
    helmet({
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        if (!origin || origin === config.CLIENT_URL) callback(null, true);
        else
          callback(
            Object.assign(new Error('Origin not allowed'), { status: 403 }),
          );
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      limit: apiLimit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests; try again shortly',
        },
      },
    }),
  );
  app.use(express.json({ limit: '16kb' }));
  app.use(cookieParser());
  const music = musicService ?? createMusicService({ config });
  const engineClient =
    recommendationClient ?? createRecommendationEngineClient(config);
  const eligibilityService = createPlaybackEligibilityService({
    config,
    engineClient,
  });
  const youtubeAdapter = createYouTubeAdapter({
    youtubeProvider: createYouTubeProvider({ config }),
  });
  const researchAdapter = createResearchCatalogAdapter({
    eligibilityService,
  });
  const musicbrainzAdapter = createMusicBrainzAdapter({ config });
  const acousticBrainzAdapter = createAcousticBrainzAdapter({ config });
  const lastFmAdapter = createLastFmAdapter({ config });
  const jamendoAdapter = createJamendoAdapter({ config });
  const providerRegistry =
    injectedProviderRegistry ??
    createProviderRegistryService([
      researchAdapter,
      youtubeAdapter,
      musicbrainzAdapter,
      acousticBrainzAdapter,
      lastFmAdapter,
      jamendoAdapter,
    ]);
  const canonicalIdentity =
    injectedCanonicalIdentityService ??
    createCanonicalIdentityService({
      eligibilityService,
      musicbrainzAdapter,
    });
  const intelligenceService =
    injectedMusicIntelligenceService ??
    createMusicIntelligenceService({
      canonicalIdentityService: canonicalIdentity,
      eligibilityService,
      acousticBrainzAdapter,
      lastFmAdapter,
      jamendoAdapter,
    });
  const extractionJobService =
    injectedFeatureExtractionJobService ??
    createFeatureExtractionJobService({
      engineClient,
      eligibilityService,
    });
  const playbackMapper =
    injectedPlaybackMapper ??
    createPlaybackMapperService({
      eligibilityService,
      youtubeAdapter,
    });
  const recommendationRouter =
    injectedRecommendationRouter ??
    createRecommendationRouterService({
      engineClient,
      musicIntelligenceService: intelligenceService,
      musicbrainzAdapter,
      acousticBrainzAdapter,
      lastFmAdapter,
      playbackMapper,
    });
  const identityService = createRecordingIdentityService({
    eligibilityService,
  });
  const orchestrator = createSessionOrchestrator({
    config,
    engineClient,
    identityService,
    eligibilityService,
  });
  app.use('/api/v1', healthRoutes(database));
  app.use(
    '/api/v1',
    musicRoutes({
      config,
      musicService: music,
      eligibilityService,
      searchLimit,
      trackLimit,
    }),
  );
  app.use(
    '/api/v1',
    recommendationRoutes({
      config,
      engineClient,
      eligibilityService,
      orchestrator,
      providerRegistry,
      musicIntelligenceService: intelligenceService,
      featureExtractionJobService: extractionJobService,
      recommendationRouter,
      recommendationLimit,
    }),
  );
  if (config.JWT_ACCESS_SECRET) app.use('/api/v1', accountRoutes(config));
  registerRoutes?.(app);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
