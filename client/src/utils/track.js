/**
 * Normalizes either a Phase 1/2 fixture track, a MongoDB Track document,
 * or a YouTube provider search item into one consistent frontend track shape.
 */
export function normalizeClientTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;

  // Handle wrapper items like SavedTrack / PlaylistItem if passed directly.
  const source =
    raw.trackId && typeof raw.trackId === 'object' ? raw.trackId : raw;

  const isYouTube = source.sourceProvider === 'youtube';
  const externalId =
    source.externalId || (isYouTube ? source.id : null) || source.id || null;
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

  return {
    id,
    dbId,
    sourceProvider:
      source.sourceProvider || (isYouTube ? 'youtube' : 'fixture'),
    externalId,
    title: source.title || 'Track unavailable',
    artists,
    artist: artists.length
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
      source.availabilityStatus || (isYouTube ? 'available' : 'unknown'),
    metadataSource:
      source.metadataSource ||
      (isYouTube ? 'official-provider' : 'development-fixture'),
    reason: source.reason || null,
  };
}

export function isYouTubeTrack(track) {
  return track?.sourceProvider === 'youtube' && Boolean(track?.externalId);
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
  if (!isYouTubeTrack(track)) return true;
  return (
    track.embeddable !== false && track.availabilityStatus !== 'unavailable'
  );
}
