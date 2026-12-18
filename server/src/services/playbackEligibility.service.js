import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../models/index.js';

const ARTWORK_POOL = [
  '/artwork/home-2.jpg',
  '/artwork/home-3.jpg',
  '/artwork/home-4.jpg',
  '/artwork/home-5.jpg',
  '/artwork/home-6.jpg',
  '/artwork/home-7.jpg',
  '/artwork/home-8.jpg',
  '/artwork/home-9.jpg',
  '/artwork/home-10.jpg',
  '/artwork/home-11.jpg',
  '/artwork/home-12.jpg',
];

function artworkForId(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return ARTWORK_POOL[hash % ARTWORK_POOL.length];
}

const CC_ATTRIBUTION_MARKERS = [
  'creative commons',
  'cc by',
  'cc-by',
  'attribution',
];

export function classifyLicensePermissions(
  licenseName,
  datasetId = null,
  { artists = [], title = '', sourceUrl = null } = {},
) {
  const cleanArtists =
    (Array.isArray(artists) ? artists : [])
      .map((a) => String(a || '').trim())
      .filter(Boolean)
      .join(', ') || 'Unknown Artist';
  const cleanTitle = String(title || '').trim() || 'Untitled Recording';
  const dsLabel = String(datasetId || 'research')
    .trim()
    .toLowerCase();
  const rawLicense = typeof licenseName === 'string' ? licenseName.trim() : '';
  const attrBase = `"${cleanTitle}" by ${cleanArtists} · ${rawLicense || 'Unknown license'} (${dsLabel.toUpperCase()})${
    sourceUrl ? ` · ${sourceUrl}` : ''
  }`;

  if (!rawLicense) {
    return {
      localResearchPlayable: false,
      publicStreamingPolicy: 'unknown',
      requiresAttribution: true,
      noncommercialOnly: true,
      noDerivatives: false,
      shareAlike: false,
      eligibilityStatus: 'verification_required',
      attributionText: null,
      licenseNotes: 'Missing license metadata; fail-closed playback denial.',
      sourceUrl: sourceUrl || null,
    };
  }

  const lower = rawLicense.toLowerCase();
  if (
    lower.includes('all rights reserved') ||
    lower.includes('unknown') ||
    lower.includes('unclear') ||
    lower.includes('unverified')
  ) {
    return {
      localResearchPlayable: false,
      publicStreamingPolicy: 'unknown',
      requiresAttribution: true,
      noncommercialOnly: true,
      noDerivatives: false,
      shareAlike: false,
      eligibilityStatus: 'verification_required',
      attributionText: null,
      licenseNotes:
        'Uncertain or restrictive license; fail-closed playback denial.',
      sourceUrl: sourceUrl || null,
    };
  }

  if (lower.includes('sampling plus')) {
    return {
      localResearchPlayable: false,
      publicStreamingPolicy: 'restricted',
      requiresAttribution: true,
      noncommercialOnly: lower.includes('noncommercial'),
      noDerivatives: false,
      shareAlike: false,
      eligibilityStatus: 'playback_restricted',
      attributionText: attrBase,
      licenseNotes: 'Excluded Sampling Plus variant under VYBE legal policy.',
      sourceUrl: sourceUrl || null,
    };
  }

  if (lower.includes('public domain') || lower.includes('cc0')) {
    return {
      localResearchPlayable: true,
      publicStreamingPolicy: 'public_commercial_open',
      requiresAttribution: false,
      noncommercialOnly: false,
      noDerivatives: false,
      shareAlike: false,
      eligibilityStatus: 'playable',
      attributionText: attrBase,
      licenseNotes:
        'Public Domain mark; eligible for local research and open streaming.',
      sourceUrl: sourceUrl || null,
    };
  }

  if (CC_ATTRIBUTION_MARKERS.some((marker) => lower.includes(marker))) {
    const isNc =
      lower.includes('noncommercial') ||
      lower.includes('by-nc') ||
      lower.includes('-nc');
    const isNd =
      lower.includes('noderivatives') ||
      lower.includes('no derivatives') ||
      lower.includes('-nd');
    const isSa =
      lower.includes('sharealike') ||
      lower.includes('share alike') ||
      lower.includes('-sa');

    if (dsLabel === 'deam') {
      return {
        localResearchPlayable: true,
        publicStreamingPolicy: 'local_research_only',
        requiresAttribution: true,
        noncommercialOnly: true,
        noDerivatives: isNd,
        shareAlike: isSa,
        eligibilityStatus: 'playable',
        attributionText: attrBase,
        licenseNotes:
          'DEAM inherited CC works: non-commercial academic/research local playback only; not cleared for public redistribution.',
        sourceUrl: sourceUrl || null,
      };
    }

    return {
      localResearchPlayable: true,
      publicStreamingPolicy: isNc
        ? 'public_noncommercial_with_attribution'
        : 'public_commercial_with_attribution',
      requiresAttribution: true,
      noncommercialOnly: isNc,
      noDerivatives: isNd,
      shareAlike: isSa,
      eligibilityStatus: 'playable',
      attributionText: attrBase,
      licenseNotes: `Creative Commons attribution license${
        isNc
          ? ' (non-commercial only)'
          : ' (commercial-compatible with attribution)'
      }${isNd ? ' (no derivatives / verbatim audio)' : ''}${
        isSa ? ' (share-alike)' : ''
      }.`,
      sourceUrl: sourceUrl || null,
    };
  }

  return {
    localResearchPlayable: false,
    publicStreamingPolicy: 'unknown',
    requiresAttribution: true,
    noncommercialOnly: true,
    noDerivatives: false,
    shareAlike: false,
    eligibilityStatus: 'verification_required',
    attributionText: null,
    licenseNotes: 'Unrecognized license string; fail-closed playback denial.',
    sourceUrl: sourceUrl || null,
  };
}

