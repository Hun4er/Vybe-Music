import { User, Track, VibeSession, ListeningEvent } from '../models/index.js';
import { ApiError, missing } from '../utils/ApiError.js';

/**
 * Persists an observed playback lifecycle event from the official YouTube IFrame player.
 * Uses (userId, clientEventId) uniqueness for idempotency and bounds listened duration.
 */
export async function recordPlayerEvent(userId, body) {
  if (!(await User.exists({ _id: userId }))) throw missing();

  const track = await Track.findById(body.trackId);
  if (!track) throw missing();
  if (track.sourceProvider !== 'youtube') {
    throw new ApiError(
      400,
      'PROVIDER_TRACK_REQUIRED',
      'Only official provider playback events are recorded here',
    );
  }

  if (body.sessionId) {
    const owned = await VibeSession.exists({ _id: body.sessionId, userId });
    if (!owned) throw missing();
  }

  const maxReasonableDuration = track.durationSeconds
    ? Math.min(86400, track.durationSeconds * 3 + 60)
    : 86400;
  if (body.listenedDurationSeconds > maxReasonableDuration) {
    throw new ApiError(
      400,
      'INVALID_LISTENING_DURATION',
      'Observed listening duration exceeds supported bounds',
    );
  }

  try {
    return await ListeningEvent.findOneAndUpdate(
      { userId, clientEventId: body.clientEventId },
      {
        $setOnInsert: {
          userId,
          trackId: track._id,
          sessionId: body.sessionId,
          playbackInstanceId: body.playbackInstanceId,
          eventType: body.eventType,
          playbackPositionSeconds: body.playbackPositionSeconds,
          listenedDurationSeconds: body.listenedDurationSeconds,
          clientEventId: body.clientEventId,
          occurredAt: body.occurredAt,
          source: 'youtube-iframe-player',
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
  } catch (error) {
    if (error.code === 11000) {
      return ListeningEvent.findOne({
        userId,
        clientEventId: body.clientEventId,
      });
    }
    throw error;
  }
}
