import { z } from 'zod';
import { id } from './schemas.js';

const shortText = (length) => z.string().trim().min(1).max(length);
const researchId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9:_-]+$/);

export const progressionDirectionSchema = z.enum([
  'acoustic_immersion',
  'calmer',
  'energetic',
  'uplifting',
  'reflective',
  'custom_target',
]);

export const progressionStrengthSchema = z.enum([
  'gentle',
  'moderate',
  'strong',
]);

export const supportedTracksQuerySchema = z.strictObject({
  q: z.string().trim().max(120).optional().default(''),
  dataset: z.enum(['deam', 'fma_small', '']).optional().default(''),
  playableOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});

export const audioRecordingParamsSchema = z.strictObject({
  recordingId: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-z0-9_]+:[A-Za-z0-9_-]+$/),
});

export const previewRecommendationsBodySchema = z.strictObject({
  seedRecordingId: researchId,
  currentRecordingId: researchId.optional(),
  mode: z.enum(['stay', 'deeper']).default('stay'),
  progressionDirection: progressionDirectionSchema.nullable().optional(),
  progressionStrength: progressionStrengthSchema.optional().default('moderate'),
  customTargetValence: z.number().min(-1).max(1).nullable().optional(),
  customTargetArousal: z.number().min(-1).max(1).nullable().optional(),
  requestedTopK: z.number().int().min(1).max(30).optional().default(10),
  planningHorizon: z.number().int().min(0).max(10).optional().default(3),
  planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
  excludeRecordingIds: z.array(researchId).max(200).optional().default([]),
  acceptedRecordingHistory: z.array(researchId).max(50).optional(),
  playableOnly: z.boolean().optional().default(true),
});

export const startVibeSessionBodySchema = z
  .strictObject({
    name: shortText(100).optional(),
    seedTrackId: id.optional(),
    seedRecordingId: z.string().trim().min(1).max(128).optional(),
    selectedMood: shortText(50).optional(),
    mode: z.enum(['stay', 'deeper']).default('stay'),
    progressionDirection: progressionDirectionSchema.nullable().optional(),
    progressionStrength: progressionStrengthSchema
      .optional()
      .default('moderate'),
    customTargetValence: z.number().min(-1).max(1).nullable().optional(),
    customTargetArousal: z.number().min(-1).max(1).nullable().optional(),
    requestedTopK: z.number().int().min(1).max(30).optional().default(10),
    planningHorizon: z.number().int().min(0).max(10).optional().default(3),
    planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
    playableOnly: z.boolean().optional().default(true),
  })
  .refine((d) => Boolean(d.seedTrackId || d.seedRecordingId), {
    message: 'Supply either seedTrackId or seedRecordingId',
  });

export const querySessionRecommendationsBodySchema = z.strictObject({
  mode: z.enum(['stay', 'deeper']).optional(),
  currentRecordingId: researchId.optional(),
  progressionDirection: progressionDirectionSchema.nullable().optional(),
  progressionStrength: progressionStrengthSchema.optional(),
  customTargetValence: z.number().min(-1).max(1).nullable().optional(),
  customTargetArousal: z.number().min(-1).max(1).nullable().optional(),
  requestedTopK: z.number().int().min(1).max(30).optional().default(10),
  planningHorizon: z.number().int().min(0).max(10).optional().default(3),
  planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
  excludeRecordingIds: z.array(researchId).max(200).optional().default([]),
  playableOnly: z.boolean().optional().default(true),
  includeSequence: z.boolean().optional().default(true),
});

