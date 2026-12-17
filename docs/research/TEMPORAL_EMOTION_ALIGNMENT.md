# Temporal Audio-Emotion Alignment (DEAM)

Modules: [emotional.py](../../research/src/features/emotional.py), [segmentation.py](../../research/src/features/segmentation.py)

## 1. Alignment Logic

For each valid DEAM 2 Hz row (`time_offset_seconds`, `valence`, `arousal`) in `data/processed/dynamic_annotations.parquet`:

1. **Recording lookup:** Dynamic annotations are grouped by `research_track_id` inside the single-pass extraction of that track (never treating the `129,995` observations as independent tracks).
2. **Causal context slicing:** `build_emotion_aligned_window(t, duration, context_seconds=2.0, causal=True)` selects `[max(0.0, min(t, duration) - 2.0), min(t, duration)]`. Using strictly non-future audio avoids forward target leakage for future real-time prediction models.
3. **Frame-array indexing:** Acoustic summary descriptors (`window_rms_db_mean`, `window_centroid_mean`, `window_flatness_mean`, `window_rolloff_mean`, `window_mfcc_mean_1..5`) are aggregated via `np.searchsorted` on precomputed STFT frames — zero redundant decoding or extra STFT transforms.
4. **Split enforcement:** Every aligned window inherits exact `(recording_group_id, dataset_split)` from its parent track, validated by [validation.py](../../research/src/features/validation.py) (`temporal emotion alignment cross-split mismatch count == 0`).

## 2. Boundary Handling

- Observations before `0.0s` or beyond `duration + 0.5s` are discarded.
- DEAM dynamic series start around `15.0s` for standard `45s` excerpts (`1..2000`) and extend longer for full songs (`2001..2058`); alignment handles variable lengths seamlessly without assuming uniform clip duration.
