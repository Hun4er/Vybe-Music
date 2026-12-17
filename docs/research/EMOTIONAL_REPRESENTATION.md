# Emotional Representation & Mood Limitations

Module: [emotional.py](../../research/src/features/emotional.py)

## 1. Strict Namespace Separation

VYBE isolates emotional data across distinct namespaces:

- **`human_annotations`:** Calibrated static (`[1, 9] -> [-1, 1]`) and dynamic `2 Hz` valence/arousal labels strictly from **DEAM**.
- **Acoustic measurements:** Physical RMS, spectral flux, tempo, chroma (`acoustic_features.parquet`) — never treated as emotion labels.
- **Metadata editorial mood tags:** Confined to MTG-Jamendo metadata (`100` rows without audio) and `4` local test WAVs.
- **Future model predictions:** Do **not** exist yet in Phase 5.

All FMA Small tracks (`7,994`) keep `static_valence = null`, `static_arousal = null`, `has_static_emotion = false`, and `annotation_namespace = "unavailable"`. Pandas `NaN` values are explicitly sanitized (`pd.notna` + `np.isfinite`) so missing FMA annotations can never be misclassified as present.

## 2. Dynamic Emotion Trajectory Descriptors (DEAM)

From validated DEAM 2 Hz series sorted by `time_offset_seconds`:

- `va_mean_valence`, `va_mean_arousal`, `va_std_valence`, `va_std_arousal`
- `va_slope_valence`, `va_slope_arousal` (ordinary least squares slope over time)
- `va_range_valence`, `va_range_arousal` (`max - min`)
- `va_start_valence`, `va_start_arousal`, `va_end_valence`, `va_end_arousal` (edge window averages)
- `va_path_length`: Cumulative Euclidean distance moved in `(valence, arousal)` space
- `va_stability`: `1 / (1 + 10 * mean_step_distance)` (bounded `[0, 1]`)
- `va_significant_shifts`: Count of steps with vector jump `>= 0.05`

High `va_path_length` simply quantifies emotional movement; it is not assumed to correlate with higher listener enjoyment.

## 3. Mood Taxonomy Boundary

Because the corpus holds **zero real music audio tracks with VYBE mood tags**, Phase 5 performs no supervised mood classifier training and does not map `(valence, arousal)` quadrants into synthetic discrete mood labels.