export const changeSessionModeBodySchema = z.strictObject({
  eventId: shortText(100).optional(),
  expectedStateRevision: z.number().int().min(0).optional(),
  mode: z.enum(['stay', 'deeper']),
  anchorPolicy: z
    .enum(['keep_original', 'reanchor_current'])
    .optional()
    .default('keep_original'),
  progressionDirection: progressionDirectionSchema.nullable().optional(),
  progressionStrength: progressionStrengthSchema.optional(),
  customTargetValence: z.number().min(-1).max(1).nullable().optional(),
  customTargetArousal: z.number().min(-1).max(1).nullable().optional(),
  requestedTopK: z.number().int().min(1).max(30).optional().default(10),
  planningHorizon: z.number().int().min(0).max(10).optional().default(3),
  planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
  excludeRecordingIds: z.array(researchId).max(200).optional().default([]),
  playableOnly: z.boolean().optional().default(true),
});

export const reseedSessionBodySchema = z
  .strictObject({
    eventId: shortText(100).optional(),
    expectedStateRevision: z.number().int().min(0).optional(),
    seedTrackId: id.optional(),
    seedRecordingId: researchId.optional(),
    mode: z.enum(['stay', 'deeper']).optional(),
    progressionDirection: progressionDirectionSchema.nullable().optional(),
    progressionStrength: progressionStrengthSchema.optional(),
    customTargetValence: z.number().min(-1).max(1).nullable().optional(),
    customTargetArousal: z.number().min(-1).max(1).nullable().optional(),
    requestedTopK: z.number().int().min(1).max(30).optional().default(10),
    planningHorizon: z.number().int().min(0).max(10).optional().default(3),
    planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
    playableOnly: z.boolean().optional().default(true),
  })
  .refine((d) => Boolean(d.seedTrackId || d.seedRecordingId), {
    message: 'Supply either seedTrackId or seedRecordingId',
  });

export const sessionPlaybackEventBodySchema = z.strictObject({
  eventId: shortText(100),
  clientEventId: shortText(100).optional(),
  expectedStateRevision: z.number().int().min(0).optional(),
  eventType: z.enum([
    'play',
    'pause',
    'resume',
    'skip',
    'complete',
    'fail',
    'queue_recommendation',
    'accept_recommendation',
  ]),
  trackId: id.optional(),
  recordingId: researchId.optional(),
  playbackOccurrenceId: shortText(128).optional(),
  playbackInstanceId: shortText(100).optional(),
  recommendationRequestId: shortText(100).optional(),
  isExplicitReplay: z.boolean().optional().default(false),
  advanceProgression: z.boolean().optional(),
  playbackPositionSeconds: z.number().min(0).max(86400).optional().default(0),
  listenedDurationSeconds: z.number().min(0).max(86400).optional().default(0),
  durationSeconds: z.number().min(0).max(86400).optional(),
  completionRatio: z.number().min(0).max(2).optional(),
  occurredAt: z.coerce.date().max(new Date('2100-01-01')).optional(),
});

export const resolveMusicIntelligenceBodySchema = z
  .strictObject({
    provider: z
      .enum([
        'research-audio',
        'youtube',
        'jamendo',
        'musicbrainz',
        'acousticbrainz',
        'lastfm',
        'unknown',
      ])
      .optional()
      .default('youtube'),
    externalId: shortText(128).optional(),
    recordingId: researchId.optional(),
    title: z.string().trim().max(240).optional(),
    artists: z
      .union([
        z.array(z.string().trim().max(160)).max(12),
        z.string().trim().max(240),
      ])
      .optional(),
    channelTitle: z.string().trim().max(180).optional(),
    durationSeconds: z.number().min(0).max(86400).optional(),
    isrc: z
      .string()
      .trim()
      .max(24)
      .regex(/^[A-Za-z0-9-]{8,24}$/)
      .optional(),
    mbid: z
      .string()
      .trim()
      .regex(
        /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
      )
      .optional(),
    audiodownloadAllowed: z.boolean().optional(),
    licenseUrl: z.string().trim().max(300).optional(),
    allowExternalLookup: z.boolean().optional(),
  })
  .refine(
    (d) =>
      Boolean(d.externalId || d.recordingId || d.title || d.mbid || d.isrc),
    {
      message:
        'Supply at least one of externalId, recordingId, title, mbid, or isrc',
    },
  );

