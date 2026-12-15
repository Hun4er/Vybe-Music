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
  return { ...config, CLIENT_URL: new URL(config.CLIENT_URL).origin };
}
