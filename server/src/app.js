import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { accountRoutes } from './routes/account.js';
import { musicRoutes } from './routes/music.routes.js';
import { createMusicService } from './services/music.service.js';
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
  musicService,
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
  app.use('/api/v1', healthRoutes(database));
  app.use(
    '/api/v1',
    musicRoutes({ config, musicService: music, searchLimit, trackLimit }),
  );
  if (config.JWT_ACCESS_SECRET) app.use('/api/v1', accountRoutes(config));
  registerRoutes?.(app);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
