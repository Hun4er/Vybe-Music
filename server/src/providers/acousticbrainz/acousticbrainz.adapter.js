import { createTtlCache } from '../../utils/cache.js';
import {
  buildAuthorizationMatrix,
  createRateLimitedJsonClient,
} from '../providerContract.js';

const AB_BASE = 'https://acousticbrainz.org/api/v1';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KEY_TO_INDEX = {
  c: 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
};

function roundNum(val, decimals = 4) {
  return typeof val === 'number' && Number.isFinite(val)
    ? Number(val.toFixed(decimals))
    : null;
}

function keyToPitchIndex(keyStr) {
  if (!keyStr) return null;
  const k = String(keyStr).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(KEY_TO_INDEX, k)
    ? KEY_TO_INDEX[k]
    : null;
}

function extractMoodProb(highLevel, classifierName, positiveKey) {
  const block = highLevel?.highlevel?.[classifierName];
  if (!block?.all) return null;
  return roundNum(block.all[positiveKey], 4);
}

/**
 * Parses an AcousticBrainz CC0 low-level + high-level submission (selected deterministically
 * at submission index n=0) into VYBE's explicit partial-feature schema `ab_partial_v1`.
 */
export function parseAcousticBrainzPayload(
  mbid,
  low = {},
  high = {},
  submissionCount = 1,
) {
  const ver = low?.metadata?.version || {};
  const hlVer = high?.metadata?.version || {};
  const audioProps = low?.metadata?.audio_properties || {};
  const rhythmRaw = low?.rhythm || {};
  const tonalRaw = low?.tonal || {};
  const lowRaw = low?.lowlevel || {};

  const bpm = roundNum(rhythmRaw.bpm, 4);
  const onsetRate = roundNum(rhythmRaw.onset_rate, 4);
  const danceabilityScore = roundNum(rhythmRaw.danceability, 4);

  const avgLoudness = roundNum(lowRaw.average_loudness, 4);
  const dynamicComplexity = roundNum(lowRaw.dynamic_complexity, 4);

  const keyName = tonalRaw.key_key || null;
  const keyIndex = keyToPitchIndex(keyName);
  const scale = tonalRaw.key_scale || null;
  const keyStrength = roundNum(tonalRaw.key_strength, 4);
  const chordsChangesRate = roundNum(tonalRaw.chords_changes_rate, 4);

  const spectralCentroidMean = roundNum(lowRaw?.spectral_centroid?.mean, 4);
  const spectralFluxMean = roundNum(lowRaw?.spectral_flux?.mean, 4);
  const spectralRolloffMean = roundNum(lowRaw?.spectral_rolloff?.mean, 4);
  const dissonanceMean = roundNum(lowRaw?.dissonance?.mean, 4);
  const pitchSalienceMean = roundNum(lowRaw?.pitch_salience?.mean, 4);

  const rawMfcc = Array.isArray(lowRaw?.mfcc?.mean)
    ? lowRaw.mfcc.mean
        .slice(0, 13)
        .map((v) => roundNum(v, 5))
        .filter((v) => v !== null)
    : [];

  const groups = {
    rhythm:
      bpm !== null && bpm > 0 ? { bpm, onsetRate, danceabilityScore } : null,
    dynamics:
      avgLoudness !== null || dynamicComplexity !== null
        ? { averageLoudness: avgLoudness, dynamicComplexity }
        : null,
    tonal:
      keyIndex !== null && (scale === 'major' || scale === 'minor')
        ? {
            key: keyName,
            keyIndex,
            scale,
            scaleMajor: scale === 'major' ? 1 : 0,
            keyStrength,
            chordsChangesRate,
          }
        : null,
    spectral:
      [
        spectralCentroidMean,
        spectralFluxMean,
        spectralRolloffMean,
        dissonanceMean,
        pitchSalienceMean,
      ].filter((v) => v !== null).length >= 2
        ? {
            spectralCentroidMean,
            spectralFluxMean,
            spectralRolloffMean,
            dissonanceMean,
            pitchSalienceMean,
          }
        : null,
    timbre:
      rawMfcc.length >= 13
        ? {
            mfccMean: rawMfcc,
            timbreBrightProb: extractMoodProb(high, 'timbre', 'bright'),
          }
        : null,
  };

  const legacyMoods = high?.highlevel
    ? {
        moodAcoustic: extractMoodProb(high, 'mood_acoustic', 'acoustic'),
        moodElectronic: extractMoodProb(high, 'mood_electronic', 'electronic'),
        moodHappy: extractMoodProb(high, 'mood_happy', 'happy'),
        moodSad: extractMoodProb(high, 'mood_sad', 'sad'),
        moodRelaxed: extractMoodProb(high, 'mood_relaxed', 'relaxed'),
        moodAggressive: extractMoodProb(high, 'mood_aggressive', 'aggressive'),
        moodParty: extractMoodProb(high, 'mood_party', 'party'),
        voiceProb: extractMoodProb(high, 'voice_instrumental', 'voice'),
        danceableProb: extractMoodProb(high, 'danceability', 'danceable'),
        isLegacyWesternSvm: true,
      }
    : null;

  const coreGroupOrder = ['timbre', 'spectral', 'rhythm', 'dynamics', 'tonal'];
  const availableCoreGroups = coreGroupOrder.filter((g) => groups[g] !== null);
  const missingCoreGroups = coreGroupOrder.filter((g) => groups[g] === null);

  return {
    schemaVersion: 'ab_partial_v1',
    mbid: String(mbid).toLowerCase(),
    source: 'acousticbrainz_essentia_legacy',
    license: 'CC0 1.0',
    compatibleWithVybe212: false,
    submissionPolicy: 'earliest_canonical_n0',
    submissionIndex: 0,
    submissionCount: Number(submissionCount) || 1,
    provenance: {
      essentiaVersion: ver.essentia || null,
      extractor: ver.extractor || null,
      highlevelModelsVersion: hlVer.highlevel || null,
      codec: audioProps.codec || null,
      sampleRate: audioProps.sample_rate || null,
      lengthSeconds: roundNum(audioProps.length, 3),
    },
    availableCoreGroups,
    missingCoreGroups,
    coreGroupCoverage: Number((availableCoreGroups.length / 5).toFixed(3)),
    groups,
    legacyMoods,
    // Flat compatibility fields preserved from Checkpoint 2
    bpm,
    danceability: roundNum(
      high?.highlevel?.danceability?.all?.danceable ?? rhythmRaw.danceability,
      4,
    ),
    key: keyName,
    scale,
    keyStrength,
    averageLoudness: avgLoudness,
    dynamicComplexity,
    moodAcoustic: legacyMoods?.moodAcoustic ?? null,
    moodElectronic: legacyMoods?.moodElectronic ?? null,
    moodHappy: legacyMoods?.moodHappy ?? null,
    moodSad: legacyMoods?.moodSad ?? null,
    moodRelaxed: legacyMoods?.moodRelaxed ?? null,
    moodAggressive: legacyMoods?.moodAggressive ?? null,
    timbreBright: extractMoodProb(high, 'timbre', 'bright'),
  };
}

