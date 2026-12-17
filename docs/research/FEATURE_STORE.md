# Local Feature Store & Checkpointing Architecture

Modules: [feature_store.py](../../research/src/storage/feature_store.py), [feature_manifest.py](../../research/src/storage/feature_manifest.py)

## 1. Directory Layout (`research/data/features/`, `.gitignore`-excluded)

```text
research/data/features/
├── acoustic/
│   ├── acoustic_features.parquet        # Raw 212-dim physical features + provenance
│   └── normalized_features.parquet      # Train-fitted standardized matrix
├── emotional/
│   ├── emotional_trajectories.parquet   # DEAM static & trajectory stats (non-DEAM null)
│   └── aligned_emotion_windows.parquet  # DEAM 2 Hz causal audio-emotion windows
├── temporal/
│   └── temporal_windows.parquet         # 5s / 2.5s window-level descriptors
├── transitions/
│   └── transition_features.parquet      # Opening / closing boundary descriptors
├── embeddings/
│   └── baseline_pca_v1.parquet          # Train-fitted 32-dim PCA engineered baseline
├── unified/
│   └── phase6_feature_inputs.parquet    # Unified downstream Phase 6 contract table
└── manifests/
    ├── feature_checkpoint.json          # Per-track completion + config_hash invalidation
    ├── normalization_params.json        # Frozen train means, stds, log1p, constant cols
    ├── pca_params.json                  # PCA variance ratios & model version
    ├── feature_validation_report.json   # Automated QA check outputs
    ├── latest_features_*_manifest.json  # Reproducibility checksums & psutil resource stats
    └── phase6_feature_input_contract.json
```

## 2. Atomicity & Cache Invalidation

- **Batch checkpointing:** During `features extract`, rows flush cleanly to JSONL shards every batch (`--batch-size`, dynamically halved by `ResourceGuard` if available RAM tightens), followed by atomic `os.replace` writes to `feature_checkpoint.json` storing `{research_track_id: audio_checksum}`.
- **Config/file-aware invalidation:** Changing `features.yaml` modifies `extraction_configuration_hash`; `FeatureStore.load_checkpoint` automatically clears stale shards when the configuration hash differs, while `--resume` safely skips tracks whose `audio_checksum` matches.
- **No MongoDB bloat:** Audio vectors, spectrograms, and Parquet matrices remain offline under `research/data/features/` and never enter MongoDB `Track` documents.
