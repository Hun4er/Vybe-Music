# VYBE Multi-Level Music Intelligence Taxonomy

VYBE routes every recording through an evidence-driven four-level hierarchy (`LEVEL_1`–`LEVEL_4`) resolved in [musicIntelligence.service.js](file:///c:/Project/Vybe%20Music/server/src/services/musicIntelligence.service.js) and executed in [recommendationRouter.service.js](file:///c:/Project/Vybe%20Music/server/src/services/recommendationRouter.service.js). Levels **never mix scores**, never fabricate missing acoustic or valence/arousal predictions, and never silently bridge across methods within a session.

---

## 1. Intelligence Levels Summary

| Level       | Enum Constant              | Method ID                               | Evidence Source                                   | Core Groups / Inputs                                                                                                             | Supported Modes  | Go Deeper Progression                                                                   |
| ----------- | -------------------------- | --------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------- |
| **Level 1** | `LEVEL_1_FULL_ACOUSTIC`    | `vybe_full_acoustic_v1`                 | VYBE research & authorized dynamic partition      | 212 acoustic dims, frozen `log1p`+z-score, frozen `PCA-32`, static HGB Valence/Arousal, transition boundary deltas, OOD distance | `stay`, `deeper` | `acoustic_immersion`, `calmer`, `energetic`, `uplifting`, `reflective`, `custom_target` |
| **Level 2** | `LEVEL_2_PARTIAL_FEATURES` | `vybe_level2_partial_acousticbrainz_v1` | AcousticBrainz CC0 archive (`ab_partial_v1`)      | Up to `5` core groups (`timbre`, `spectral`, `rhythm`, `dynamics`, `tonal`); `>= 3/5` shared groups required                     | `stay` only      | **Disabled** (`UNSUPPORTED_PROGRESSION_DIRECTION`)                                      |
| **Level 3** | `LEVEL_3_METADATA`         | `vybe_level3_metadata_lastfm_v1`        | Last.fm API transient metadata (`LASTFM_API_KEY`) | Filtered `moodTags`, `genreTags`, `instrumentationTags`, `eraTags`, crowd `track.getSimilar` (`match`)                           | `stay` only      | **Disabled** (`UNSUPPORTED_PROGRESSION_DIRECTION`)                                      |
| **Level 4** | `LEVEL_4_UNSUPPORTED`      | `unsupported`                           | None permitted or identity unverified             | Structured `fallbackReason` without fake scores; playback remains unaffected                                                     | None (`[]`)      | **Disabled**                                                                            |

---

## 2. Level 1 — Full VYBE Acoustic & Emotional Intelligence

Preserved intact from Phases 5–8 across both the immutable `2,802`-track baseline and the authorized dynamic expansion (`2,807` total indexed in Checkpoint 3/4):

- **Representations:** `212`-dim acoustic vector, train-only `normalization_params.json`, frozen `PCA-32` (`engineered_pca_v1`), static HGB Valence (`0.75160` test CCC) and Arousal (`0.77103` test CCC), OOD Mahalanobis/distance reliability tier, and intro/outro transition boundary vectors.
- **Session Progression:** Full `VibeAnchor` preservation, `0.45` cumulative displacement cap, `T_0 = anchor + strength * direction` lookahead, and once-per-occurrence completion gating (`playbackOccurrenceId`).
- **Low-Confidence Behavior:** Out-of-distribution dynamic recordings (e.g., `fma_small:148`, verified `ood_warning: true`, `reliability_tier: "low"`) emit `fallback_status: "LEVEL_2_REDUCED_CONFIDENCE"` on `stay` (acoustic compatibility up-weighted within confidence guards) and `progression_status: "limited_low_confidence_acoustic_fallback"` on bounded `deeper` queries.

---

## 3. Level 2 — Partial AcousticBrainz (`ab_partial_v1`) Scorer

Implemented in [level2PartialScorer.service.js](file:///c:/Project/Vybe%20Music/server/src/services/level2PartialScorer.service.js) for MusicBrainz-verified recordings with pre-2022 CC0 Essentia submissions (`n=0`).

### 3.1 Core Feature Groups & Weights (`LEVEL2_GROUP_WEIGHTS`)

Only genuinely comparable acoustic descriptors participate in scoring (`sum = 1.0`):

1. **`timbre` (`0.28`):** First `13` MFCC means (`vecA`, `vecB`), combining shifted cosine similarity and RMS-normalized RBF Euclidean similarity:
   `sim_timbre = 0.65 * clamp((cos(A, B) + 1) / 2, 0, 1) + 0.35 * exp(-rms_diff / 40.0)`
2. **`spectral` (`0.22`):** Mean of available RBF similarities across `spectralCentroidMean` (scale `800`), `spectralFluxMean` (`0.05`), `spectralRolloffMean` (`1500`), `dissonanceMean` (`0.12`), and `pitchSalienceMean` (`0.15`), requiring `>= 2` valid sub-metrics.
3. **`rhythm` (`0.20`):** Octave-aware tempo distance `min(|bpmA - bpmB|, |2*bpmA - bpmB|, |bpmA - 2*bpmB|)` via `exp(-diff / 18.0)` (`weight 0.60`), plus optional `onsetRate` (scale `2.0`, `0.20`) and `danceabilityScore` (scale `0.35`, `0.20`), renormalized across present sub-terms.
4. **`dynamics` (`0.15`):** Equal-weighted mean of available RBF similarities over `averageLoudness` (scale `0.25` when both in `[0, 1.2]`, else `6.0`) and `dynamicComplexity` (`2.5`).
5. **`tonal` (`0.15`):** Circle-of-fifths + relative major/minor key similarity (`1.0` exact match, `0.85` relative major/minor, else `max(0, 1 - circle_steps / 6)`) weighted `0.75` alongside `chordsChangesRate` (scale `0.05`, `0.25`).

> [!IMPORTANT]
> AcousticBrainz's pre-2022 `highlevel.mood_*` Western SVM probabilities (`legacyMoods`) are assigned **weight `0.0`** in scoring and **never** substituted for VYBE static Valence/Arousal predictions.

### 3.2 Pairwise Evidence Gate & Stay-in-the-Vibe Ranking

- **Minimum Evidence Gate:** `scorePartialPair` requires **`>= 3 / 5` shared core groups** (`MIN_SHARED_CORE_GROUPS = 3`); otherwise the candidate is rejected with `INSUFFICIENT_SHARED_EVIDENCE` (not filled with guesses).
- **Group Coverage Renormalization:** Pairwise similarity averages over the weights of shared groups (`weightedSum / weightTotal`), alongside explicit `evidenceCoverage = sharedGroups.length / 5` (defined strictly as **feature availability coverage**, never prediction accuracy).
- **Stay-in-the-Vibe Blending (`rankLevel2StayInVibe`):**
  - With recent session tracks: `0.55 * anchorScore + 0.30 * currentScore + 0.15 * recentScore`
  - Without recent session tracks: `0.65 * anchorScore + 0.35 * currentScore`
  - Repetition guard: `-0.08` penalty when matching `recentArtists`, plus deterministic per-artist spread (at most `2` candidates per lead artist in top slots before deferred items).
- **Why Go Deeper Is Disabled at Level 2:** AcousticBrainz descriptors lack calibration to VYBE's `[ -1, +1 ]` DEAM Valence/Arousal space, and empirical audit on Jagjit Singh's melancholic ghazal _Hoshwalon Ko Khabar Kya_ proved Western SVM classifiers fail cross-culturally (`mood_happy=0.601`, `mood_sad=0.468`, `mood_party=0.535`). Allowing uncalibrated progression would risk abrupt or misdirected emotional shifts violating VYBE's `<= 0.45` boundary guarantee.

---

## 4. Level 3 — Permitted Metadata Fallback (`Last.fm`)

Implemented in [level3MetadataEngine.service.js](file:///c:/Project/Vybe%20Music/server/src/services/level3MetadataEngine.service.js) for verified or resolved recordings with `LASTFM_API_KEY` configured under non-commercial transient TTL caching (`<= 50 MB` byte cap).

- **User-Facing Label:** Every Level 3 response and candidate carries `recommendationMethodLabel: "Recommendations based on music metadata"`.
- **Null Metric Policy:** All unmeasured audio/emotion fields (`acousticCompatibility`, `emotionalCompatibility`, `transitionCompatibility`, `predictedValence`, `predictedArousal`, `tempoBpm`) are strictly returned as **`null`**.
- **Noise Filtering & Tag Taxonomy (`filterAndCategorizeTags`):** Strips non-musical/popularity tags (`seen live`, `favorites`, `spotify`, `playlist`, numeric tokens, listener counts) and partitions musical descriptors into weighted Jaccard buckets:
  - `moodTags` (`0.45`)
  - `genreTags` (`0.30`)
  - `instrumentationTags` (`0.15`)
  - `eraTags` (`0.10`)
  - Other filtered musical tags (`0.08` soft term)
- **VYBE Anchor-Preserving Re-Ranking (`rankLevel3StayInVibe`):** Combines available terms across `0.40 * anchorTagSim + 0.25 * currentTagSim + 0.20 * providerCrowdMatch + 0.15 * recentTagSim`, minus `0.08` recent-artist overlap penalty and lead-artist diversity spreading. Consequently, VYBE intentionally re-ranks raw Last.fm `track.getSimilar` order when a lower crowd-match candidate has stronger musical mood/genre overlap with the session anchor.
- **Why Go Deeper Is Disabled at Level 3:** Crowd tags and tag overlap provide no continuous directional emotion coordinates or acoustic transition bounds; `evaluateLevel3ModeSupport(..., 'deeper')` rejects with `UNSUPPORTED_PROGRESSION_DIRECTION`.

---

## 5. Non-Comparability & Session Method Stability

- Scores from Level 1 (`vybe_full_acoustic_v1`), Level 2 (`ab_partial_v1` similarity), and Level 3 (metadata tag/crowd overlap) operate on incompatible mathematical spaces and are **never compared, normalized onto one scale, or merged into a single ranked list**.
- Once a listening session establishes `lockedIntelligenceLevel`, [recommendationRouter.service.js](file:///c:/Project/Vybe%20Music/server/src/services/recommendationRouter.service.js) refuses silent cross-level jumps (`fallbackReason: "SESSION_METHOD_LOCKED"`) unless the caller explicitly sets `allowMethodSwitch: true`.