export const extractionJobParamsSchema = z.strictObject({
  jobId: z
    .string()
    .trim()
    .min(6)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
});

export const createExtractionJobBodySchema = z.strictObject({
  researchTrackId: researchId,
  canonicalRecordingId: shortText(128),
  recordingGroupId: shortText(128).optional(),
  datasetId: shortText(64).optional().default('fma_small'),
  sourceExternalId: shortText(128).optional(),
  title: shortText(240),
  artists: z.array(shortText(160)).max(12).optional().default([]),
  album: z.string().trim().max(240).optional(),
  genres: z.array(shortText(80)).max(12).optional().default([]),
  language: z.string().trim().max(64).optional(),
  audioPath: shortText(400),
  license: z.string().trim().max(240).optional().default(''),
  sourceUrl: z.string().trim().max(400).optional(),
  provider: shortText(64).optional().default('fma_small'),
  mbid: z
    .string()
    .trim()
    .regex(
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    )
    .optional(),
  isrc: z
    .string()
    .trim()
    .max(24)
    .regex(/^[A-Za-z0-9-]{8,24}$/)
    .optional(),
  isFullTrack: z.boolean().optional().default(false),
  audiodownloadAllowed: z.boolean().optional().default(true),
  retryFailed: z.boolean().optional().default(false),
  featureSchemaVersion: shortText(32).optional().default('1.0.0'),
});

export const routedRecommendationsBodySchema = z
  .strictObject({
    provider: z
      .enum([
        'research-audio',
        'youtube',
        'jamendo',
        'musicbrainz',
        'acousticbrainz',
        'lastfm',
        'unknown',
      ])
      .optional()
      .default('youtube'),
    externalId: shortText(128).optional(),
    recordingId: researchId.optional(),
    title: z.string().trim().max(240).optional(),
    artists: z
      .union([
        z.array(z.string().trim().max(160)).max(12),
        z.string().trim().max(240),
      ])
      .optional(),
    channelTitle: z.string().trim().max(180).optional(),
    durationSeconds: z.number().min(0).max(86400).optional(),
    isrc: z
      .string()
      .trim()
      .max(24)
      .regex(/^[A-Za-z0-9-]{8,24}$/)
      .optional(),
    mbid: z
      .string()
      .trim()
      .regex(
        /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
      )
      .optional(),
    mode: z.enum(['stay', 'deeper']).optional().default('stay'),
    progressionDirection: progressionDirectionSchema.optional(),
    progressionStrength: progressionStrengthSchema
      .optional()
      .default('moderate'),
    requestedTopK: z.number().int().min(1).max(30).optional().default(10),
    planningHorizon: z.number().int().min(0).max(10).optional().default(3),
    planner: z.enum(['greedy', 'beam']).optional().default('greedy'),
    playableOnly: z.boolean().optional().default(true),
    includeSequence: z.boolean().optional().default(false),
    excludedRecordingIds: z
      .array(shortText(128))
      .max(100)
      .optional()
      .default([]),
    acceptedRecordingHistory: z
      .array(shortText(128))
      .max(100)
      .optional()
      .default([]),
    recentArtists: z.array(shortText(160)).max(50).optional().default([]),
    lockedIntelligenceLevel: z
      .enum([
        'LEVEL_1_FULL_ACOUSTIC',
        'LEVEL_2_PARTIAL_FEATURES',
        'LEVEL_3_METADATA',
        'LEVEL_4_UNSUPPORTED',
      ])
      .optional(),
    allowMethodSwitch: z.boolean().optional().default(false),
    sessionRevision: z.number().int().min(0).optional(),
    allowExternalLookup: z.boolean().optional(),
  })
  .refine(
    (d) =>
      Boolean(d.externalId || d.recordingId || d.title || d.mbid || d.isrc),
    {
      message:
        'Supply at least one of externalId, recordingId, title, mbid, or isrc',
    },
  );
