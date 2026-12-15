/**
 * Parses an ISO-8601 duration string (e.g. "PT3M58S") into integer seconds.
 * Returns null if the duration string is absent or malformed.
 */
export function parseIsoDuration(iso) {
  if (typeof iso !== 'string' || !iso) return null;
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(iso.trim());
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  if (hours === undefined && minutes === undefined && seconds === undefined) {
    return null;
  }
  return (
    Number(hours || 0) * 3600 + Number(minutes || 0) * 60 + Number(seconds || 0)
  );
}

/**
 * Selects the best HTTPS artwork URL from YouTube snippet thumbnails.
 */
export function pickThumbnail(thumbnails) {
  if (!thumbnails || typeof thumbnails !== 'object') return null;
  for (const size of ['high', 'medium', 'standard', 'default']) {
    const url = thumbnails[size]?.url;
    if (typeof url === 'string' && /^https:\/\//i.test(url)) {
      return url;
    }
  }
  return null;
}

/**
 * Normalizes a YouTube `videos.list` item into VYBE's provider-independent Track shape.
 * Never fabricates artist identity, album, mood, genre, BPM, or scores.
 */
export function normalizeVideoItem(item, verifiedAt = new Date()) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
    return null;
  }
  const snippet = item.snippet ?? {};
  const contentDetails = item.contentDetails ?? {};
  const status = item.status ?? {};

  const title =
    typeof snippet.title === 'string' && snippet.title.trim()
      ? snippet.title.trim().slice(0, 300)
      : 'Untitled YouTube video';

  const channelTitle =
    typeof snippet.channelTitle === 'string' && snippet.channelTitle.trim()
      ? snippet.channelTitle.trim().slice(0, 200)
      : null;

  const publishedAt =
    snippet.publishedAt && !Number.isNaN(Date.parse(snippet.publishedAt))
      ? new Date(snippet.publishedAt)
      : null;

  const embeddable = status.embeddable !== false;
  const isPublic = !status.privacyStatus || status.privacyStatus === 'public';
  const regionRestriction = contentDetails.regionRestriction ?? null;
  const regionRestricted = Boolean(
    regionRestriction?.blocked?.length || regionRestriction?.allowed?.length,
  );

  const availabilityStatus =
    isPublic && embeddable ? 'available' : 'unavailable';

  return {
    sourceProvider: 'youtube',
    externalId: item.id,
    title,
    // YouTube channel names are not guaranteed verified recording artists.
    artists: [],
    channelTitle,
    album: null,
    artworkUrl: pickThumbnail(snippet.thumbnails),
    durationSeconds: parseIsoDuration(contentDetails.duration),
    language:
      typeof snippet.defaultAudioLanguage === 'string' &&
      snippet.defaultAudioLanguage.trim()
        ? snippet.defaultAudioLanguage.trim().slice(0, 50)
        : typeof snippet.defaultLanguage === 'string' &&
            snippet.defaultLanguage.trim()
          ? snippet.defaultLanguage.trim().slice(0, 50)
          : null,
    publishedAt,
    categoryId:
      typeof snippet.categoryId === 'string' && snippet.categoryId.trim()
        ? snippet.categoryId.trim().slice(0, 20)
        : null,
    embeddable,
    regionRestricted,
    availabilityStatus,
    audioSource: {
      provider: null,
      externalId: null,
      streamUrl: null,
      availabilityStatus: 'unavailable',
      license: null,
    },
    videoSource: {
      provider: 'youtube',
      externalId: item.id,
      availabilityStatus,
      embeddable,
    },
    verifiedRecordingMatch: false,
    metadataSource: 'official-provider',
    lastVerifiedAt: verifiedAt,
  };
}