function isLicensePlayable(licenseName, datasetId = null) {
  return classifyLicensePermissions(licenseName, datasetId)
    .localResearchPlayable;
}

/**
 * Enforces legal license eligibility and local audio containment for the Phase 6/7 corpus.
 * Converts verified playable research entries into canonical Track shapes and materializes Track docs.
 */
export function createPlaybackEligibilityService({ config, engineClient }) {
  const defaultResearchRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../research',
  );
  const researchRoot = config?.RECOMMENDATION_RESEARCH_ROOT
    ? path.resolve(config.RECOMMENDATION_RESEARCH_ROOT)
    : defaultResearchRoot;
  const rawAudioRoot = path.resolve(researchRoot, 'data', 'raw');

  const catalogById = new Map();
  let catalogLoaded = false;
  let loadPromise = null;
  let coverageStats = {
    corpusSize: 2802,
    playableCount: 2797,
    restrictedCount: 5,
    unavailableCount: 0,
  };

  async function ensureLoaded({ correlationId } = {}) {
    if (catalogLoaded && catalogById.size > 0) return;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      try {
        let page = 1;
        let hasMore = true;
        while (hasMore) {
          const resp = await engineClient.getCatalog(
            { playableOnly: false, page, limit: 100 },
            { correlationId },
          );
          for (const entry of resp.items || []) {
            catalogById.set(entry.research_track_id, entry);
          }
          if (typeof resp.corpus_size === 'number') {
            coverageStats = {
              corpusSize: resp.corpus_size,
              playableCount: resp.playable_count ?? coverageStats.playableCount,
              restrictedCount:
                resp.restricted_count ?? coverageStats.restrictedCount,
              unavailableCount:
                (resp.corpus_size || 0) -
                (resp.playable_count || 0) -
                (resp.restricted_count || 0),
            };
          }
          hasMore = Boolean(resp.has_more);
          page += 1;
          if (page > 60) break;
        }
        if (catalogById.size > 0) {
          catalogLoaded = true;
        }
      } finally {
        loadPromise = null;
      }
    })();

    return loadPromise;
  }

  async function getEntryById(recordingId, { correlationId } = {}) {
    if (!recordingId) return null;
    if (catalogById.has(recordingId)) {
      return catalogById.get(recordingId);
    }
    try {
      const res = await engineClient.validateRecordings([recordingId], {
        correlationId,
      });
      const rec = res?.recordings?.[recordingId];
      if (rec?.supported && rec.entry) {
        catalogById.set(recordingId, rec.entry);
        return rec.entry;
      }
      return null;
    } catch {
      return null;
    }
  }

  function resolveAuthorizedAudioFile(entry, { productionMode = false } = {}) {
    if (!entry || entry.playback_eligibility !== 'playable') {
      return null;
    }
    const perms = classifyLicensePermissions(entry.license, entry.dataset_id, {
      artists: entry.artists,
      title: entry.title,
      sourceUrl: entry.source_url,
    });
    if (!perms.localResearchPlayable || !entry.audio_relative_path) {
      return null;
    }
    if (
      productionMode &&
      perms.publicStreamingPolicy === 'local_research_only'
    ) {
      return null;
    }
    const rawRel = String(entry.audio_relative_path);
    if (
      !rawRel ||
      rawRel.includes('\0') ||
      path.isAbsolute(rawRel) ||
      rawRel.split(/[/\\]+/).includes('..')
    ) {
      return null;
    }

    let realRoot;
    let realTarget;
    try {
      realRoot = fs.realpathSync(rawAudioRoot);
      const candidate = path.resolve(realRoot, rawRel);
      const relBeforeReal = path.relative(realRoot, candidate);
      if (
        !relBeforeReal ||
        relBeforeReal.startsWith('..') ||
        path.isAbsolute(relBeforeReal)
      ) {
        return null;
      }
      realTarget = fs.realpathSync(candidate);
      const relAfterReal = path.relative(realRoot, realTarget);
      if (
        !relAfterReal ||
        relAfterReal.startsWith('..') ||
        path.isAbsolute(relAfterReal)
      ) {
        return null;
      }
      const stat = fs.statSync(realTarget);
      if (!stat.isFile()) return null;
      return realTarget;
    } catch {
      return null;
    }
  }

  function toClientTrack(entry, extras = {}) {
    if (!entry) return null;
    const id = entry.research_track_id;
    const artists =
      Array.isArray(entry.artists) && entry.artists.length > 0
        ? entry.artists
        : [`${entry.dataset_id?.toUpperCase() || 'VYBE'} Artist`];
    const title = entry.title || id;
    const licensePerms = classifyLicensePermissions(
      entry.license,
      entry.dataset_id,
      {
        artists,
        title,
        sourceUrl: entry.source_url || null,
      },
    );
    const playable =
      entry.playback_eligibility === 'playable' &&
      licensePerms.localResearchPlayable &&
      Boolean(entry.audio_relative_path);
    const streamUrl = playable
      ? `/api/v1/recommendations/audio/${encodeURIComponent(id)}`
      : null;
    const licenseInfo = {
      localResearchPlayable: Boolean(playable),
      publicStreamingPolicy:
        entry.public_streaming_policy || licensePerms.publicStreamingPolicy,
      requiresAttribution:
        typeof entry.requires_attribution === 'boolean'
          ? entry.requires_attribution
          : licensePerms.requiresAttribution,
      noncommercialOnly:
        typeof entry.noncommercial_only === 'boolean'
          ? entry.noncommercial_only
          : licensePerms.noncommercialOnly,
      noDerivatives:
        typeof entry.no_derivatives === 'boolean'
          ? entry.no_derivatives
          : licensePerms.noDerivatives,
      shareAlike:
        typeof entry.share_alike === 'boolean'
          ? entry.share_alike
          : licensePerms.shareAlike,
      attributionText: entry.attribution_text || licensePerms.attributionText,
      licenseNotes: entry.license_notes || licensePerms.licenseNotes,
      sourceUrl: entry.source_url || licensePerms.sourceUrl || null,
    };

    return {
      _id: extras.dbId || undefined,
      dbId: extras.dbId || undefined,
      id,
      sourceProvider: 'research-audio',
      externalId: id,
      researchRecordingId: id,
      canonicalRecordingId: id,
      recordingGroupId: entry.recording_group_id,
      researchDatasetId: entry.dataset_id,
      title,
      artists,
      album:
        entry.album || `${entry.dataset_id?.toUpperCase()} Research Corpus`,
      genres: Array.isArray(entry.genres) ? entry.genres : [],
      durationSeconds: Number.isFinite(entry.duration_seconds)
        ? Math.round(entry.duration_seconds)
        : 45,
      artworkUrl: artworkForId(id),
      language: entry.language || 'unknown',
      metadataSource: 'verified-research-audio',
      availabilityStatus: playable ? 'available' : 'unavailable',
      playbackEligibility: entry.playback_eligibility,
      mappingStatus: entry.mapping_status || 'verified',
      licenseName: entry.license || null,
      licenseInfo,
      predictedValence: entry.predicted_valence ?? null,
      predictedArousal: entry.predicted_arousal ?? null,
      reliabilityTier: entry.reliability_tier || 'unavailable',
      oodWarning: Boolean(entry.ood_warning),
      boundaryStatus: entry.boundary_status || 'excerpt',
      audioSource: {
        provider: 'research-audio',
        externalId: id,
        streamUrl,
        availabilityStatus: playable ? 'available' : 'unavailable',
        license: entry.license || null,
      },
      videoSource: {
        provider: null,
        externalId: null,
        availabilityStatus: 'unavailable',
        embeddable: false,
      },
      verifiedRecordingMatch: false,
      embeddable: false,
      ...(extras.recommendationMeta
        ? { recommendationMeta: extras.recommendationMeta }
        : {}),
      ...(extras.reason ? { reason: extras.reason } : {}),
    };
  }

  async function materializeResearchTrack(entry) {
    if (!entry) return null;
    const payload = toClientTrack(entry);
    const filter = {
      sourceProvider: 'research-audio',
      externalId: entry.research_track_id,
    };
    const update = {
      $set: {
        title: payload.title,
        artists: payload.artists,
        album: payload.album,
        durationSeconds: payload.durationSeconds,
        artworkUrl: payload.artworkUrl,
        language: payload.language,
        genres: payload.genres,
        metadataSource: 'verified-research-audio',
        availabilityStatus: payload.availabilityStatus,
        audioSource: payload.audioSource,
        videoSource: payload.videoSource,
        verifiedRecordingMatch: false,
        embeddable: false,
        researchRecordingId: entry.research_track_id,
        canonicalRecordingId: entry.research_track_id,
        recordingGroupId: entry.recording_group_id,
        researchDatasetId: entry.dataset_id,
        licenseName: entry.license || null,
        licenseInfo: payload.licenseInfo,
        predictedValence: entry.predicted_valence ?? undefined,
        predictedArousal: entry.predicted_arousal ?? undefined,
        reliabilityTier: entry.reliability_tier || undefined,
        lastVerifiedAt: new Date(),
      },
    };
    try {
      return await Track.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: 'after',
        runValidators: true,
      });
    } catch (error) {
      if (error.code === 11000) return Track.findOne(filter);
      throw error;
    }
  }

  async function listSupportedTracks(
    { q = '', dataset = '', page = 1, limit = 24, playableOnly = true } = {},
    { correlationId } = {},
  ) {
    const resp = await engineClient.getCatalog(
      { q, dataset, playableOnly, page, limit },
      { correlationId },
    );
    for (const entry of resp.items || []) {
      catalogById.set(entry.research_track_id, entry);
    }
    if (typeof resp.corpus_size === 'number') {
      coverageStats = {
        corpusSize: resp.corpus_size,
        playableCount: resp.playable_count ?? coverageStats.playableCount,
        restrictedCount: resp.restricted_count ?? coverageStats.restrictedCount,
        unavailableCount:
          (resp.corpus_size || 0) -
          (resp.playable_count || 0) -
          (resp.restricted_count || 0),
      };
    }
    return {
      items: (resp.items || []).map((entry) => toClientTrack(entry)),
      total: resp.total || 0,
      page: resp.page || page,
      limit: resp.limit || limit,
      hasMore: Boolean(resp.has_more),
      coverage: coverageStats,
    };
  }

  function getCachedCoverage() {
    return { ...coverageStats };
  }

  function clearCache() {
    catalogById.clear();
    catalogLoaded = false;
  }

  function invalidateCache() {
    clearCache();
    loadPromise = null;
  }

  return {
    rawAudioRoot,
    classifyLicensePermissions,
    isLicensePlayable,
    ensureLoaded,
    getEntryById,
    resolveAuthorizedAudioFile,
    toClientTrack,
    materializeResearchTrack,
    listSupportedTracks,
    getCachedCoverage,
    clearCache,
    invalidateCache,
  };
}
