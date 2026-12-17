# Feature Normalization & Leakage Prevention

Module: [normalization.py](../../research/src/features/normalization.py)

## 1. Transformation Rules

1. **Deterministic feature ordering:** Alphabetically sorted 212 pure acoustic/rhythmic/spectral/harmonic/temporal numeric columns (`NON_FEATURE_COLUMNS`, `va_*`, `static_*`, `target_*` strictly excluded).
2. **Training-split-only fitting:** Both `log1p` scaling selection and per-feature `(mean, std)` are fitted **strictly** on rows where `dataset_split == "train"` and `dataset_id != "local_cc0_audio"` (or synthetic split fallback only inside isolated unit tests). Validation and test rows are transformed using frozen training parameters (`normalization_params.json`).
3. **Skewed positive transforms:** Non-negative magnitude/energy prefixes (`rms_`, `spectral_centroid_`, `spectral_bandwidth_`, `spectral_flux_`, `onset_strength_`, `zero_crossing_`) receive `log1p(x)` prior to standard scaling.
4. **Zero-variance & non-finite safety:** Features with training `std < 1e-9` (e.g., `is_stereo_input` if an extracted cohort is uniform mono/stereo) are logged in `constant_columns` and assigned `safe_std = 1.0` so centering never yields `NaN` / division-by-zero. Any `NaN` or `Inf` in valid rows aborts normalization loudly.
5. **Raw preservation:** `acoustic_features.parquet` preserves raw unscaled physical units; `normalized_features.parquet` stores scaled z-scores independently.
