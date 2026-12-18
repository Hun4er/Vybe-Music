/**
 * Level 2 Partial-Feature Similarity Scorer & Stay-in-the-Vibe Ranker for
 * AcousticBrainz CC0 Essentia `ab_partial_v1` representations.
 *
 * Strictly separate from Level 1 VYBE 212-dim / PCA-32 models and Level 3 metadata.
 * Legacy Western-trained Essentia mood SVMs are excluded from similarity & progression scoring.
 */

export const LEVEL2_CORE_GROUPS = [
  'timbre',
  'spectral',
  'rhythm',
  'dynamics',
  'tonal',
];

export const LEVEL2_GROUP_WEIGHTS = {
  timbre: 0.28,
  spectral: 0.22,
  rhythm: 0.2,
  dynamics: 0.15,
  tonal: 0.15,
};

export const MIN_SHARED_CORE_GROUPS = 3;

function finite(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

function rbfScaled(a, b, scale) {
  if (!finite(a) || !finite(b)) return null;
  const diff = Math.abs(a - b);
  return Math.exp(-(diff / scale));
}

function cosineUnit(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || !vecA.length) return 0;
  const len = Math.min(vecA.length, vecB.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-9) return 0.5;
  return Math.max(0, Math.min(1, (dot / denom + 1) * 0.5));
}

function scoreTimbreGroup(gA, gB) {
  if (!gA?.mfccMean || !gB?.mfccMean) return null;
  const cosSim = cosineUnit(gA.mfccMean, gB.mfccMean);
  if (cosSim === null) return null;
  const len = Math.min(gA.mfccMean.length, gB.mfccMean.length);
  let sq = 0;
  for (let i = 0; i < len; i++) {
    const d = Number(gA.mfccMean[i]) - Number(gB.mfccMean[i]);
    sq += d * d;
  }
  const rmsDiff = Math.sqrt(sq / len);
  const eucSim = Math.exp(-(rmsDiff / 40.0));
  return 0.65 * cosSim + 0.35 * eucSim;
}

function scoreSpectralGroup(gA, gB) {
  if (!gA || !gB) return null;
  const sims = [
    rbfScaled(gA.spectralCentroidMean, gB.spectralCentroidMean, 800),
    rbfScaled(gA.spectralFluxMean, gB.spectralFluxMean, 0.05),
    rbfScaled(gA.spectralRolloffMean, gB.spectralRolloffMean, 1500),
    rbfScaled(gA.dissonanceMean, gB.dissonanceMean, 0.12),
    rbfScaled(gA.pitchSalienceMean, gB.pitchSalienceMean, 0.15),
  ].filter((v) => v !== null);
  if (sims.length < 2) return null;
  return sims.reduce((acc, s) => acc + s, 0) / sims.length;
}

function scoreRhythmGroup(gA, gB) {
  if (!gA?.bpm || !gB?.bpm || gA.bpm <= 0 || gB.bpm <= 0) return null;
  // Handle direct tempo or double/half-time octave equivalence cleanly
  const tempoDiff = Math.min(
    Math.abs(gA.bpm - gB.bpm),
    Math.abs(2 * gA.bpm - gB.bpm),
    Math.abs(gA.bpm - 2 * gB.bpm),
  );
  const tempoSim = Math.exp(-(tempoDiff / 18.0));
  const onsetSim = rbfScaled(gA.onsetRate, gB.onsetRate, 2.0);
  const danceSim = rbfScaled(gA.danceabilityScore, gB.danceabilityScore, 0.35);

  const parts = [
    { val: tempoSim, w: 0.6 },
    ...(onsetSim !== null ? [{ val: onsetSim, w: 0.2 }] : []),
    ...(danceSim !== null ? [{ val: danceSim, w: 0.2 }] : []),
  ];
  const wSum = parts.reduce((acc, p) => acc + p.w, 0);
  return parts.reduce((acc, p) => acc + p.val * p.w, 0) / wSum;
}

function scoreDynamicsGroup(gA, gB) {
  if (!gA || !gB) return null;
  const bothUnit =
    finite(gA.averageLoudness) &&
    finite(gB.averageLoudness) &&
    gA.averageLoudness >= 0 &&
    gA.averageLoudness <= 1.2 &&
    gB.averageLoudness >= 0 &&
    gB.averageLoudness <= 1.2;
  const loudSim = rbfScaled(
    gA.averageLoudness,
    gB.averageLoudness,
    bothUnit ? 0.25 : 6.0,
  );
  const compSim = rbfScaled(gA.dynamicComplexity, gB.dynamicComplexity, 2.5);
  const sims = [loudSim, compSim].filter((v) => v !== null);
  if (sims.length === 0) return null;
  return sims.reduce((acc, s) => acc + s, 0) / sims.length;
}

