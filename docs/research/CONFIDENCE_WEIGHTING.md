# Confidence-Aware Feature Weighting

Module: [confidence_weighting.py](../../research/src/recommendation/confidence_weighting.py)

## 1. Why Individual Feature Uncertainty Overrides Coarse `valid` Status

Stage A auditing revealed **627 recordings marked `processing_status == "valid"`** still carry **`estimated_key_confidence < 0.25`** (`626` `low_key_confidence` + `1` `excessive_clipping|low_key_confidence`), alongside `1,160` recordings marked `partial` for `unreliable_rhythm_weak_percussion`. Trusting `valid` vs `partial` alone would fail to discount low-confidence harmony or clipping!

## 2. Pairwise Weight Renormalization & Coverage Floor

| Condition in Seed or Candidate Flag / Metadata | Group Adjustment                                  | Quality Warning Emitted                           |
| ---------------------------------------------- | ------------------------------------------------- | ------------------------------------------------- |
| `unreliable_rhythm_weak_percussion`            | `rhythm` reliability × `0.20` (marked suppressed) | `rhythm_confidence_reduced_weak_percussion`       |
| `near_silent_audio` or `excessive_clipping`    | `dynamics` × `0.50`, `temporal` × `0.75`          | `dynamics_confidence_reduced_clipping_or_silence` |
| `min(key_conf_seed, key_conf_cand) < 0.25`     | `harmonic` × `0.75` (key component discounted)    | `harmonic_key_confidence_below_threshold`         |

Active group weights renormalize dynamically to sum to `1.0`, while `reliable_feature_coverage = sum(base_w * rel) / sum(base_w)` preserves honest evidence strength so low-coverage pairs cannot score artificially high (`min_reliable_coverage: 0.40`).
