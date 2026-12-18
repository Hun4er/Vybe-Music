import {
  cleanProviderTitle,
  extractVersionProfile,
} from './canonicalIdentity.service.js';

function tokenize(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function tokenOverlap(a = '', b = '') {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (!setA.size || !setB.size) return 0;
  let shared = 0;
  for (const tok of setA) {
    if (setB.has(tok)) shared += 1;
  }
  return (2 * shared) / (setA.size + setB.size);
}

function titleMatchesCandidate(candidateTitle = '', ytRawTitle = '') {
  const cleanCand = cleanProviderTitle(candidateTitle);
  const cleanYt = cleanProviderTitle(ytRawTitle) || ytRawTitle;
  const sim = tokenOverlap(cleanCand, cleanYt);
  if (sim >= 0.65) return { ok: true, score: sim };

  const candTokens = [...new Set(tokenize(cleanCand))];
  const ytTokenSet = new Set(tokenize(cleanYt));
  if (candTokens.length >= 2 && ytTokenSet.size >= candTokens.length) {
    let hits = 0;
    for (const t of candTokens) {
      if (ytTokenSet.has(t)) hits += 1;
    }
    if (hits / candTokens.length >= 0.85) {
      return { ok: true, score: Number((hits / candTokens.length).toFixed(3)) };
    }
  }
  return { ok: false, score: sim };
}

function isArtistMatched(candidateArtists = [], ytTrack = {}) {
  const artistStr = candidateArtists.join(' ').trim();
  if (!artistStr) return true;
  const hay = `${ytTrack.channelTitle || ''} ${ytTrack.title || ''} ${
    Array.isArray(ytTrack.artists) ? ytTrack.artists.join(' ') : ''
  }`;
  const artistTokens = tokenize(artistStr);
  const hayTokens = new Set(tokenize(hay));
  if (!artistTokens.length || !hayTokens.size) return false;
  let hits = 0;
  for (const t of artistTokens) {
    if (hayTokens.has(t)) hits += 1;
  }
  return hits / artistTokens.length >= 0.35 || hits >= 1;
}

/**
 * Resolves a recommendation candidate cleanly to an authorized playback source
 * (research HTML5 audio or official YouTube IFrame video) while rejecting mismatched
 * covers, remixes, live, instrumental, and karaoke versions.
 */
export function createPlaybackMapperService({
  eligibilityService,
  youtubeAdapter,
} = {}) {
  async function resolveCandidatePlayback(candidate, { correlationId } = {}) {
    if (candidate.researchRecordingId && eligibilityService) {
      const entry = await eligibilityService.getEntryById(
        candidate.researchRecordingId,
        { correlationId },
      );
      if (entry && entry.playback_eligibility === 'playable') {
        return {
          playbackEligible: true,
          provider: 'research-audio',
          engine: 'html5-audio',
          externalId: entry.research_track_id,
          streamUrl: `/api/v1/recommendations/audio/${encodeURIComponent(entry.research_track_id)}`,
          verificationStatus: 'VERIFIED',
          verificationReason: 'Verified research corpus CC playback.',
        };
      }
    }

    if (!youtubeAdapter?.isConfigured?.()) {
      return {
        playbackEligible: false,
        provider: null,
        engine: null,
        externalId: null,
        verificationStatus: 'UNVERIFIED',
        verificationReason:
          'YouTube Data API v3 unconfigured and no authorized audio stream available.',
      };
    }

    const title = String(candidate.title || '').trim();
    const artists = Array.isArray(candidate.artists)
      ? candidate.artists
      : candidate.artist
        ? [candidate.artist]
        : [];
    if (!title) {
      return {
        playbackEligible: false,
        provider: 'youtube',
        engine: null,
        externalId: null,
        verificationStatus: 'UNVERIFIED',
        verificationReason: 'Candidate lacks title for playback lookup.',
      };
    }

    const expectedType =
      candidate.versionProfile?.recordingType ||
      extractVersionProfile(title).recordingType;
    const query = artists[0] ? `${title} ${artists[0]}` : title;

    let searchRes;
    try {
      searchRes = await youtubeAdapter.searchTracks(query, { maxResults: 5 });
    } catch (err) {
      const code = err?.code || '';
      return {
        playbackEligible: false,
        provider: 'youtube',
        engine: null,
        externalId: null,
        verificationStatus: 'UNAVAILABLE',
        verificationReason:
          code === 'PROVIDER_QUOTA_EXCEEDED'
            ? 'YouTube search quota exhausted.'
            : err?.message || 'YouTube discovery unavailable.',
      };
    }

    const items = Array.isArray(searchRes?.items) ? searchRes.items : [];
    const expectedDur = Number(candidate.durationSeconds || 0);

    for (const item of items) {
      const ytProf = extractVersionProfile(item.title || '');
      if (ytProf.recordingType !== expectedType) {
        continue;
      }

      const titleMatch = titleMatchesCandidate(title, item.title || '');
      if (!titleMatch.ok) continue;
      if (!isArtistMatched(artists, item)) continue;

      const ytDur = Number(item.durationSeconds || 0);
      if (expectedDur > 0 && ytDur > 0 && Math.abs(expectedDur - ytDur) > 45) {
        continue;
      }

      return {
        playbackEligible: true,
        provider: 'youtube',
        engine: 'youtube-iframe',
        externalId: item.externalId,
        title: item.title,
        channelTitle: item.channelTitle || null,
        durationSeconds: ytDur || null,
        artworkUrl: item.artworkUrl || null,
        minVisibleSizePx: 200,
        verificationStatus: 'VERIFIED',
        verificationReason: `Verified YouTube ${expectedType} video match (titleOverlap=${titleMatch.score.toFixed(2)}).`,
      };
    }

    return {
      playbackEligible: false,
      provider: 'youtube',
      engine: null,
      externalId: null,
      verificationStatus: 'REJECTED_VERSION_OR_MISMATCH',
      verificationReason:
        items.length > 0
          ? 'All YouTube candidates rejected due to version mismatch (cover/remix/live) or title/duration mismatch.'
          : 'No matching YouTube video candidates found.',
    };
  }

  return {
    resolveCandidatePlayback,
  };
}
