# Phase 6 Model Evaluation & Representation Comparison

Modules: [emotion_metrics.py](../../research/src/evaluation/emotion_metrics.py), [model_report.py](../../research/src/reporting/model_report.py)

## 1. Static Model Comparison Summary (DEAM Validation Set, `n = 270`)

| Target      | Model Family                        | `full_212_mixed` CCC | `full_212_deam_scaled` CCC | `pca_32` CCC | `reliable_subset` CCC |
| ----------- | ----------------------------------- | -------------------: | -------------------------: | -----------: | --------------------: |
| **Valence** | `MeanEmotionBaseline`               |            `0.00000` |                  `0.00000` |    `0.00000` |             `0.00000` |
| **Valence** | `Ridge`                             |            `0.69770` |                  `0.70079` |    `0.54771` |                     — |
| **Valence** | `ElasticNet`                        |            `0.67962` |                  `0.68079` |    `0.57712` |                     — |
| **Valence** | `RandomForestRegressor`             |            `0.66443` |                  `0.66435` |    `0.54192` |                     — |
| **Valence** | **`HistGradientBoostingRegressor`** |        **`0.70612`** |              **`0.70612`** |    `0.59699` |                     — |
| **Arousal** | `MeanEmotionBaseline`               |            `0.00000` |                  `0.00000` |    `0.00000` |             `0.00000` |
| **Arousal** | `Ridge`                             |            `0.73559` |                  `0.70856` |    `0.62358` |             `0.70924` |
| **Arousal** | `ElasticNet`                        |            `0.73299` |                  `0.70325` |    `0.62930` |             `0.70343` |
| **Arousal** | `RandomForestRegressor`             |            `0.72205` |                  `0.72167` |    `0.61339` |             `0.72127` |
| **Arousal** | **`HistGradientBoostingRegressor`** |        **`0.76669`** |              **`0.76669`** |    `0.64922` |             `0.76121` |

- **Representation insight:** Non-linear tree boosting (`HistGradientBoostingRegressor`) over all 212 features outperformed linear models and compressed `PCA-32` (`~0.11` higher validation CCC for both valence and arousal), proving PCA variance (`74.91%`) loses non-linear timbral/rhythmic cues important for affect estimation.
- Multi-output `Ridge(alpha=50.0)` validation CCC (`valence 0.69392`, `arousal 0.69878`) closely matched separate single-target linear models.

## 2. Diagnostic Artifacts

Generated in `research/reports/`: `static_actual_vs_predicted.png`, `static_residuals.png`, and `phase6_model_report.md`.
