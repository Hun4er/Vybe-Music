import mongoose from 'mongoose';

const { Schema } = mongoose;
const ref = (model, required = true) => ({
  type: Schema.Types.ObjectId,
  ref: model,
  required,
});
const text = (maxlength, required = false) => ({
  type: String,
  trim: true,
  maxlength,
  required,
});
const options = { timestamps: true, strict: 'throw' };
const boundedList = {
  type: [String],
  default: [],
  validate: (values) =>
    values.length <= 20 && values.every((v) => v.length > 0 && v.length <= 50),
};
const preferences = new Schema(
  {
    languages: boundedList,
    moods: boundedList,
    genres: boundedList,
    defaultMode: { type: String, enum: ['stay', 'deeper'], default: 'stay' },
    allowExplicit: { type: Boolean, default: false },
  },
  { _id: false, strict: 'throw' },
);
const user = new Schema(
  {
    displayName: text(80, true),
    email: { ...text(254, true), lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    accountStatus: {
      type: String,
      enum: ['active', 'disabled'],
      default: 'active',
    },
    preferences: { type: preferences, default: () => ({}) },
    lastLoginAt: Date,
  },
  options,
);
user.index({ email: 1 }, { unique: true });

// One bounded document per family: atomic token replacement and revocation.
// Old token hashes are not accumulated. Signed opaque tokens retain family identity.
const refresh = new Schema(
  {
    userId: ref('User'),
    tokenHash: { type: String, required: true, select: false },
    tokenFamilyId: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    lastUsedAt: Date,
    rotation: { type: Number, default: 0 },
  },
  options,
);
refresh.index({ tokenFamilyId: 1 }, { unique: true });
refresh.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
refresh.index({ userId: 1, revokedAt: 1 });

const audioSourceSchema = new Schema(
  {
    provider: {
      type: String,
      enum: ['local-audio', 'research-audio', 'jamendo', 'audius', null],
      default: null,
    },
    externalId: text(128),
    streamUrl: text(2048),
    availabilityStatus: {
      type: String,
      enum: ['unknown', 'available', 'unavailable'],
      default: 'unavailable',
    },
    license: text(200),
  },
  { _id: false, strict: 'throw' },
);
const videoSourceSchema = new Schema(
  {
    provider: { type: String, enum: ['youtube', null], default: null },
    externalId: text(128),
    availabilityStatus: {
      type: String,
      enum: ['unknown', 'available', 'unavailable'],
      default: 'unavailable',
    },
    embeddable: { type: Boolean, default: false },
  },
  { _id: false, strict: 'throw' },
);

const licenseInfoSchema = new Schema(
  {
    localResearchPlayable: { type: Boolean, default: false },
    publicStreamingPolicy: {
      type: String,
      enum: [
        'public_commercial_open',
        'public_commercial_with_attribution',
        'public_noncommercial_with_attribution',
        'local_research_only',
        'restricted',
        'unknown',
      ],
      default: 'unknown',
    },
    requiresAttribution: { type: Boolean, default: true },
    noncommercialOnly: { type: Boolean, default: true },
    noDerivatives: { type: Boolean, default: false },
    shareAlike: { type: Boolean, default: false },
    attributionText: text(500),
    licenseNotes: text(400),
    sourceUrl: text(1024),
  },
  { _id: false, strict: 'throw' },
);
const track = new Schema(
  {
    sourceProvider: {
      type: String,
      enum: ['fixture', 'youtube', 'local-audio', 'research-audio', 'jamendo'],
      required: true,
    },
    externalId: text(128, true),
    title: text(300, true),
    artists: { type: [String], default: [], validate: (v) => v.length <= 20 },
    channelTitle: text(200),
    album: text(200),
    durationSeconds: { type: Number, min: 0 },
    artworkUrl: text(2048),
    language: text(50),
    genres: { type: [String], default: [], validate: (v) => v.length <= 20 },
    metadataSource: {
      type: String,
      enum: [
        'development-fixture',
        'official-provider',
        'authorized-local-audio',
        'verified-research-audio',
        'jamendo-cc',
        'musicbrainz-enriched',
      ],
      required: true,
    },
    availabilityStatus: {
      type: String,
      enum: ['unknown', 'available', 'unavailable'],
      default: 'unknown',
    },
    audioSource: { type: audioSourceSchema, default: undefined },
    videoSource: { type: videoSourceSchema, default: undefined },
    verifiedRecordingMatch: { type: Boolean, default: false },
    researchRecordingId: text(128),
    canonicalRecordingId: text(128),
    recordingGroupId: text(128),
    researchDatasetId: text(64),
    mbid: text(64),
    isrc: text(32),
    licenseName: text(200),
    licenseInfo: { type: licenseInfoSchema, default: undefined },
    predictedValence: { type: Number, min: -1.5, max: 1.5 },
    predictedArousal: { type: Number, min: -1.5, max: 1.5 },
    reliabilityTier: text(32),
    publishedAt: Date,
    embeddable: Boolean,
    categoryId: text(20),
    regionRestricted: Boolean,
    lastVerifiedAt: Date,
  },
  options,
);
track.index({ sourceProvider: 1, externalId: 1 }, { unique: true });
track.index({ researchRecordingId: 1 }, { sparse: true });

const recordingMapping = new Schema(
  {
    provider: {
      type: String,
      enum: [
        'fixture',
        'youtube',
        'local-audio',
        'research-audio',
        'musicbrainz',
        'jamendo',
        'lastfm',
        'acousticbrainz',
      ],
      required: true,
    },
    externalId: text(128, true),
    trackId: ref('Track', false),
    canonicalRecordingId: text(128),
    researchRecordingId: text(128),
    recordingGroupId: text(128),
    mbid: text(64),
    isrc: text(32),
    versionType: text(32),
    mappingStatus: {
      type: String,
      enum: [
        'verified',
        'probable',
        'ambiguous',
        'unverified',
        'unsupported',
        'rejected',
        'pending_review',
      ],
      default: 'unsupported',
      required: true,
    },
    mappingMethod: text(80),
    mappingSource: text(80),
    confidence: { type: Number, min: 0, max: 1 },
    evidence: { type: Schema.Types.Mixed, default: undefined },
    verifiedBy: text(80),
    verifiedAt: Date,
    notes: text(500),
  },
  options,
);
recordingMapping.index({ provider: 1, externalId: 1 }, { unique: true });

const canonicalIdentifiersSchema = new Schema(
  {
    mbid: text(64),
    isrc: text(32),
    researchRecordingId: text(128),
    acoustId: text(64),
    jamendoTrackId: text(64),
    youtubeVideoIds: {
      type: [String],
      default: [],
      validate: (v) => v.length <= 20,
    },
  },
  { _id: false, strict: 'throw' },
);

const canonicalRecording = new Schema(
  {
    canonicalId: text(128, true),
    title: text(300, true),
    normalizedTitle: text(300, true),
    artists: { type: [String], default: [], validate: (v) => v.length <= 20 },
    durationSeconds: { type: Number, min: 0 },
    releaseTitle: text(300),
    releaseYear: { type: Number, min: 1900, max: 2100 },
    recordingType: {
      type: String,
      enum: [
        'studio',
        'live',
        'remastered',
        'cover',
        'remix',
        'instrumental',
        'excerpt',
        'full_length',
        'unknown',
      ],
      default: 'unknown',
    },
    isExcerpt: { type: Boolean, default: false },
    versionTokens: {
      type: [String],
      default: [],
      validate: (v) => v.length <= 20,
    },
    identifiers: { type: canonicalIdentifiersSchema, default: () => ({}) },
    verificationStatus: {
      type: String,
      enum: ['VERIFIED', 'PROBABLE', 'AMBIGUOUS', 'UNVERIFIED', 'REJECTED'],
      default: 'UNVERIFIED',
      required: true,
    },
    mappingMethod: text(80),
    confidence: { type: Number, min: 0, max: 1 },
    evidenceSummary: text(500),
    verifiedAt: Date,
  },
  options,
);
canonicalRecording.index({ canonicalId: 1 }, { unique: true });
canonicalRecording.index({ 'identifiers.mbid': 1 }, { sparse: true });
canonicalRecording.index({ 'identifiers.isrc': 1 }, { sparse: true });
canonicalRecording.index(
  { 'identifiers.researchRecordingId': 1 },
  { sparse: true },
);

const authorizationPermissionsSchema = new Schema(
  {
    discoveryAllowed: { type: Boolean, default: false },
    metadataStorageAllowed: { type: Boolean, default: false },
    audioAcquisitionAllowed: { type: Boolean, default: false },
    audioAnalysisAllowed: { type: Boolean, default: false },
    featureStorageAllowed: { type: Boolean, default: false },
    modelTrainingAllowed: { type: Boolean, default: false },
    localPlaybackAllowed: { type: Boolean, default: false },
    publicPlaybackAllowed: { type: Boolean, default: false },
    redistributionAllowed: { type: Boolean, default: false },
    commercialUseAllowed: { type: Boolean, default: false },
  },
  { _id: false, strict: 'throw' },
);

const audioAuthorizationRecord = new Schema(
  {
    canonicalRecordingId: text(128, true),
    provider: text(64, true),
    externalId: text(128, true),
    licenseName: text(200),
    licenseUrl: text(1024),
    attributionText: text(500),
    permissions: {
      type: authorizationPermissionsSchema,
      default: () => ({}),
    },
    permissionBasis: text(500, true),
    failClosedReason: text(300),
    revokedAt: Date,
    lastVerifiedAt: { type: Date, default: Date.now },
  },
  options,
);
audioAuthorizationRecord.index(
  { provider: 1, externalId: 1 },
  { unique: true },
);
audioAuthorizationRecord.index({ canonicalRecordingId: 1 });

const musicIntelligenceRecord = new Schema(
  {
    canonicalRecordingId: text(128, true),
    intelligenceLevel: {
      type: String,
      enum: [
        'LEVEL_1_FULL_ACOUSTIC',
        'LEVEL_2_PARTIAL_FEATURES',
        'LEVEL_3_METADATA',
        'LEVEL_4_UNSUPPORTED',
      ],
      default: 'LEVEL_4_UNSUPPORTED',
      required: true,
    },
    resolutionStatus: text(80, true),
    availableFeatureGroups: {
      type: [String],
      default: [],
      validate: (v) => v.length <= 20,
    },
    missingFeatureGroups: {
      type: [String],
      default: [],
      validate: (v) => v.length <= 20,
    },
    featureSchemaVersion: text(32),
    modelVersion: text(64),
    evidenceProvenance: { type: Schema.Types.Mixed, default: undefined },
    confidenceInformation: { type: Schema.Types.Mixed, default: undefined },
    partialFeatures: { type: Schema.Types.Mixed, default: undefined },
    metadataEvidence: { type: Schema.Types.Mixed, default: undefined },
    metadataExpiresAt: Date,
    lastVerifiedAt: { type: Date, default: Date.now },
  },
  options,
);
musicIntelligenceRecord.index({ canonicalRecordingId: 1 }, { unique: true });
musicIntelligenceRecord.index({ intelligenceLevel: 1 });

const featureExtractionJob = new Schema(
  {
    jobId: text(128, true),
    canonicalRecordingId: text(128, true),
    featureSchemaVersion: { ...text(32, true), default: '1.0.0' },
    status: {
      type: String,
      enum: [
        'PENDING',
        'VALIDATING',
        'AWAITING_AUTHORIZATION',
        'ACQUIRING_AUDIO',
        'EXTRACTING_FEATURES',
        'VALIDATING_FEATURES',
        'PREDICTING_EMOTION',
        'INDEXING',
        'READY',
        'FAILED',
        'RESTRICTED',
        'CANCELLED',
      ],
      default: 'PENDING',
      required: true,
    },
    provider: text(64, true),
    sourceExternalId: text(128, true),
    retryCount: { type: Number, min: 0, max: 10, default: 0 },
    maxRetries: { type: Number, min: 0, max: 10, default: 2 },
    failureReason: text(500),
    checkpoint: { type: Schema.Types.Mixed, default: undefined },
    requestedBy: ref('User', false),
    startedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
  },
  options,
);
featureExtractionJob.index({ jobId: 1 }, { unique: true });
featureExtractionJob.index(
  { canonicalRecordingId: 1, featureSchemaVersion: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: {
        $in: [
          'PENDING',
          'VALIDATING',
          'AWAITING_AUTHORIZATION',
          'ACQUIRING_AUDIO',
          'EXTRACTING_FEATURES',
          'VALIDATING_FEATURES',
          'PREDICTING_EMOTION',
          'INDEXING',
          'READY',
        ],
      },
    },
  },
);