function scoreTonalGroup(gA, gB) {
  if (!gA || !gB || !finite(gA.keyIndex) || !finite(gB.keyIndex)) return null;
  const kA = ((Math.round(gA.keyIndex) % 12) + 12) % 12;
  const kB = ((Math.round(gB.keyIndex) % 12) + 12) % 12;
  const mA = Number(gA.scaleMajor) ? 1 : 0;
  const mB = Number(gB.scaleMajor) ? 1 : 0;

  let keySim;
  if (kA === kB && mA === mB) {
    keySim = 1.0;
  } else if (
    (mA === 1 && mB === 0 && kB === (kA + 9) % 12) ||
    (mA === 0 && mB === 1 && kB === (kA + 3) % 12)
  ) {
    keySim = 0.85; // Relative major/minor
  } else {
    const posA = (kA * 7) % 12;
    const posB = (kB * 7) % 12;
    const steps = Math.min((posA - posB + 12) % 12, (posB - posA + 12) % 12);
    keySim = Math.max(0, 1 - steps / 6);
  }

  const chordRateSim = rbfScaled(
    gA.chordsChangesRate,
    gB.chordsChangesRate,
    0.05,
  );
  return chordRateSim !== null ? 0.75 * keySim + 0.25 * chordRateSim : keySim;
}

const GROUP_SCORERS = {
  timbre: scoreTimbreGroup,
  spectral: scoreSpectralGroup,
  rhythm: scoreRhythmGroup,
  dynamics: scoreDynamicsGroup,
  tonal: scoreTonalGroup,
};

/**
 * Evaluates Level 2 compatibility between two AcousticBrainz `ab_partial_v1` recordings.
 * Requires >= 3 of 5 core acoustic groups present on both tracks cleanly.
 */
export function scorePartialPair(featA, featB) {
  const gA = featA?.groups || {};
  const gB = featB?.groups || {};
  const groupScores = {};
  const sharedGroups = [];

  let weightedSum = 0;
  let weightTotal = 0;

  for (const grp of LEVEL2_CORE_GROUPS) {
    const sim = GROUP_SCORERS[grp](gA[grp], gB[grp]);
    if (sim !== null) {
      sharedGroups.push(grp);
      const bounded = Math.max(0, Math.min(1, sim));
      groupScores[grp] = Number(bounded.toFixed(4));
      const w = LEVEL2_GROUP_WEIGHTS[grp];
      weightedSum += w * bounded;
      weightTotal += w;
    }
  }

  const evidenceCoverage = Number(
    (sharedGroups.length / LEVEL2_CORE_GROUPS.length).toFixed(3),
  );
  if (sharedGroups.length < MIN_SHARED_CORE_GROUPS || weightTotal <= 0) {
    return {
      compatible: false,
      reason: 'INSUFFICIENT_SHARED_EVIDENCE',
      sharedGroups,
      evidenceCoverage,
      groupScores,
      score: null,
    };
  }

  return {
    compatible: true,
    reason: null,
    sharedGroups,
    evidenceCoverage,
    groupScores,
    score: Number((weightedSum / weightTotal).toFixed(6)),
  };
}

/**
 * Checks whether Level 2 supports the requested recommendation mode & direction.
 * Stay in the Vibe is permitted with >= 3 core groups; Go Deeper is explicitly disabled.
 */
export function evaluateLevel2ModeSupport(feat, mode = 'stay') {
  const avail = Array.isArray(feat?.availableCoreGroups)
    ? feat.availableCoreGroups
    : LEVEL2_CORE_GROUPS.filter((g) => Boolean(feat?.groups?.[g]));
  const coverage = Number(
    (avail.length / LEVEL2_CORE_GROUPS.length).toFixed(3),
  );

  if (avail.length < MIN_SHARED_CORE_GROUPS) {
    return {
      supported: false,
      reasonCode: 'MISSING_COMPATIBLE_FEATURES',
      message: `Only ${avail.length}/5 AcousticBrainz core feature groups available (minimum ${MIN_SHARED_CORE_GROUPS} required).`,
      availableGroups: avail,
      evidenceCoverage: coverage,
      supportedModes: [],
      supportedProgressionDirections: [],
    };
  }

  if (mode === 'deeper') {
    return {
      supported: false,
      reasonCode: 'UNSUPPORTED_PROGRESSION_DIRECTION',
      message:
        'Go Deeper emotional progression is disabled for Level 2 AcousticBrainz partial features: ' +
        'pre-2022 Western Essentia classifiers do not calibrate safely to VYBE 0.45 emotional progression boundaries.',
      availableGroups: avail,
      evidenceCoverage: coverage,
      supportedModes: ['stay'],
      supportedProgressionDirections: [],
    };
  }

  return {
    supported: true,
    reasonCode: null,
    message: null,
    availableGroups: avail,
    evidenceCoverage: coverage,
    supportedModes: ['stay'],
    supportedProgressionDirections: [],
  };
}

