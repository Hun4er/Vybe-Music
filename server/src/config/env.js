import { z } from 'zod';
const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z
    .string()
    .default('')
    .refine(
      (value) => !value || /^mongodb(?:\+srv)?:\/\//.test(value),
      'Use a MongoDB URI',
    ),
  CLIENT_URL: z
    .url()
    .default('http://localhost:5173')
    .refine((value) => /^https?:\/\//.test(value), 'Use an HTTP origin'),
  YOUTUBE_API_KEY: z.string().trim().default(''),
  YOUTUBE_API_BASE_URL: z
    .url()
    .default('https://www.googleapis.com/youtube/v3')
    .refine((value) => {
      try {
        const parsed = new URL(value);
        return (
          parsed.protocol === 'https:' &&
          parsed.hostname === 'www.googleapis.com'
        );
      } catch {
        return false;
      }
    }, 'Use the official YouTube Data API v3 HTTPS URL'),
  YOUTUBE_SEARCH_CACHE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(3600)
    .default(600),
  YOUTUBE_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30000)
    .default(10000),
  YOUTUBE_SEARCH_MAX_RESULTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .default(20),
  JWT_ACCESS_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .min(64)
      .regex(/^[a-fA-F0-9]+$/)
      .optional(),
  ),
  JWT_ISSUER: z.string().min(1).default('vybe-api'),
  JWT_AUDIENCE: z.string().min(1).default('vybe-client'),
  ACCESS_TOKEN_TTL: z.enum(['5m', '10m', '15m']).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(7).default(7),
  RECOMMENDATION_SERVICE_URL: z
    .url()
    .default('http://127.0.0.1:8001')
    .refine(
      (value) => /^https?:\/\//.test(value),
      'Use an HTTP recommendation service URL',
    ),
  RECOMMENDATION_INTERNAL_TOKEN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(16).optional(),
  ),
  RECOMMENDATION_CONNECT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(200)
    .max(10000)
    .default(1000),
  RECOMMENDATION_QUERY_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(30000)
    .default(3000),
  RECOMMENDATION_SEQUENCE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(30000)
    .default(5000),
  RECOMMENDATION_RESEARCH_ROOT: z.string().trim().default(''),
  ALLOW_LOCAL_RESEARCH_AUDIO_STREAMING: z.preprocess(
    (value) => (typeof value === 'boolean' ? String(value) : value),
    z
      .enum(['true', 'false'])
      .optional()
      .default('false')
      .transform((value) => value === 'true'),
  ),
  QUALIFYING_COMPLETION_MIN_SECONDS: z.coerce
    .number()
    .min(1)
    .max(300)
    .default(20),
  QUALIFYING_COMPLETION_SHORT_TRACK_RATIO: z.coerce
    .number()
    .min(0.1)
    .max(1)
    .default(0.5),
  QUALIFYING_COMPLETION_RATIO_THRESHOLD: z.coerce
    .number()
    .min(0.1)
    .max(1)
    .default(0.7),
  LASTFM_API_KEY: z.string().trim().default(''),
  JAMENDO_CLIENT_ID: z.string().trim().default(''),
  ACOUSTID_API_KEY: z.string().trim().default(''),
  MUSICBRAINZ_USER_AGENT: z
    .string()
    .trim()
    .min(5)
    .default('VYBE-Music-Research/0.8.5 (non-commercial research)'),
  EXTERNAL_PROVIDER_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30000)
    .default(8000),
  LASTFM_CACHE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .max(86400)
    .default(86400),
  LASTFM_CACHE_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1048576)
    .max(45000000)
    .default(20971520),
  ENABLE_ACOUSTICBRAINZ: z.preprocess(
    (value) => (typeof value === 'boolean' ? String(value) : value),
    z
      .enum(['true', 'false'])
      .optional()
      .default('true')
      .transform((value) => value === 'true'),
  ),
  ENABLE_LIVE_EXTERNAL_PROVIDERS: z.preprocess(
    (value) => (typeof value === 'boolean' ? String(value) : value),
    z
      .enum(['true', 'false'])
      .optional()
      .default('true')
      .transform((value) => value === 'true'),
  ),
});
export function parseEnv(source) {
  const result = schema.safeParse(source);
  if (!result.success)
    throw new Error(
      'Invalid environment fields: ' +
        [
          ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
        ].join(', '),
    );
  const config = result.data;
  if (config.NODE_ENV === 'production' && !config.MONGODB_URI)
    throw new Error('MONGODB_URI is required in production');
  if (config.NODE_ENV === 'production' && !config.JWT_ACCESS_SECRET)
    throw new Error('JWT_ACCESS_SECRET is required in production');
  if (
    config.NODE_ENV === 'production' &&
    (!config.RECOMMENDATION_INTERNAL_TOKEN ||
      config.RECOMMENDATION_INTERNAL_TOKEN.length < 32)
  )
    throw new Error(
      'RECOMMENDATION_INTERNAL_TOKEN (32+ chars) is required in production',
    );
  return {
    ...config,
    CLIENT_URL: new URL(config.CLIENT_URL).origin,
    RECOMMENDATION_SERVICE_URL: new URL(config.RECOMMENDATION_SERVICE_URL)
      .origin,
    RECOMMENDATION_INTERNAL_TOKEN:
      config.RECOMMENDATION_INTERNAL_TOKEN ||
      'vybe-dev-internal-token-change-in-production',
  };
}
