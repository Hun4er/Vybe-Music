import { Track } from '../models/index.js';
import { ApiError, missing } from '../utils/ApiError.js';
import { authorizedAudioTracks } from '../data/authorizedAudio.js';

export const METADATA_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function isTrackMetadataStale(track, now = Date.now()) {
  if (!track || track.sourceProvider !== 'youtube') return false;
  if (!track.lastVerifiedAt) return true;
  return now - new Date(track.lastVerifiedAt).getTime() > METADATA_RETENTION_MS;
}

/**
 * Materializes or refreshes an official provider or authorized local-audio track in MongoDB.
 * Uses compound unique index (sourceProvider, externalId) to avoid duplicates.
 */
export async function resolveProviderTrack(
  musicService,
  { sourceProvider = 'youtube', externalId },
  { eligibilityService } = {},
) {
  if (sourceProvider === 'research-audio') {
    if (!eligibilityService) {
      throw new ApiError(
        503,
        'RECOMMENDATION_ENGINE_UNAVAILABLE',
        'Research track resolution unavailable',
      );
    }
    const entry = await eligibilityService.getEntryById(externalId);
    if (!entry) throw missing();
    return eligibilityService.materializeResearchTrack(entry);
  }

  if (sourceProvider === 'local-audio') {
    const local = authorizedAudioTracks.find(
      (item) => item.externalId === externalId,
    );
    if (!local) throw missing();
    try {
      return await Track.findOneAndUpdate(
        { sourceProvider: 'local-audio', externalId },
        {
          $set: {
            title: local.title,
            artists: local.artists,
            channelTitle: local.channelTitle,
            album: local.album,
            durationSeconds: local.durationSeconds,
            artworkUrl: local.artworkUrl,
            language: local.language,
            metadataSource: 'authorized-local-audio',
            availabilityStatus: local.availabilityStatus,
            audioSource: local.audioSource,
            videoSource: local.videoSource,
            verifiedRecordingMatch: Boolean(local.verifiedRecordingMatch),
            embeddable: Boolean(local.videoSource?.embeddable),
            lastVerifiedAt: new Date(),
          },
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      );
    } catch (error) {
      if (error.code === 11000) {
        return Track.findOne({ sourceProvider: 'local-audio', externalId });
      }
      throw error;
    }
  }

  if (sourceProvider !== 'youtube') {
    throw new ApiError(
      400,
      'UNSUPPORTED_PROVIDER',
      'Unsupported music provider',
    );
  }

  const existing = await Track.findOne({ sourceProvider, externalId });
  if (existing && !isTrackMetadataStale(existing)) {
    return existing;
  }

  const metadata = await musicService.getTrack(sourceProvider, externalId);
  try {
    return await Track.findOneAndUpdate(
      { sourceProvider, externalId },
      {
        $set: {
          title: metadata.title,
          artists: metadata.artists ?? [],
          channelTitle: metadata.channelTitle ?? null,
          album: metadata.album ?? null,
          durationSeconds: metadata.durationSeconds ?? undefined,
          artworkUrl: metadata.artworkUrl ?? undefined,
          language: metadata.language ?? undefined,
          publishedAt: metadata.publishedAt ?? undefined,
          embeddable: metadata.embeddable,
          categoryId: metadata.categoryId ?? undefined,
          regionRestricted: metadata.regionRestricted,
          availabilityStatus: metadata.availabilityStatus ?? 'available',
          audioSource: metadata.audioSource,
          videoSource: metadata.videoSource,
          verifiedRecordingMatch: Boolean(metadata.verifiedRecordingMatch),
          metadataSource: 'official-provider',
          lastVerifiedAt: metadata.lastVerifiedAt ?? new Date(),
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
  } catch (error) {
    if (error.code === 11000) {
      return Track.findOne({ sourceProvider, externalId });
    }
    throw error;
  }
}

/**
 * Refreshes stale YouTube tracks referenced by user libraries/playlists.
 * Never deletes user references if a video becomes unavailable; marks status instead.
 */
export async function refreshStaleTracks(musicService, tracks = []) {
  if (!musicService?.isConfigured?.('youtube')) return new Map();
  const staleIds = [
    ...new Set(
      tracks
        .filter((track) => track && isTrackMetadataStale(track))
        .map((track) => track.externalId)
        .filter(Boolean),
    ),
  ];
  if (!staleIds.length) return new Map();

  let fetched;
  try {
    fetched = await musicService.getTracksBatch('youtube', staleIds);
  } catch {
    return new Map();
  }

  const now = new Date();
  const updates = new Map();
  await Promise.all(
    staleIds.map(async (externalId) => {
      const metadata = fetched.get(externalId);
      const patch = metadata
        ? {
            title: metadata.title,
            channelTitle: metadata.channelTitle ?? null,
            durationSeconds: metadata.durationSeconds ?? undefined,
            artworkUrl: metadata.artworkUrl ?? undefined,
            embeddable: metadata.embeddable,
            regionRestricted: metadata.regionRestricted,
            availabilityStatus: metadata.availabilityStatus ?? 'available',
            videoSource: metadata.videoSource,
            lastVerifiedAt: now,
          }
        : {
            availabilityStatus: 'unavailable',
            embeddable: false,
            videoSource: {
              provider: 'youtube',
              externalId,
              availabilityStatus: 'unavailable',
              embeddable: false,
            },
            lastVerifiedAt: now,
          };
      const updated = await Track.findOneAndUpdate(
        { sourceProvider: 'youtube', externalId },
        { $set: patch },
        { returnDocument: 'after' },
      ).lean();
      if (updated) updates.set(externalId, updated);
    }),
  );

  return updates;
}
