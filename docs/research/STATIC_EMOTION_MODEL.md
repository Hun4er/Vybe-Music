# Static Emotion Prediction Models (Valence & Arousal)

Modules: [emotion_static.py](../../research/src/models/emotion_static.py), [baselines.py](../../research/src/models/baselines.py), [uncertainty.py](../../research/src/models/uncertainty.py), [prediction.py](../../research/src/models/prediction.py)  
Config: [emotion_models.yaml](../../research/configs/emotion_models.yaml)

## 1. Objective & Strict Leak-Free Protocol

Predict continuous static **Valence** (pleasantness, `[-1, 1]`) and **Arousal** (activation, `[-1, 1]`) from physical audio features using the **1,802 DEAM** human-annotated recordings:

- **Train:** `1,261` recordings (fits scalers, OOD monitors, and regressors).
- **Validation:** `270` recordings (solely used to compare 160 experiments and select best models/representations via Lin's CCC with RMSE tie-breaker).
- **Held-out Test:** `271` recordings (evaluated once after selection with 500-resample recording bootstrap 95% confidence intervals).

## 2. Evaluated Baselines & Feature Representations

- **Baselines:** Mean predictor (`MeanEmotionBaseline`), `Ridge` (`alpha ∈ {0.1, 1, 10, 50, 100, 500}`), `ElasticNet`, `RandomForestRegressor` (`max_depth ∈ {8, 14}`), `HistGradientBoostingRegressor` (`max_iter=120, max_depth ∈ {4, 6}`), plus multi-output `Ridge` validation reference.
- **Representations:** `full_212_mixed` (Phase 5 scaler), `full_212_deam_scaled` (scaler fitted strictly on `1,261` DEAM train rows), `pca_32` (`engineered_pca_v1`), and `reliable_subset` (drops 9 key/tempo instability columns).

## 3. Winning Models & Held-Out Test Results

Both targets selected **`HistGradientBoostingRegressor` (`hgb_d6_iter120`, `full_212_mixed`)**:

| Target      |    Test MAE |   Test RMSE |     Test R² | Test Pearson r |                Test CCC (95% CI) | Mean Baseline RMSE |
| ----------- | ----------: | ----------: | ----------: | -------------: | -------------------------------: | -----------------: |
| **Valence** | **0.14715** | **0.18200** | **0.61059** |    **0.78249** | **0.75160** `[0.70191, 0.79522]` |            0.29169 |
| **Arousal** | **0.14852** | **0.18740** | **0.62574** |    **0.79219** | **0.77103** `[0.72935, 0.81266]` |            0.30656 |

- Zero out-of-range predictions occurred even before `[-1, 1]` clipping.
- **FMA Inference Provenance:** All `1,000` FMA Small recordings received `predicted_valence` / `predicted_arousal` with `human_valence = null` / `human_arousal = null` preserved verbatim, plus `ood_warning = true` on `131` FMA tracks (`13.1%`) exceeding the training 95th-percentile RMS z-distance threshold (`1.45986`).
