/**
 * Level 3 Permitted Metadata Recommendation Engine (e.g. Last.fm transient metadata).
 * Filters non-musical / popularity tags, categorizes mood/genre/instrumentation/era,
 * applies VYBE anchor-preserving metadata ranking, disables emotional progression,
 * and never fabricates acoustic or valence/arousal scores.
 */

const NOISE_TAGS = new Set([
  'seen live',
  'favorites',
  'favorite',
  'favourites',
  'favourite',
  'awesome',
  'love',
  'loved',
  'best',
  'good',
  'great',
  'music',
  'song',
  'songs',
  'track',
  'tracks',
  'spotify',
  'playlist',
  'my playlist',
  'check out',
  'beautiful',
  'nice',
  'cool',
  'amazing',
  'under 2000 listeners',
  'stream',
  'youtube',
  'all time favorite',
]);

const MOOD_VOCAB = new Set([
  'sad',
  'melancholic',
  'melancholy',
  'romantic',
  'romance',
  'love song',
  'heartbreak',
  'soulful',
  'calm',
  'peaceful',
  'chill',
  'chillout',
  'energetic',
  'upbeat',
  'happy',
  'uplifting',
  'dark',
  'reflective',
  'nostalgic',
  'emotional',
  'intense',
  'soothing',
  'dreamy',
  'sensual',
  'passionate',
  'atmospheric',
  'mellow',
  'bittersweet',
]);

const GENRE_VOCAB = new Set([
  'bollywood',
  'hindi',
  'ghazal',
  'sufi',
  'qawwali',
  'filmi',
  'indian',
  'hindustani',
  'punjabi',
  'indie',
  'pop',
  'rock',
  'classical',
  'folk',
  'jazz',
  'electronic',
  'ambient',
  'lo-fi',
  'lofi',
  'soundtrack',
  'acoustic',
  'hip-hop',
  'hip hop',
  'r&b',
  'soul',
  'ballad',
  'singer-songwriter',
]);

const INSTRUMENT_VOCAB = new Set([
  'piano',
  'guitar',
  'acoustic guitar',
  'violin',
  'strings',
  'sitar',
  'tabla',
  'flute',
  'bansuri',
  'harmonium',
  'sarangi',
  'synth',
  'synthesizer',
  'vocals',
  'male vocals',
  'female vocals',
  'orchestral',
  'drums',
  'bass',
]);

const ERA_RE = /^(?:19|20)?\d0s$/;
const ERA_VOCAB = new Set([
  'retro',
  'classic',
  'vintage',
  '90s bollywood',
  '2000s bollywood',
]);

const CATEGORY_WEIGHTS = {
  moodTags: 0.45,
  genreTags: 0.3,
  instrumentationTags: 0.15,
  eraTags: 0.1,
};

/**
 * Strips non-musical/popularity tags and classifies musical descriptors cleanly.
 */
export function filterAndCategorizeTags(rawTags = []) {
  const moodTags = [];
  const genreTags = [];
  const instrumentationTags = [];
  const eraTags = [];
  const otherMusicalTags = [];
  const rejectedNoiseTags = [];
  const seen = new Set();

  for (const raw of Array.isArray(rawTags) ? rawTags : []) {
    const name = String(typeof raw === 'string' ? raw : raw?.name || '')
      .trim()
      .toLowerCase();
    if (!name || name.length > 48 || seen.has(name)) continue;
    seen.add(name);

    if (
      NOISE_TAGS.has(name) ||
      /^\d+$/.test(name) ||
      name.includes('playlist') ||
      name.includes('seen live') ||
      name.includes('listeners')
    ) {
      rejectedNoiseTags.push(name);
      continue;
    }

    if (MOOD_VOCAB.has(name)) {
      moodTags.push(name);
    } else if (GENRE_VOCAB.has(name)) {
      genreTags.push(name);
    } else if (INSTRUMENT_VOCAB.has(name)) {
      instrumentationTags.push(name);
    } else if (ERA_RE.test(name) || ERA_VOCAB.has(name)) {
      eraTags.push(name);
    } else {
      otherMusicalTags.push(name);
    }
  }

  return {
    moodTags,
    genreTags,
    instrumentationTags,
    eraTags,
    otherMusicalTags,
    allFilteredTags: [
      ...moodTags,
      ...genreTags,
      ...instrumentationTags,
      ...eraTags,
      ...otherMusicalTags,
    ],
    rejectedNoiseTags,
  };
}

