# Core Hybrid Recommendation Engine (Phase 6 Implemented)

**Status:** Offline Python research recommendation engine **IMPLEMENTED & VERIFIED** (`recommendation_engine_version: 0.6.0`). Browser/Node REST serving integration (`Stay in the Vibe` / `Go Deeper` modes) remains separated for Phases 7–8.

## Implemented Architecture (`research/src/recommendation/`)

1. **Feature Repository (`feature_repository.py`):** Loads `2,802` real music tracks, `212` normalized acoustic descriptors, `32-dim` PCA baseline, opening/closing transition vectors, static emotion predictions, and DEAM human ground truth once in `~327 ms` (zero audio decoding during inference).
2. **Confidence-Weighted 5-Group Acoustic Similarity (`confidence_weighting.py`, `acoustic_similarity.py`):** Combines Spectral/Timbral (`0.30`), Dynamics (`0.20`), Harmonic (`0.20` with circular pitch-class circle-of-fifths distance), Rhythm (`0.15` with half/double-time BPM matching), and Temporal Evolution (`0.15`). Discounts weak percussion, clipping, near-silence, and low key confidence (`< 0.25`) individually per pair.
3. **Emotional Similarity (`emotional_similarity.py`):** Computes weighted V/A Euclidean distance (`exp(-d / 0.75)`) over DEAM-trained `HistGradientBoostingRegressor` predictions (`Valence CCC = 0.75160`, `Arousal CCC = 0.77103`), discounting OOD/low-tier tracks and triggering acoustic fallback when unavailable.
4. **Directional Transition Compatibility (`transition_compatibility.py`):** Evaluates `seed.closing_10s` against `candidate.opening_10s` cleanly distinguishing `true_boundary_pair` (`56` DEAM full songs) from `excerpt_boundary_pair` (`2,746` clips).
5. **Hybrid Scoring, Candidate Retrieval & Explainability (`hybrid_scoring.py`, `explanations.py`, `engine.py`):** Blends `Acoustic (0.45) + Emotional (0.40) + Transition (0.15)` in **`31.86 ms` mean warm latency** across all `2,801` candidates (`21.66 ms` pooled), returning deterministic `explanation_codes`, `UnsupportedSeedResponse` errors for unmapped seeds, and exporting `phase7_recommendation_contract.json`. See [PHASE_7_READINESS.md](PHASE_7_READINESS.md).
