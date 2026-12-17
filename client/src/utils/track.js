import { resolveRecommendationAudioUrl } from '../services/recommendationApi.js';

/**
 * Normalizes a Phase 1/2 fixture track, a MongoDB Track document,
 * an authorized local-audio track, a verified research-audio track,
 * or a YouTube provider search item into one provider-independent frontend track shape.
 */
export function normalizeClientTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const source =
    raw.trackId && typeof raw.trackId === 'object' ? raw.trackId : raw;

  const sourceProvider =
    source.sourceProvider ||
    (source.audioSource?.provider === 'research-audio'
      ? 'research-audio'
      : source.audioSource?.provider === 'local-audio'
        ? 'local-audio'
        : 'fixture');
  const isYouTube = sourceProvider === 'youtube';
  const isLocalAudio = sourceProvider === 'local-audio';
  const isResearchAudio = sourceProvider === 'research-audio';

  const externalId =
    source.externalId ||
    source.researchRecordingId ||
    (isYouTube || isLocalAudio || isResearchAudio ? source.id : null) ||
    source.id ||
    null;
  const dbId = source._id ? String(source._id) : source.dbId || null;
  const id = externalId || dbId || String(source.title || 'unknown');

  const artists = Array.isArray(source.artists)
    ? source.artists.filter(Boolean)
    : source.artist
      ? [source.artist]
      : [];

  const channelTitle = source.channelTitle || null;
  const durationSeconds =
    typeof source.durationSeconds === 'number'
      ? source.durationSeconds
      : typeof source.duration === 'number'
        ? source.duration
        : 0;

  const artworkUrl =
    source.artworkUrl || source.artwork || '/artwork/home-6.jpg';

  const rawStreamUrl = source.audioSource?.streamUrl ?? null;
  const resolvedStreamUrl = isResearchAudio
    ? resolveRecommendationAudioUrl(rawStreamUrl)
    : rawStreamUrl;

  const audioSource = source.audioSource
    ? {
        provider: source.audioSource.provider ?? null,
        externalId: source.audioSource.externalId ?? null,
        streamUrl: resolvedStreamUrl,
        availabilityStatus:
          source.audioSource.availabilityStatus ||
          (resolvedStreamUrl ? 'available' : 'unavailable'),
        license: source.audioSource.license ?? source.licenseName ?? null,
      }
    : {
        provider: null,
        externalId: null,
        streamUrl: null,
        availabilityStatus: 'unavailable',
        license: null,
      };

  const videoSource = source.videoSource
    ? {
        provider: source.videoSource.provider ?? null,
        externalId: source.videoSource.externalId ?? null,
        availabilityStatus:
          source.videoSource.availabilityStatus ||
          (source.videoSource.externalId ? 'available' : 'unavailable'),
        embeddable: source.videoSource.embeddable !== false,
      }
    : isYouTube && externalId
      ? {
          provider: 'youtube',
          externalId,
          availabilityStatus: source.availabilityStatus || 'available',
          embeddable: source.embeddable !== false,
        }
      : {
          provider: null,
          externalId: null,
          availabilityStatus: 'unavailable',
          embeddable: false,
        };

  return {
    id,
    dbId,
    sourceProvider,
    externalId,
    researchRecordingId:
      source.researchRecordingId || (isResearchAudio ? externalId : null),
    canonicalRecordingId:
      source.canonicalRecordingId || (isResearchAudio ? externalId : null),
    recordingGroupId: source.recordingGroupId ?? null,
    researchDatasetId: source.researchDatasetId ?? null,
    licenseName: source.licenseName || audioSource.license || null,
    licenseInfo: source.licenseInfo || null,
    genres: Array.isArray(source.genres) ? source.genres : [],
    predictedValence: source.predictedValence ?? null,
    predictedArousal: source.predictedArousal ?? null,
    reliabilityTier: source.reliabilityTier ?? null,
    boundaryStatus: source.boundaryStatus ?? null,
    recommendationMeta:
      source.recommendationMeta || raw.recommendationMeta || null,
    queueOrigin: source.queueOrigin || raw.queueOrigin || null,
    title: source.title || 'Track unavailable',
    artists,
    artist:
      artists.length > 0
        ? artists.join(', ')
        : channelTitle || source.artist || 'Unknown creator',
    channelTitle,
    album: source.album ?? null,
    artwork: artworkUrl,
    artworkUrl,
    scene: source.scene || artworkUrl,
    duration: durationSeconds,
    durationSeconds,
    language: source.language ?? null,
    publishedAt: source.publishedAt ?? null,
    embeddable: source.embeddable !== false,
    regionRestricted: Boolean(source.regionRestricted),
    availabilityStatus:
      source.availabilityStatus ||
      (isYouTube || isLocalAudio || isResearchAudio ? 'available' : 'unknown'),
    metadataSource:
      source.metadataSource ||
      (isYouTube
        ? 'official-provider'
        : isResearchAudio
          ? 'verified-research-audio'
          : isLocalAudio
            ? 'authorized-local-audio'
            : 'development-fixture'),
    audioSource,
    videoSource,
    verifiedRecordingMatch: Boolean(source.verifiedRecordingMatch),
    reason: source.reason || raw.recommendationMeta?.explanation || null,
  };
}

export function isSupportedRecommendationSeed(track) {
  return Boolean(
    track?.sourceProvider === 'research-audio' &&
    (track?.researchRecordingId || track?.externalId || track?.id),
  );
}

export function hasAuthorizedAudio(track) {
  return Boolean(
    track?.audioSource?.streamUrl &&
    track?.audioSource?.availabilityStatus === 'available',
  );
}

export function getTrackAudioUrl(track) {
  return hasAuthorizedAudio(track) ? track.audioSource.streamUrl : null;
}

export function hasVerifiedVideo(track) {
  return Boolean(
    track?.videoSource?.provider === 'youtube' &&
    track?.videoSource?.externalId &&
    track?.videoSource?.embeddable !== false &&
    track?.videoSource?.availabilityStatus !== 'unavailable',
  );
}

export function getTrackVideoId(track) {
  return hasVerifiedVideo(track) ? track.videoSource.externalId : null;
}

export function canSwitchToVideo(track) {
  return (
    hasAuthorizedAudio(track) &&
    hasVerifiedVideo(track) &&
    Boolean(track?.verifiedRecordingMatch)
  );
}

export function canSwitchToAudio(track) {
  return hasAuthorizedAudio(track);
}

export function isYouTubeTrack(track) {
  return Boolean(
    track?.sourceProvider === 'youtube' ||
    (track?.videoSource?.provider === 'youtube' &&
      track?.videoSource?.externalId),
  );
}

export function isRealPlayableTrack(track) {
  return hasAuthorizedAudio(track) || hasVerifiedVideo(track);
}

export function getTrackCreator(track) {
  if (!track) return '';
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    return track.artists.join(', ');
  }
  return track.channelTitle || track.artist || 'Unknown creator';
}

export function isTrackPlayable(track) {
  if (!track) return false;
  if (track.sourceProvider === 'fixture') return true;
  return hasAuthorizedAudio(track) || hasVerifiedVideo(track);
}
