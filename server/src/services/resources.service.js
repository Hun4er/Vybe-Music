import mongoose from 'mongoose';
import {
  User,
  Track,
  VibeSession,
  ListeningEvent,
  Playlist,
  PlaylistItem,
  SavedTrack,
} from '../models/index.js';
import { ApiError, missing } from '../utils/ApiError.js';
import { publicUser } from './auth.service.js';
import { eventBody } from '../validation/schemas.js';
import { fixtures } from '../data/fixtures.js';

async function requireTrack(trackId) {
  const track = await Track.findById(trackId);
  if (!track) throw missing();
  return track;
}
async function pageOf(
  model,
  filter,
  query,
  populate,
  sort = { createdAt: -1, _id: -1 },
) {
  const { page, limit } = query;
  let cursor = model
    .find(filter)
    .sort(sort)
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();
  if (populate) cursor = cursor.populate(populate);
  const [items, total] = await Promise.all([
    cursor,
    model.countDocuments(filter),
  ]);
  return { items, page, limit, total, hasMore: page * limit < total };
}
const owner = (userId, id) => ({ _id: id, userId });
async function ownedSession(userId, id) {
  const session = await VibeSession.findOne(owner(userId, id));
  if (!session) throw missing();
  return session;
}

// All playlist writes touch the parent in a MongoDB transaction, serializing
// conflicting mutations and making deletion/reordering atomic across records.
async function mutatePlaylist(userId, id, callback) {
  return mongoose.connection.transaction(async (transaction) => {
    const playlist = await Playlist.findOneAndUpdate(
      { ...owner(userId, id), deletedAt: null },
      { $inc: { revision: 1 } },
      { returnDocument: 'after', session: transaction },
    );
    if (!playlist) throw missing();
    return callback(playlist, transaction);
  });
}
export const resources = {
  async fixtureTrack(_userId, body) {
    const fixture = fixtures.find(
      (item) => item.externalId === body.externalId,
    );
    if (!fixture) throw missing();
    const filter = {
      sourceProvider: 'fixture',
      externalId: fixture.externalId,
    };
    try {
      return await Track.findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            ...fixture,
            ...filter,
            metadataSource: 'development-fixture',
          },
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      );
    } catch (error) {
      if (error.code === 11000) return Track.findOne(filter);
      throw error;
    }
  },
  async profile(userId, body) {
    return publicUser(
      await User.findOneAndUpdate(
        { _id: userId },
        { $set: body },
        { returnDocument: 'after', runValidators: true },
      ),
    );
  },
  async preferences(userId, body) {
    const fields = Object.fromEntries(
      Object.entries(body).map(([key, value]) => ['preferences.' + key, value]),
    );
    return (
      await User.findOneAndUpdate(
        { _id: userId },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
    ).preferences;
  },
  async createSession(userId, body) {
    if (body.seedTrackId) await requireTrack(body.seedTrackId);
    return VibeSession.create({ ...body, userId });
  },
  listSessions(userId, query) {
    return pageOf(
      VibeSession,
      { userId, ...(query.saved === 'true' ? { savedAt: { $ne: null } } : {}) },
      query,
    );
  },
  async getSession(userId, id) {
    return (await ownedSession(userId, id)).populate('seedTrackId');
  },
  async updateSession(userId, id, body) {
    const session = await ownedSession(userId, id);
    if (body.status && session.status !== 'active')
      throw new ApiError(
        409,
        'INVALID_TRANSITION',
        'Only an active session can be paused',
      );
    if (
      session.status === 'completed' &&
      (body.recommendationMode || body.selectedMood)
    )
      throw new ApiError(
        409,
        'INVALID_TRANSITION',
        'Resume the session before changing its mood or mode',
      );
    const updated = await VibeSession.findOneAndUpdate(
      { ...owner(userId, id), __v: session.__v },
      { $set: body, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated)
      throw new ApiError(
        409,
        'CONFLICT',
        'Session changed; reload and try again',
      );
    return updated;
  },
  async sessionAction(userId, id, action) {
    const session = await ownedSession(userId, id);
    const fields = {};
    if (action === 'save') fields.savedAt = session.savedAt ?? new Date();
    if (action === 'resume') {
      if (session.status === 'active')
        throw new ApiError(
          409,
          'INVALID_TRANSITION',
          'Session is already active',
        );
      fields.status = 'active';
      fields.endedAt = null;
    }
    if (action === 'end') {
      if (session.status === 'completed')
        throw new ApiError(
          409,
          'INVALID_TRANSITION',
          'Session has already ended',
        );
      fields.status = 'completed';
      fields.endedAt = new Date();
    }
    const updated = await VibeSession.findOneAndUpdate(
      { ...owner(userId, id), __v: session.__v },
      { $set: fields, $inc: { __v: 1 } },
      { returnDocument: 'after' },
    );
    if (!updated)
      throw new ApiError(
        409,
        'CONFLICT',
        'Session changed; reload and try again',
      );
    return updated;
  },
  async deleteSession(userId, id) {
    return mongoose.connection.transaction(async (transaction) => {
      const deleted = await VibeSession.findOneAndDelete(owner(userId, id), {
        session: transaction,
      });
      if (!deleted) throw missing();
      await ListeningEvent.updateMany(
        { userId, sessionId: id },
        { $unset: { sessionId: 1 } },
        { session: transaction },
      );
    });
  },
  listSaved(userId, query) {
    return pageOf(SavedTrack, { userId }, query, {
      path: 'trackId',
      transform: (document, id) =>
        document || {
          _id: id,
          title: 'Track unavailable',
          artists: [],
          availabilityStatus: 'unavailable',
        },
    });
  },
  async saveTrack(userId, trackId) {
    await requireTrack(trackId);
    try {
      return await SavedTrack.findOneAndUpdate(
        { userId, trackId },
        { $setOnInsert: { userId, trackId } },
        { upsert: true, returnDocument: 'after', runValidators: true },
      );
    } catch (error) {
      if (error.code === 11000) return SavedTrack.findOne({ userId, trackId });
      throw error;
    }
  },
  async removeSaved(userId, trackId) {
    await SavedTrack.deleteOne({ userId, trackId });
  },
  createPlaylist(userId, body) {
    return Playlist.create({ ...body, userId });
  },
  listPlaylists(userId, query) {
    return pageOf(Playlist, { userId, deletedAt: null }, query);
  },
  async getPlaylist(userId, id, query) {
    const playlist = await Playlist.findOne({
      ...owner(userId, id),
      deletedAt: null,
    }).lean();
    if (!playlist) throw missing();
    return {
      ...playlist,
      tracks: await pageOf(PlaylistItem, { playlistId: id }, query, 'trackId', {
        position: 1,
        _id: 1,
      }),
    };
  },
  updatePlaylist(userId, id, body) {
    return mutatePlaylist(userId, id, async (playlist, transaction) => {
      Object.assign(playlist, body);
      await playlist.save({ session: transaction });
      return playlist;
    });
  },
  deletePlaylist(userId, id) {
    return mutatePlaylist(userId, id, async (playlist, transaction) => {
      await PlaylistItem.deleteMany(
        { playlistId: id },
        { session: transaction },
      );
      await Playlist.deleteOne({ _id: playlist._id }, { session: transaction });
    });
  },
  async addItem(userId, id, trackId) {
    await requireTrack(trackId);
    return mutatePlaylist(userId, id, async (_playlist, transaction) => {
      const exists = await PlaylistItem.findOne({
        playlistId: id,
        trackId,
      }).session(transaction);
      if (exists) return exists;
      const last = await PlaylistItem.findOne({ playlistId: id })
        .sort({ position: -1 })
        .session(transaction);
      return (
        await PlaylistItem.create(
          [{ playlistId: id, trackId, position: last ? last.position + 1 : 0 }],
          { session: transaction },
        )
      )[0];
    });
  },
  removeItem(userId, id, itemId) {
    return mutatePlaylist(userId, id, async (_playlist, transaction) => {
      const item = await PlaylistItem.findOneAndDelete(
        { playlistId: id, _id: itemId },
        { session: transaction },
      );
      if (!item) throw missing();
      await PlaylistItem.updateMany(
        { playlistId: id, position: { $gt: item.position } },
        { $inc: { position: -1 } },
        { session: transaction },
      );
    });
  },
  orderItem(userId, id, itemId, body) {
    return mutatePlaylist(userId, id, async (playlist, transaction) => {
      if (playlist.revision !== body.revision + 1)
        throw new ApiError(
          409,
          'STALE_PLAYLIST',
          'Playlist changed; reload before reordering',
        );
      const item = await PlaylistItem.findOne({
        playlistId: id,
        _id: itemId,
      }).session(transaction);
      if (!item) throw missing();
      const count = await PlaylistItem.countDocuments({
        playlistId: id,
      }).session(transaction);
      if (body.position >= count)
        throw new ApiError(
          400,
          'INVALID_POSITION',
          'Position is outside the playlist',
        );
      const from = item.position,
        to = body.position;
      if (to < from)
        await PlaylistItem.updateMany(
          { playlistId: id, position: { $gte: to, $lt: from } },
          { $inc: { position: 1 } },
          { session: transaction },
        );
      if (to > from)
        await PlaylistItem.updateMany(
          { playlistId: id, position: { $gt: from, $lte: to } },
          { $inc: { position: -1 } },
          { session: transaction },
        );
      item.position = to;
      await item.save({ session: transaction });
      return { revision: playlist.revision };
    });
  },
  history(userId, query) {
    return pageOf(ListeningEvent, { userId }, query, ['trackId', 'sessionId'], {
      occurredAt: -1,
      _id: -1,
    });
  },
  async clearHistory(userId) {
    await ListeningEvent.deleteMany({ userId });
  },
};

// Internal fixtures only. There is deliberately no public event ingestion route.
export async function recordFixtureEvent(userId, input) {
  const parsed = eventBody.safeParse(input);
  if (!parsed.success)
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid fixture event');
  const body = parsed.data;
  if (!(await User.exists({ _id: userId }))) throw missing();
  const track = await requireTrack(body.trackId);
  if (track.sourceProvider !== 'fixture')
    throw new ApiError(
      400,
      'FIXTURE_ONLY',
      'Only development fixtures are supported',
    );
  if (body.sessionId) await ownedSession(userId, body.sessionId);
  try {
    return await ListeningEvent.findOneAndUpdate(
      { userId, clientEventId: body.clientEventId },
      { $setOnInsert: { ...body, userId, source: 'development-fixture' } },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
  } catch (error) {
    if (error.code === 11000)
      return ListeningEvent.findOne({
        userId,
        clientEventId: body.clientEventId,
      });
    throw error;
  }
}