const catalogVersion = new Schema(
  {
    versionId: text(64, true),
    partition: {
      type: String,
      enum: ['research_baseline', 'dynamic_expansion'],
      required: true,
    },
    recordingCount: { type: Number, min: 0, required: true },
    featureSchemaVersion: text(32, true),
    checksum: text(128),
    publishedAt: { type: Date, default: Date.now },
    notes: text(500),
  },
  options,
);
catalogVersion.index({ versionId: 1 }, { unique: true });

const vibe = new Schema(
  {
    userId: ref('User'),
    name: { ...text(100, true), default: 'Evening Drift' },
    seedTrackId: ref('Track', false),
    currentTrackId: ref('Track', false),
    seedRecordingId: text(128),
    currentRecordingId: text(128),
    selectedMood: text(50),
    recommendationMode: {
      type: String,
      enum: ['stay', 'deeper'],
      default: 'stay',
    },
    progressionDirection: {
      type: String,
      enum: [
        'acoustic_immersion',
        'calmer',
        'energetic',
        'uplifting',
        'reflective',
        'custom_target',
        null,
      ],
      default: null,
    },
    progressionStrength: {
      type: String,
      enum: ['gentle', 'moderate', 'strong'],
      default: 'moderate',
    },
    customTargetValence: { type: Number, min: -1, max: 1 },
    customTargetArousal: { type: Number, min: -1, max: 1 },
    stateRevision: { type: Number, min: 0, default: 0 },
    isSupportedSeed: { type: Boolean, default: false },
    unsupportedReason: text(300),
    anchorState: { type: Schema.Types.Mixed, default: null },
    currentProgressionTarget: { type: Schema.Types.Mixed, default: null },
    progressionStepCount: { type: Number, min: 0, default: 0 },
    activePlaybackOccurrenceId: text(128),
    activeOccurrenceRecordingId: text(128),
    advancedOccurrenceIds: { type: [String], default: [] },
    progressionAdvancementPolicy: {
      type: String,
      default: 'once_per_playback_occurrence',
    },
    acceptedRecordingHistory: { type: [String], default: [] },
    recommendedRecordingIds: { type: [String], default: [] },
    queuedRecordingIds: { type: [String], default: [] },
    playedRecordingIds: { type: [String], default: [] },
    skippedRecordingIds: { type: [String], default: [] },
    recentArtists: { type: [String], default: [] },
    recentAcousticPcaCentroid: { type: [Number], default: undefined },
    recentEmotionalCentroid: { type: Schema.Types.Mixed, default: null },
    excludedRecordingIds: { type: [String], default: [] },
    processedEventIds: { type: [String], default: [] },
    fallbackStatus: { type: String, default: 'none' },
    engineStateSnapshot: { type: Schema.Types.Mixed, default: null },
    engineVersions: { type: Schema.Types.Mixed, default: null },
    lastRecommendationRequestId: text(100),
    status: {
      type: String,
      enum: ['active', 'paused', 'completed'],
      default: 'active',
    },
    startedAt: { type: Date, default: Date.now },
    endedAt: Date,
    savedAt: Date,
  },
  options,
);
vibe.index({ userId: 1, createdAt: -1, _id: -1 });
vibe.index({ userId: 1, savedAt: -1, _id: -1 });