function jaccard(listA, listB) {
  if (!listA.length && !listB.length) return null;
  if (!listA.length || !listB.length) return 0;
  const setA = new Set(listA);
  const setB = new Set(listB);
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

export function computeMetadataTagCompatibility(catA, catB) {
  let wSum = 0;
  let weighted = 0;
  const sharedTags = [];

  for (const [key, w] of Object.entries(CATEGORY_WEIGHTS)) {
    const a = catA[key] || [];
    const b = catB[key] || [];
    const j = jaccard(a, b);
    if (j !== null) {
      wSum += w;
      weighted += w * j;
      const setB = new Set(b);
      for (const t of a) {
        if (setB.has(t)) sharedTags.push(t);
      }
    }
  }

  // Softly fold any remaining filtered musical descriptors at low weight
  const otherJ = jaccard(
    catA.otherMusicalTags || [],
    catB.otherMusicalTags || [],
  );
  if (otherJ !== null) {
    const ow = 0.08;
    wSum += ow;
    weighted += ow * otherJ;
    const setB = new Set(catB.otherMusicalTags || []);
    for (const t of catA.otherMusicalTags || []) {
      if (setB.has(t)) sharedTags.push(t);
    }
  }

  const score = wSum > 0 ? Number((weighted / wSum).toFixed(6)) : null;
  return {
    tagSimilarity: score,
    sharedTags: [...new Set(sharedTags)],
  };
}

export function evaluateLevel3ModeSupport(evidence, mode = 'stay') {
  const filtered = filterAndCategorizeTags(evidence?.tags || []);
  const simCount = Array.isArray(evidence?.similarTracks)
    ? evidence.similarTracks.length
    : 0;
  const hasEvidence = filtered.allFilteredTags.length > 0 || simCount > 0;

  if (!hasEvidence) {
    return {
      supported: false,
      reasonCode: 'MISSING_METADATA',
      message:
        'No permitted musical mood/genre tags or similarity metadata found.',
      supportedModes: [],
      supportedProgressionDirections: [],
    };
  }

  if (mode === 'deeper') {
    return {
      supported: false,
      reasonCode: 'UNSUPPORTED_PROGRESSION_DIRECTION',
      message:
        'Go Deeper emotional progression is disabled for Level 3 metadata-only recommendations ' +
        '(no calibrated acoustic or valence-arousal measurements exist).',
      supportedModes: ['stay'],
      supportedProgressionDirections: [],
    };
  }

  return {
    supported: true,
    reasonCode: null,
    message: null,
    supportedModes: ['stay'],
    supportedProgressionDirections: [],
  };
}

function normArtistKey(artists = []) {
  return (Array.isArray(artists) ? artists : [])
    .map((a) =>
      String(a || '')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean);
}

/**
 * Deterministic VYBE metadata-based Stay-in-the-Vibe ranker.
 * Combines anchor metadata compatibility, current track metadata compatibility,
 * provider crowd similarity (where valid), recent context overlap, repetition penalty,
 * and artist diversity — returning null for all unmeasured acoustic/emotion metrics.
 */
export function rankLevel3StayInVibe({
  anchorEvidence,
  currentEvidence = null,
  recentEvidenceList = [],
  candidates = [],
  excludedIds = [],
  recentArtists = [],
  topK = 10,
} = {}) {
  const excluded = new Set(excludedIds.map((x) => String(x).toLowerCase()));
  const recentArtistPool = new Set(normArtistKey(recentArtists));
  const anchorCat = filterAndCategorizeTags(anchorEvidence?.tags || []);
  const currentCat = filterAndCategorizeTags(
    (currentEvidence || anchorEvidence)?.tags || [],
  );
  const recentCats = recentEvidenceList.map((e) =>
    filterAndCategorizeTags(e?.tags || []),
  );

  let excludedById = 0;
  let rejectedNoEvidence = 0;
  const scored = [];

  for (const cand of candidates) {
    const candKey = String(
      cand.canonicalRecordingId || `${cand.title}::${cand.artist || ''}`,
    ).toLowerCase();
    if (!cand.title || excluded.has(candKey)) {
      excludedById += 1;
      continue;
    }

    const candCat = filterAndCategorizeTags(cand.tags || []);
    const anchorComp = computeMetadataTagCompatibility(anchorCat, candCat);
    const currentComp = computeMetadataTagCompatibility(currentCat, candCat);
    const providerSim =
      typeof cand.matchScore === 'number' && Number.isFinite(cand.matchScore)
        ? Math.max(0, Math.min(1, cand.matchScore))
        : 0;

    if (anchorComp.tagSimilarity === null && providerSim <= 0) {
      rejectedNoEvidence += 1;
      continue;
    }

    let recentTagSim = null;
    if (recentCats.length > 0) {
      const vals = recentCats
        .map((rc) => computeMetadataTagCompatibility(rc, candCat).tagSimilarity)
        .filter((v) => v !== null);
      if (vals.length > 0) {
        recentTagSim = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
    }

    const terms = [];
    if (anchorComp.tagSimilarity !== null) {
      terms.push({ val: anchorComp.tagSimilarity, w: 0.4 });
    }
    if (currentComp.tagSimilarity !== null) {
      terms.push({ val: currentComp.tagSimilarity, w: 0.25 });
    }
    if (providerSim > 0) {
      terms.push({ val: providerSim, w: 0.2 });
    }
    if (recentTagSim !== null) {
      terms.push({ val: recentTagSim, w: 0.15 });
    }
    const totalW = terms.reduce((s, t) => s + t.w, 0);
    const rawScore =
      totalW > 0 ? terms.reduce((s, t) => s + t.val * t.w, 0) / totalW : 0;

    const candArtists = normArtistKey(cand.artists || [cand.artist]);
    const overlapArtist = candArtists.some((a) => recentArtistPool.has(a));
    const repetitionPenalty = overlapArtist ? 0.08 : 0.0;
    const finalScore = Number(
      Math.max(0, Math.min(1, rawScore - repetitionPenalty)).toFixed(6),
    );

    const sharedTags = anchorComp.sharedTags.slice(0, 6);
    const basisDesc =
      sharedTags.length > 0
        ? `shared musical metadata (${sharedTags.join(', ')})`
        : 'Last.fm crowd similarity metadata';

    scored.push({
      canonicalRecordingId: cand.canonicalRecordingId || candKey,
      mbid: cand.mbid || null,
      title: cand.title,
      artists: cand.artists || (cand.artist ? [cand.artist] : []),
      modeCompatibilityScore: finalScore,
      metadataSimilarity: finalScore,
      providerSimilarity: Number(providerSim.toFixed(4)),
      sharedMusicalTags: sharedTags,
      filteredTags: candCat.allFilteredTags.slice(0, 12),
      acousticCompatibility: null,
      emotionalCompatibility: null,
      transitionCompatibility: null,
      predictedValence: null,
      predictedArousal: null,
      tempoBpm: null,
      repetitionPenalty,
      recommendationMethodLabel: 'Recommendations based on music metadata',
      humanReadableExplanation: `Recommendations based on music metadata (${basisDesc}); no acoustic or valence/arousal predictions fabricated.`,
      explanationCodes: [
        'LEVEL_3_METADATA_SIMILARITY',
        ...(sharedTags.length > 0 ? ['SHARED_MUSICAL_TAGS'] : []),
        ...(providerSim > 0 ? ['PROVIDER_CROWD_SIMILARITY'] : []),
      ],
      playback: cand.playback || null,
    });
  }

  scored.sort((a, b) => {
    if (b.modeCompatibilityScore !== a.modeCompatibilityScore) {
      return b.modeCompatibilityScore - a.modeCompatibilityScore;
    }
    if (b.sharedMusicalTags.length !== a.sharedMusicalTags.length) {
      return b.sharedMusicalTags.length - a.sharedMusicalTags.length;
    }
    return a.canonicalRecordingId.localeCompare(b.canonicalRecordingId);
  });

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
      rejectedNoEvidence,
      scoredCount: scored.length,
      returnedCount: ranked.length,
    },
    filteredAnchorTags: anchorCat,
  };
}
