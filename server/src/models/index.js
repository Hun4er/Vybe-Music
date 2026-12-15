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
    role: { type: String, enum: ['user'], default: 'user' },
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
      enum: ['local-audio', 'jamendo', 'audius', null],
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

const track = new Schema(
  {
    sourceProvider: {
      type: String,
      enum: ['fixture', 'youtube', 'local-audio'],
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
    metadataSource: {
      type: String,
      enum: [
        'development-fixture',
        'official-provider',
        'authorized-local-audio',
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
    publishedAt: Date,
    embeddable: Boolean,
    categoryId: text(20),
    regionRestricted: Boolean,
    lastVerifiedAt: Date,
  },
  options,
);
track.index({ sourceProvider: 1, externalId: 1 }, { unique: true });

const vibe = new Schema(
  {
    userId: ref('User'),
    name: { ...text(100, true), default: 'Evening Drift' },
    seedTrackId: ref('Track', false),
    selectedMood: text(50),
    recommendationMode: {
      type: String,
      enum: ['stay', 'deeper'],
      default: 'stay',
    },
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
      enum: ['play', 'pause', 'resume', 'skip', 'complete'],
      required: true,
    },
    playbackPositionSeconds: { type: Number, min: 0, max: 86400, default: 0 },
    listenedDurationSeconds: { type: Number, min: 0, max: 86400, default: 0 },
    source: {
      type: String,
      enum: [
        'development-fixture',
        'youtube-iframe-player',
        'html5-audio-player',
      ],
      default: 'development-fixture',
    },
    playbackInstanceId: text(100),
    clientEventId: text(100, true),
    occurredAt: { type: Date, required: true },
  },
  options,
);
event.index({ userId: 1, clientEventId: 1 }, { unique: true });
event.index({ userId: 1, occurredAt: -1, _id: -1 });
event.index({ userId: 1, sessionId: 1 });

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
export const models = [
  User,
  RefreshSession,
  Track,
  VibeSession,
  ListeningEvent,
  Playlist,
  PlaylistItem,
  SavedTrack,
];
