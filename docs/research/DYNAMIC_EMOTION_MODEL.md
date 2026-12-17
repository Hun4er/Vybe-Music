# Causal Dynamic Emotion Model (2 Hz DEAM Windows)

Module: [emotion_dynamic.py](../../research/src/models/emotion_dynamic.py)

## 1. Strictly Causal Alignment Schema

Uses Phase 5's `aligned_emotion_windows.parquet` (**129,995** causal rows across `1,802` DEAM tracks: `train: 91,283` / `1,261` tracks, `validation: 19,500` / `270` tracks, `test: 19,212` / `271` tracks, zero nulls). No track splits across partitions, and no future frames (`t > t_obs`) or full-track statistics enter any input feature.

Per observation `t`, `build_causal_window_features` forms **27 strictly causal features**: 9 raw `2.0s` causal slice means (`window_rms_db_mean`, `centroid`, `flatness`, `rolloff`, `mfcc_1..5`), their within-track `lag-1` (`t - 0.5s`), and causal first-differences `x(t) - x(t - 0.5s)`.

## 2. Experimental Results & Honest Activation Decision

| Target      | Selected Model     | Val Pooled CCC | Test Pooled RMSE | Test Pooled CCC | Mean Track Pearson | Excerpts CCC | Full Songs CCC | Status                                                         |
| ----------- | ------------------ | -------------: | ---------------: | --------------: | -----------------: | -----------: | -------------: | -------------------------------------------------------------- |
| **Arousal** | `causal_hgb_lag27` |      `0.60621` |        `0.19008` |       `0.70215` |          `0.26949` |    `0.69289` |      `0.73076` | `active_experimental`                                          |
| **Valence** | `causal_hgb_lag27` |      `0.25790` |        `0.22827` |       `0.25156` |          `0.07723` |    `0.31820` |     `-0.01780` | `active_experimental` (low within-song trajectory correlation) |

**Scientific Conclusion:** Short 2-second causal acoustic slices track **arousal dynamics** robustly (`CCC = 0.702`), whereas within-song **valence variation** depends strongly on long-range harmonic structure and lyrics (`mean_trajectory_pearson = 0.077` on held-out DEAM test; `-0.018` on full songs). Both models remain strictly separate experimental research artifacts and are **not** active inside Phase 6 static hybrid scoring.
