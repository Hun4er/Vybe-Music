# Unified Feature Schema (`feature_schema_version: 1.0.0`)

Enforced by [normalization.py](../../research/src/features/normalization.py), [validation.py](../../research/src/features/validation.py), and [pipeline.py](../../research/src/features/pipeline.py).

## 1. Acoustic Table (`acoustic_features.parquet`)

| Metadata / Identity Column                                                               | Type               | Purpose                                                     |
| ---------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------- |
| `research_track_id`, `recording_group_id`                                                | `string`           | Provider-independent track & leakage group keys             |
| `dataset_id`, `dataset_version`, `source_track_id`                                       | `string`           | Upstream dataset provenance                                 |
| `audio_checksum`, `audio_duration`                                                       | `string` / `float` | Source file SHA-256 & decoded duration (s)                  |
| `original_sample_rate`, `analysis_sample_rate`, `channel_count`                          | `int`              | Source format + standardized `22050` Hz analysis rate       |
| `dataset_split`                                                                          | `string`           | Preserved Phase 4 split (`train \| validation \| test`)     |
| `feature_schema_version`, `extraction_pipeline_version`, `extraction_configuration_hash` | `string`           | Reproducibility stamps & config cache invalidation key      |
| `processing_status`, `feature_quality_flags`                                             | `string`           | `valid \| partial \| failed` + pipe-delimited quality flags |
| `extraction_duration_seconds`, `created_at`                                              | `float` / `string` | Per-recording runtime and UTC timestamp                     |

Followed by **212 deterministically sorted numeric feature columns** across dynamics (`21`), spectral/timbral (`120`), harmonic (`44`), rhythmic (`10`), and temporal summary (`17`) descriptors.

- **Missing/Failed Rule:** Failed extractions remain strictly `null` (`None`) across all 212 numeric columns — automated validation fails if any failed row contains silent `0.0` fills.

## 2. Linked Artifact Tables

| Artifact Path                                             | Key                                 | Purpose                                                                          |
| --------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------- |
| `data/features/acoustic/normalized_features.parquet`      | `research_track_id`                 | Log1p + training-fitted z-scored 212-dim matrix (no emotion targets)             |
| `data/features/temporal/temporal_windows.parquet`         | `(research_track_id, window_index)` | Compact 5s/2.5s window RMS, centroid, flatness, flux, chroma entropy             |
| `data/features/transitions/transition_features.parquet`   | `research_track_id`                 | Opening & closing boundary acoustic vectors + `boundary_status`                  |
| `data/features/emotional/emotional_trajectories.parquet`  | `research_track_id`                 | Static & dynamic DEAM human affect trajectories (`human_annotations`)            |
| `data/features/emotional/aligned_emotion_windows.parquet` | `annotation_id`                     | DEAM 2 Hz emotion targets paired with causal 2s acoustic slices                  |
| `data/features/embeddings/baseline_pca_v1.parquet`        | `research_track_id`                 | Training-fitted `PCA(32)` engineered-feature baseline                            |
| `data/features/unified/phase6_feature_inputs.parquet`     | `research_track_id`                 | Unified Phase 6 contract joining raw, `norm_*`, trajectory, boundary, & PCA cols |
