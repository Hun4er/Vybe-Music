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
  YOUTUBE_API_KEY: z.string().default(''),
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
  return { ...config, CLIENT_URL: new URL(config.CLIENT_URL).origin };
}
