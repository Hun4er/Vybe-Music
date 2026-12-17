import { z } from 'zod';
import { fixtures } from '../data/fixtures.js';
import { authorizedAudioTracks } from '../data/authorizedAudio.js';
export const id = z.string().regex(/^[a-fA-F0-9]{24}$/);
const shortText = (length) => z.string().trim().min(1).max(length);
export const password = z.string().min(12).max(128);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const confirmation = (v) => v.password === v.confirmPassword;
export const registerBody = z
  .strictObject({
    displayName: shortText(80),
    email,
    password,
    confirmPassword: password,
  })
  .refine(confirmation, {
    message: 'Passwords must match',
    path: ['confirmPassword'],
  });
export const loginBody = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export const passwordBody = z
  .strictObject({
    currentPassword: z.string().min(1).max(128),
    password,
    confirmPassword: password,
  })
  .refine(confirmation, {
    message: 'Passwords must match',
    path: ['confirmPassword'],
  });
export const empty = z.strictObject({});
export const idParams = z.strictObject({ id });
export const trackParams = z.strictObject({ trackId: id });
export const itemParams = z.strictObject({ id, itemId: id });
export const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const sessionQuery = pagination.extend({
  saved: z.enum(['true', 'false']).optional(),
});
export const profileBody = z.strictObject({ displayName: shortText(80) });
const list = z
  .array(shortText(50))
  .max(20)
  .transform((v) => [...new Set(v)]);
export const preferenceBody = z.strictObject({
  languages: list.optional(),
  moods: list.optional(),
  genres: list.optional(),
  defaultMode: z.enum(['stay', 'deeper']).optional(),
  allowExplicit: z.boolean().optional(),
});
export const sessionBody = z.strictObject({
  name: shortText(100).optional(),
  seedTrackId: id.optional(),
  selectedMood: shortText(50).optional(),
  recommendationMode: z.enum(['stay', 'deeper']).optional(),
});
export const sessionPatch = sessionBody
  .omit({ seedTrackId: true })
  .extend({ status: z.literal('paused').optional() });
export const playlistBody = z.strictObject({
  name: shortText(100),
  description: z.string().trim().max(1000).optional(),
});
export const playlistPatch = playlistBody.partial();
export const trackBody = z.strictObject({ trackId: id });
export const fixtureBody = z.strictObject({
  externalId: z.enum(fixtures.map((track) => track.externalId)),
});
export const orderBody = z.strictObject({
  itemId: id,
  position: z.number().int().min(0).max(100000),
  revision: z.number().int().min(0),
});
export const eventBody = z.strictObject({
  trackId: id,
  sessionId: id.optional(),
  eventType: z.enum(['play', 'pause', 'resume', 'skip', 'complete']),
  playbackPositionSeconds: z.number().min(0).max(86400).default(0),
  listenedDurationSeconds: z.number().min(0).max(86400).default(0),
  clientEventId: shortText(100),
  occurredAt: z.coerce.date().max(new Date('2100-01-01')),
});
export const youtubeVideoId = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{11}$/);
export const musicSearchQuery = z.strictObject({
  q: z.string().trim().min(1).max(120),
  pageToken: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  maxResults: z.coerce.number().int().min(1).max(20).optional(),
});
export const musicTrackParams = z.strictObject({
  provider: z.enum(['youtube']),
  externalId: youtubeVideoId,
});
export const resolveTrackBody = z.discriminatedUnion('sourceProvider', [
  z.strictObject({
    sourceProvider: z.literal('youtube'),
    externalId: youtubeVideoId,
  }),
  z.strictObject({
    sourceProvider: z.literal('local-audio'),
    externalId: z.enum(authorizedAudioTracks.map((track) => track.externalId)),
  }),
  z.strictObject({
    sourceProvider: z.literal('research-audio'),
    externalId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9:_-]+$/),
  }),
]);
export const listeningEventBody = z.strictObject({
  trackId: id,
  sessionId: id.optional(),
  playbackInstanceId: shortText(100),
  playbackEngine: z.enum(['audio', 'video']).optional(),
  eventType: z.enum(['play', 'pause', 'resume', 'skip', 'complete']),
  playbackPositionSeconds: z.number().min(0).max(86400).default(0),
  listenedDurationSeconds: z.number().min(0).max(86400).default(0),
  clientEventId: shortText(100),
  occurredAt: z.coerce.date().max(new Date('2100-01-01')),
});