function normalizedArtistSet(artists = []) {
  return new Set(
    (Array.isArray(artists) ? artists : [])
      .map((a) =>
        String(a || '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
}

/**
 * Deterministic Level 2 Stay-in-the-Vibe ranking preserving original anchor identity.
 */
export function rankLevel2StayInVibe({
  anchorFeatures,
  currentFeatures = null,
  recentFeaturesList = [],
  candidates = [],
  excludedIds = [],
  recentArtists = [],
  topK = 10,
} = {}) {
  const excluded = new Set(excludedIds.map((x) => String(x)));
  const recentArtistPool = normalizedArtistSet(recentArtists);
  const effectiveCurrent = currentFeatures || anchorFeatures;

  let rejectedInsufficientEvidence = 0;
  let excludedById = 0;
  const scored = [];

  for (const cand of candidates) {
    const cid = String(cand.canonicalRecordingId || cand.mbid || '');
    if (!cid || excluded.has(cid)) {
      excludedById += 1;
      continue;
    }

    const anchorPair = scorePartialPair(anchorFeatures, cand.partialFeatures);
    if (!anchorPair.compatible) {
      rejectedInsufficientEvidence += 1;
      continue;
    }

    const currentPair = scorePartialPair(
      effectiveCurrent,
      cand.partialFeatures,
    );
    const currentScore = currentPair.compatible
      ? currentPair.score
      : anchorPair.score;

    let recentScore = null;
    if (recentFeaturesList.length > 0) {
      const rSims = recentFeaturesList
        .map((rf) => scorePartialPair(rf, cand.partialFeatures))
        .filter((r) => r.compatible)
        .map((r) => r.score);
      if (rSims.length > 0) {
        recentScore = rSims.reduce((a, b) => a + b, 0) / rSims.length;
      }
    }

    // Renormalize weights when recent session context is absent
    const rawCompatibility =
      recentScore !== null
        ? 0.55 * anchorPair.score + 0.3 * currentScore + 0.15 * recentScore
        : 0.65 * anchorPair.score + 0.35 * currentScore;

    const candArtists = normalizedArtistSet(cand.artists);
    let artistOverlap = false;
    for (const a of candArtists) {
      if (recentArtistPool.has(a)) {
        artistOverlap = true;
        break;
      }
    }
    const repetitionPenalty = artistOverlap ? 0.08 : 0.0;
    const diversityBonus = artistOverlap ? 0.02 : 0.0;
    const finalScore = Number(
      Math.max(0, Math.min(1, rawCompatibility - repetitionPenalty)).toFixed(6),
    );

    scored.push({
      canonicalRecordingId: cid,
      mbid: cand.mbid || cand.partialFeatures?.mbid || null,
      title: cand.title,
      artists: cand.artists || [],
      durationSeconds: cand.durationSeconds ?? null,
      modeCompatibilityScore: finalScore,
      anchorCompatibility: anchorPair.score,
      currentCompatibility: currentScore,
      recentContextCompatibility:
        recentScore !== null ? Number(recentScore.toFixed(6)) : null,
      repetitionPenalty,
      diversityBonus,
      sharedEvidenceGroups: anchorPair.sharedGroups,
      evidenceCoverage: anchorPair.evidenceCoverage,
      groupScores: anchorPair.groupScores,
      humanReadableExplanation: `Partial musical similarity across ${anchorPair.sharedGroups.join(', ')} (${anchorPair.sharedGroups.length}/5 AcousticBrainz CC0 core groups; no full 212-dim acoustic analysis).`,
      explanationCodes: [
        'LEVEL_2_PARTIAL_SIMILARITY',
        ...anchorPair.sharedGroups.map((g) => `SHARED_${g.toUpperCase()}`),
      ],
      playback: cand.playback || null,
    });
  }

  scored.sort((a, b) => {
    if (b.modeCompatibilityScore !== a.modeCompatibilityScore) {
      return b.modeCompatibilityScore - a.modeCompatibilityScore;
    }
    if (b.evidenceCoverage !== a.evidenceCoverage) {
      return b.evidenceCoverage - a.evidenceCoverage;
    }
    return a.canonicalRecordingId.localeCompare(b.canonicalRecordingId);
  });

  // Gentle per-artist diversity spread while preserving deterministic ordering
  const artistCounts = new Map();
  const diversified = [];
  const deferred = [];
  for (const item of scored) {
    const lead = (item.artists?.[0] || '').trim().toLowerCase();
    const seen = lead ? artistCounts.get(lead) || 0 : 0;
    if (!lead || seen < 2) {
      if (lead) artistCounts.set(lead, seen + 1);
      diversified.push(item);
    } else {
      deferred.push(item);
    }
  }

  const ranked = [...diversified, ...deferred]
    .slice(0, topK)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  return {
    candidates: ranked,
    funnelStats: {
      totalEvaluated: candidates.length,
      excludedById,
      rejectedInsufficientEvidence,
      scoredCount: scored.length,
      returnedCount: ranked.length,
    },
  };
}