const event = new Schema(
  {
    userId: ref('User'),
    trackId: ref('Track'),
    sessionId: ref('VibeSession', false),
    eventType: {
      type: String,
      enum: ['play', 'pause', 'resume', 'skip', 'complete', 'fail'],
      required: true,
    },
    playbackPositionSeconds: { type: Number, min: 0, max: 86400, default: 0 },
    listenedDurationSeconds: { type: Number, min: 0, max: 86400, default: 0 },
    durationSeconds: { type: Number, min: 0, max: 86400 },
    completionRatio: { type: Number, min: 0, max: 2 },
    source: {
      type: String,
      enum: [
        'development-fixture',
        'youtube-iframe-player',
        'html5-audio-player',
        'research-audio-player',
      ],
      default: 'development-fixture',
    },
    playbackInstanceId: text(100),
    playbackOccurrenceId: text(128),
    recommendationRequestId: text(100),
    sessionStateRevision: { type: Number, min: 0 },
    progressionAdvanced: { type: Boolean, default: false },
    eventOutcome: text(120),
    clientEventId: text(100, true),
    occurredAt: { type: Date, required: true },
  },
  options,
);
event.index({ userId: 1, clientEventId: 1 }, { unique: true });
event.index({ userId: 1, occurredAt: -1, _id: -1 });
event.index({ userId: 1, sessionId: 1 });