/**
 * Legacy read-only AcousticBrainz adapter (CC0 1.0, Essentia pre-2022 archive).
 * Provides Level 2 partial descriptors ONLY (`ab_partial_v1`), selected deterministically at n=0;
 * never averages incompatible submissions and never inserts into VYBE's 212-dim model.
 */
export function createAcousticBrainzAdapter({ config, fetchImpl, cache } = {}) {
  const enabled =
    config?.ENABLE_ACOUSTICBRAINZ !== false &&
    (config?.ENABLE_LIVE_EXTERNAL_PROVIDERS !== false || Boolean(fetchImpl));
  const timeoutMs = config?.EXTERNAL_PROVIDER_TIMEOUT_MS ?? 8000;
  const userAgent =
    config?.MUSICBRAINZ_USER_AGENT ||
    'VYBE-Music-Research/0.8.5 (non-commercial research)';
  const abCache =
    cache ?? createTtlCache({ ttlMs: 86_400_000, maxEntries: 1000 });

  const http = createRateLimitedJsonClient({
    minIntervalMs: fetchImpl ? 0 : 250,
    timeoutMs,
    headers: { 'User-Agent': userAgent },
    fetchImpl,
  });

  async function fetchDescriptorsByMbid(mbid) {
    if (!enabled || !UUID_RE.test(String(mbid || '').trim())) return null;
    const cleanId = mbid.toLowerCase();
    const { value } = await abCache.getOrFetch(`ab:${cleanId}`, async () => {
      try {
        const [countRes, lowRes, highRes] = await Promise.all([
          http.requestJson(`${AB_BASE}/${cleanId}/count`).catch(() => ({
            ok: false,
            status: 404,
            data: null,
          })),
          http.requestJson(`${AB_BASE}/${cleanId}/low-level?n=0`).catch(() => ({
            ok: false,
            status: 503,
            data: null,
          })),
          http
            .requestJson(`${AB_BASE}/${cleanId}/high-level?n=0`)
            .catch(() => ({
              ok: false,
              status: 503,
              data: null,
            })),
        ]);

        if (!lowRes.ok && !highRes.ok) return null;

        const submissionCount = countRes.ok
          ? Number(countRes.data?.count || 1)
          : 1;
        return parseAcousticBrainzPayload(
          cleanId,
          lowRes.data || {},
          highRes.data || {},
          submissionCount,
        );
      } catch {
        return null;
      }
    });
    return value;
  }

  async function fetchDescriptorsBulk(mbids = []) {
    const out = new Map();
    if (!enabled || !Array.isArray(mbids) || mbids.length === 0) return out;
    const uncached = [];
    for (const raw of mbids) {
      const cleanId = String(raw || '')
        .trim()
        .toLowerCase();
      if (!UUID_RE.test(cleanId) || out.has(cleanId)) continue;
      const hit = abCache.get(`ab:${cleanId}`);
      if (hit !== undefined) {
        if (hit) out.set(cleanId, hit);
      } else if (!uncached.includes(cleanId)) {
        uncached.push(cleanId);
      }
    }

    for (let i = 0; i < uncached.length; i += 25) {
      const chunk = uncached.slice(i, i + 25);
      const url = `${AB_BASE}/low-level?recording_ids=${chunk.join(';')}`;
      const res = await http
        .requestJson(url)
        .catch(() => ({ ok: false, status: 503, data: null }));
      if (!res.ok || !res.data || typeof res.data !== 'object') {
        continue;
      }
      for (const cid of chunk) {
        const entry = res.data[cid];
        const lowN0 =
          entry?.['0'] || (entry?.rhythm || entry?.lowlevel ? entry : null);
        if (!lowN0) {
          abCache.set(`ab:${cid}`, null);
          continue;
        }
        const subCount =
          entry && typeof entry === 'object' && entry['0']
            ? Math.max(1, Object.keys(entry).length)
            : 1;
        const parsed = parseAcousticBrainzPayload(cid, lowN0, {}, subCount);
        abCache.set(`ab:${cid}`, parsed);
        out.set(cid, parsed);
      }
    }
    return out;
  }

  return {
    providerId: 'acousticbrainz',
    isConfigured: () => enabled,
    fetchDescriptorsByMbid,
    fetchDescriptorsBulk,
    async searchTracks() {
      return {
        items: [],
        provider: 'acousticbrainz',
        note: 'Lookup by MBID only.',
      };
    },
    async getTrackMetadata(mbid) {
      return fetchDescriptorsByMbid(mbid);
    },
    async resolveRecordingIdentity(mbid) {
      return UUID_RE.test(String(mbid || '')) ? { mbid } : null;
    },
    async getAvailableMusicEvidence(mbid) {
      const desc = await fetchDescriptorsByMbid(mbid);
      return desc
        ? {
            hasEvidence: true,
            evidenceType: 'partial_essentia_legacy',
            features: desc,
          }
        : { hasEvidence: false, evidenceType: 'none', features: null };
    },
    async getPlaybackSource() {
      return {
        playable: false,
        reason: 'AcousticBrainz hosts descriptors only.',
      };
    },
    getProviderCapabilities() {
      return {
        providerId: 'acousticbrainz',
        displayName: 'AcousticBrainz (Legacy Read-Only)',
        configured: enabled,
        supportsSearch: false,
        supportsMetadata: true,
        supportsRecordingIdentifiers: false,
        supportsAuthorizedAudioAccess: false,
        supportsAcousticFeatures: true,
        supportsMoodMetadata: true,
        supportsPlayback: false,
        supportsCaching: true,
        supportsRecommendations: true,
      };
    },
    getUsageRestrictions() {
      return {
        ...buildAuthorizationMatrix({ provider: 'acousticbrainz' }).permissions,
        license: 'CC0 1.0 Public Domain',
        notes:
          'Frozen Feb 2022 archive (submission n=0 selected deterministically); partial Essentia scale incompatible with VYBE 212-dim HGB models.',
      };
    },
  };
}
