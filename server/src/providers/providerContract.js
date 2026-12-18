/**
 * Shared provider-independent capability contract, rate-limited HTTP fetch helper,
 * and fail-closed 10-flag permission matrix for VYBE Phase 8.5.
 */

export const PERMISSION_KEYS = [
  'discoveryAllowed',
  'metadataStorageAllowed',
  'audioAcquisitionAllowed',
  'audioAnalysisAllowed',
  'featureStorageAllowed',
  'modelTrainingAllowed',
  'localPlaybackAllowed',
  'publicPlaybackAllowed',
  'redistributionAllowed',
  'commercialUseAllowed',
];

export const REQUIRED_ADAPTER_METHODS = [
  'searchTracks',
  'getTrackMetadata',
  'resolveRecordingIdentity',
  'getAvailableMusicEvidence',
  'getPlaybackSource',
  'getProviderCapabilities',
  'getUsageRestrictions',
];

export function createDefaultDeniedPermissions() {
  return {
    discoveryAllowed: false,
    metadataStorageAllowed: false,
    audioAcquisitionAllowed: false,
    audioAnalysisAllowed: false,
    featureStorageAllowed: false,
    modelTrainingAllowed: false,
    localPlaybackAllowed: false,
    publicPlaybackAllowed: false,
    redistributionAllowed: false,
    commercialUseAllowed: false,
  };
}

/**
 * Validates that a registered provider implements the full Section 12 adapter interface
 * and declares explicit capabilities and usage restrictions without leaking secrets.
 */
export function validateProviderAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new Error('Provider adapter must be an object');
  }
  for (const method of REQUIRED_ADAPTER_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw new Error(
        `Provider adapter "${adapter.providerId || 'unknown'}" missing method "${method}"`,
      );
    }
  }
  const caps = adapter.getProviderCapabilities();
  const restrictions = adapter.getUsageRestrictions();
  if (!caps?.providerId || typeof caps.configured !== 'boolean') {
    throw new Error('Invalid getProviderCapabilities() return shape');
  }
  if (!restrictions || typeof restrictions.audioAnalysisAllowed !== 'boolean') {
    throw new Error('Invalid getUsageRestrictions() return shape');
  }
  return adapter;
}

/**
 * Builds an explicit, fail-closed 10-flag permission record per provider/license context.
 * Unknown or ambiguous licenses always deny audio acquisition, analysis, and playback.
 */