const sessionEventReceipt = new Schema(
  {
    sessionId: ref('VibeSession'),
    userId: ref('User'),
    eventId: text(100, true),
    eventType: text(64, true),
    playbackOccurrenceId: text(128),
    recordingId: text(128),
    progressionAdvanced: { type: Boolean, default: false },
    resultingStateRevision: { type: Number, min: 0, required: true },
    eventOutcome: text(120),
  },
  options,
);
sessionEventReceipt.index({ sessionId: 1, eventId: 1 }, { unique: true });
sessionEventReceipt.index(
  { sessionId: 1, playbackOccurrenceId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      progressionAdvanced: true,
      playbackOccurrenceId: { $type: 'string' },
    },
  },
);

const playlist = new Schema(
  {
    userId: ref('User'),
    name: text(100, true),
    description: text(1000),
    artworkUrl: text(2048),
    visibility: { type: String, enum: ['private'], default: 'private' },
    revision: { type: Number, default: 0 },
    deletedAt: Date,
  },
  options,
);
playlist.index({ userId: 1, createdAt: -1, _id: -1 });
const item = new Schema(
  {
    playlistId: ref('Playlist'),
    trackId: ref('Track'),
    position: { type: Number, required: true, min: 0 },
  },
  options,
);
item.index({ playlistId: 1, trackId: 1 }, { unique: true });
item.index({ playlistId: 1, position: 1, _id: 1 });
const saved = new Schema(
  { userId: ref('User'), trackId: ref('Track') },
  options,
);
saved.index({ userId: 1, trackId: 1 }, { unique: true });
saved.index({ userId: 1, createdAt: -1, _id: -1 });

