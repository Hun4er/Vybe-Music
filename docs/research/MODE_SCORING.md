# Mode Scoring & Confidence Weighting

**Modules:** [stay_in_vibe.py](../../research/src/recommendation/modes/stay_in_vibe.py), [go_deeper.py](../../research/src/recommendation/modes/go_deeper.py), [fallback.py](../../research/src/recommendation/sequencing/fallback.py)

## 1. Mode Weight Vectors

| Component                             |           Stay in the Vibe | Go Deeper | Role                                                 |
| ------------------------------------- | -------------------------: | --------: | ---------------------------------------------------- |
| Anchor Emotion Compatibility          | `0.30` _(boostable +0.20)_ |    `0.15` | Prevents cumulative drift from original seed         |
| Progression Target Compatibility      |                          — |    `0.30` | Pulls smoothly toward bounded target `T_next`        |
| Current Track Acoustic Compatibility  |                     `0.25` |    `0.25` | Ensures timbral/harmonic/rhythmic continuity         |
| Current Track Emotional Compatibility |                     `0.20` |         — | Prevents large single-step mood swings (`<= 0.35`)   |
| Directional Transition Compatibility  |                     `0.15` |    `0.20` | Matches closing 10s -> candidate opening 10s         |
| Recent Context Centroid Compatibility |                     `0.10` |    `0.10` | Blends rolling 5-track acoustic & emotional centroid |

All active weights are renormalized per pair by `reliable_feature_coverage` and `emotional_reliability` so missing predictions or weak-percussion/low-key flags never artificially inflate compatibility scores.

## 2. 4-Level Fallback Hierarchy (`assess_mode_fallback`)

1. **`LEVEL_1_PREFERRED`:** Reliable acoustic + emotional evidence within preferred/soft boundaries, `len == top_k`.
2. **`LEVEL_2_REDUCED_CONFIDENCE`:** Low key/rhythm confidence or OOD emotional tier detected; weights shift proportionally toward reliable acoustic groups.
3. **`LEVEL_3_ACOUSTIC_CONTINUITY`:** Anchor/target emotional reliability `< 0.50` or unavailable; disables emotional progression targeting (`emotional_weights = 0.0`) and preserves acoustic + transition flow.
4. **`LEVEL_4_LIMITED_CANDIDATES`:** Candidate exhaustion inside hard emotional/musical guardrails (`0 < len < top_k` or `0`); explicitly returns limited/empty list rather than filling with random songs.