export function buildAuthorizationMatrix({
  provider,
  licenseInfo = null,
  playbackEligibility = null,
  audiodownloadAllowed = false,
  artistOptOut = false,
} = {}) {
  const base = createDefaultDeniedPermissions();
  const src = String(provider || 'unknown').toLowerCase();

  if (artistOptOut || playbackEligibility === 'playback_restricted') {
    return {
      permissions: base,
      permissionBasis:
        'Denied: track is explicitly restricted (e.g. Sampling Plus or artist opt-out).',
      failClosedReason: 'PLAYBACK_AND_ANALYSIS_RESTRICTED',
    };
  }

  if (src === 'research-audio') {
    const localOk = Boolean(
      playbackEligibility === 'playable' && licenseInfo?.localResearchPlayable,
    );
    if (!localOk) {
      return {
        permissions: base,
        permissionBasis: 'Denied: missing or unverified research license.',
        failClosedReason: 'UNVERIFIED_RESEARCH_LICENSE',
      };
    }
    const policy = licenseInfo?.publicStreamingPolicy || 'unknown';
    const isDeamLocalOnly = policy === 'local_research_only';
    const isCommercialPublic =
      policy === 'public_commercial_open' ||
      policy === 'public_commercial_with_attribution';
    const isPublicPlayable =
      isCommercialPublic || policy === 'public_noncommercial_with_attribution';
    return {
      permissions: {
        discoveryAllowed: true,
        metadataStorageAllowed: true,
        audioAcquisitionAllowed: true,
        audioAnalysisAllowed: true,
        featureStorageAllowed: true,
        modelTrainingAllowed: true,
        localPlaybackAllowed: true,
        publicPlaybackAllowed: !isDeamLocalOnly && isPublicPlayable,
        redistributionAllowed: Boolean(
          isCommercialPublic && !licenseInfo?.noDerivatives,
        ),
        commercialUseAllowed: Boolean(
          isCommercialPublic && !licenseInfo?.noncommercialOnly,
        ),
      },
      permissionBasis: isDeamLocalOnly
        ? 'DEAM academic CC BY-NC dataset: local research analysis & playback permitted; public redistribution prohibited.'
        : `FMA Small verified CC license (${policy}).`,
      failClosedReason: null,
    };
  }

  if (src === 'youtube') {
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: false, // Subject to 30-day API retention limit
        localPlaybackAllowed: true,
        publicPlaybackAllowed: true,
      },
      permissionBasis:
        'YouTube API Services ToS: official discovery and visible embedded playback (>=200x200px) only; audio extraction and ML derivation prohibited.',
      failClosedReason: 'YOUTUBE_TOS_PROHIBITS_AUDIO_ANALYSIS',
    };
  }

  if (src === 'musicbrainz') {
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: true,
        redistributionAllowed: true,
        commercialUseAllowed: true,
      },
      permissionBasis: 'MusicBrainz core database licensed under CC0 1.0.',
      failClosedReason: 'METADATA_ONLY_NO_AUDIO',
    };
  }

  if (src === 'acousticbrainz') {
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: true,
        featureStorageAllowed: true,
        modelTrainingAllowed: false,
        redistributionAllowed: true,
        commercialUseAllowed: true,
      },
      permissionBasis:
        'AcousticBrainz legacy read-only dumps licensed under CC0 1.0.',
      failClosedReason: 'PRECOMPUTED_PARTIAL_FEATURES_NO_RAW_AUDIO',
    };
  }

  if (src === 'lastfm') {
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: false, // Temporary operational cache only (no permanent corpus DB, <=50 MB)
      },
      permissionBasis:
        'Last.fm non-commercial API ToS: transient metadata lookup with temporary cache <= 50 MB; permanent catalog copying prohibited.',
      failClosedReason: 'METADATA_ONLY_TRANSIENT_CACHE',
    };
  }

  if (src === 'jamendo') {
    const licOk = Boolean(licenseInfo?.localResearchPlayable);
    const isCommercial = !licenseInfo?.noncommercialOnly;
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: licOk,
        audioAcquisitionAllowed: Boolean(licOk && audiodownloadAllowed),
        audioAnalysisAllowed: Boolean(licOk && audiodownloadAllowed),
        featureStorageAllowed: Boolean(licOk && audiodownloadAllowed),
        modelTrainingAllowed: false,
        localPlaybackAllowed: licOk,
        publicPlaybackAllowed: licOk,
        redistributionAllowed: false,
        commercialUseAllowed: Boolean(licOk && isCommercial),
      },
      permissionBasis:
        licOk && audiodownloadAllowed
          ? 'Jamendo Creative Commons track with explicit audiodownload_allowed=true.'
          : 'Jamendo track restricted (missing CC verification or audiodownload_allowed=false).',
      failClosedReason:
        licOk && audiodownloadAllowed ? null : 'JAMENDO_DOWNLOAD_NOT_PERMITTED',
    };
  }

  if (src === 'local-audio') {
    return {
      permissions: {
        ...base,
        discoveryAllowed: true,
        metadataStorageAllowed: true,
        audioAcquisitionAllowed: true,
        audioAnalysisAllowed: true,
        featureStorageAllowed: true,
        localPlaybackAllowed: true,
        publicPlaybackAllowed: true,
        redistributionAllowed: true,
        commercialUseAllowed: true,
      },
      permissionBasis: 'VYBE local CC0-1.0 development fixture audio.',
      failClosedReason: null,
    };
  }

  return {
    permissions: base,
    permissionBasis:
      'Unknown or unverified provider/license; fail-closed denial of audio, ML, and playback.',
    failClosedReason: 'FAIL_CLOSED_UNKNOWN_PROVIDER',
  };
}

/**
 * Serializes outgoing HTTP requests to an external provider with minimum inter-request spacing,
 * AbortSignal timeout bounding, and clean JSON error propagation.
 */
export function createRateLimitedJsonClient({
  minIntervalMs = 1000,
  timeoutMs = 8000,
  headers = {},
  fetchImpl = globalThis.fetch,
} = {}) {
  let lastRequestAt = 0;
  let queue = Promise.resolve();
  const allowRetry = fetchImpl === globalThis.fetch;

  async function requestJson(url) {
    const task = async () => {
      const maxAttempts = allowRetry ? 3 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const waitMs = Math.max(0, lastRequestAt + minIntervalMs - Date.now());
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
        lastRequestAt = Date.now();
        const response = await fetchImpl(url, {
          headers: {
            Accept: 'application/json',
            ...headers,
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 404) {
          return { ok: false, status: 404, data: null };
        }
        if (
          (response.status === 429 || response.status === 503) &&
          attempt + 1 < maxAttempts
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, 1200 * (attempt + 1)),
          );
          continue;
        }
        if (!response.ok) {
          const err = new Error(`External HTTP ${response.status} from ${url}`);
          err.status = response.status;
          err.code =
            response.status === 429 || response.status === 503
              ? 'PROVIDER_RATE_LIMITED'
              : 'EXTERNAL_PROVIDER_ERROR';
          throw err;
        }
        const data = await response.json();
        return { ok: true, status: response.status, data };
      }
      return { ok: false, status: 503, data: null };
    };

    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  return { requestJson };
}
