import { User, Track, VibeSession, ListeningEvent } from '../models/index.js';
import { ApiError, missing } from '../utils/ApiError.js';

/**
 * Persists an observed playback lifecycle event from either the HTML5 audio
 * engine or the official YouTube IFrame player.
 * Uses (userId, clientEventId) uniqueness for idempotency and bounds listened duration.
 */
export async function recordPlayerEvent(userId, body) {
  if (!(await User.exists({ _id: userId }))) throw missing();

  const track = await Track.findById(body.trackId);
  if (!track) throw missing();
  if (
    !['youtube', 'local-audio', 'research-audio'].includes(track.sourceProvider)
  ) {
    throw new ApiError(
      400,
      'PROVIDER_TRACK_REQUIRED',
      'Only authorized audio or official provider playback events are recorded here',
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

  const eventSource =
    track.sourceProvider === 'research-audio'
      ? 'research-audio-player'
      : body.playbackEngine === 'audio' &&
          track.sourceProvider === 'local-audio'
        ? 'html5-audio-player'
        : track.sourceProvider === 'local-audio' &&
            body.playbackEngine !== 'video'
          ? 'html5-audio-player'
          : 'youtube-iframe-player';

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
          source: eventSource,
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