export const User = mongoose.model('User', user);
export const RefreshSession = mongoose.model('RefreshSession', refresh);
export const Track = mongoose.model('Track', track);
export const VibeSession = mongoose.model('VibeSession', vibe);
export const ListeningEvent = mongoose.model('ListeningEvent', event);
export const Playlist = mongoose.model('Playlist', playlist);
export const PlaylistItem = mongoose.model('PlaylistItem', item);
export const SavedTrack = mongoose.model('SavedTrack', saved);
export const RecordingMapping = mongoose.model(
  'RecordingMapping',
  recordingMapping,
);
export const SessionEventReceipt = mongoose.model(
  'SessionEventReceipt',
  sessionEventReceipt,
);
export const CanonicalRecording = mongoose.model(
  'CanonicalRecording',
  canonicalRecording,
);
export const AudioAuthorizationRecord = mongoose.model(
  'AudioAuthorizationRecord',
  audioAuthorizationRecord,
);
export const MusicIntelligenceRecord = mongoose.model(
  'MusicIntelligenceRecord',
  musicIntelligenceRecord,
);
export const FeatureExtractionJob = mongoose.model(
  'FeatureExtractionJob',
  featureExtractionJob,
);
export const CatalogVersion = mongoose.model('CatalogVersion', catalogVersion);
export const models = [
  User,
  RefreshSession,
  Track,
  RecordingMapping,
  CanonicalRecording,
  AudioAuthorizationRecord,
  MusicIntelligenceRecord,
  FeatureExtractionJob,
  CatalogVersion,
  VibeSession,
  ListeningEvent,
  SessionEventReceipt,
  Playlist,
  PlaylistItem,
  SavedTrack,
];
