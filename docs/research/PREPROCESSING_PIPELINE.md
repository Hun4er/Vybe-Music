# Phase 4 Preprocessing Pipeline & Hardware Safety

Implemented in `research/src/` and executed cleanly via `python -m src.cli` inside an isolated CPU-only Python `3.12.10` virtual environment (`research/.venv`).

## Pipeline Stages

1. **Inspect (`cli.py inspect`)**: Audits disk presence, registry statuses, and `psutil` host RAM/CPU/disk headroom before work begins.
2. **Acquire (`acquisition/downloader.py`)**:
   - Protected by `PipelineLock` (`research/data/.pipeline.lock`) so concurrent data-heavy runs cannot starve system memory.
   - Checks `ResourceGuard.check_disk()` prior to network download or extraction.
   - Refuses datasets with `requires_large_download_approval: true` or size > `50 MB` unless `--approve-large-download` is passed.
   - Supports HTTP streaming, `.part` HTTP `Range` pause/resume (preserved in `resume_state.json`), bounded exponential retries, multi-algorithm checksum verification (`sha256:` / `sha1:` / `md5:`), `.extracted_*.done` idempotent skip markers, `--dry-run`, and Zip-Slip-proof archive extraction (`is_relative_to()` + symlink blocking + ZIP CRC checks).
3. **Incremental Preprocess (`preprocessing/metadata.py`)**:
   - Streams adapter rows one batch at a time (`--batch-size`, default `100`, `--limit` supporting staged milestones `100 -> 500 -> 1,000 -> 2,000 -> 4,000 -> complete`).
   - Writes `tracks.jsonl`, `annotations.jsonl`, `rejected.jsonl`, and `checkpoint.json` per committed batch so interrupted runs resume cleanly (`--resume` skips already-processed `source_track_id`s; proven on DEAM at `1,300` tracks and FMA Small across `6` progressive milestones).
   - Enforces `guard.check_memory()` (`<= 4.0 GB` process-tree RSS, `>= 2.0 GB` available RAM), `guard.check_disk()` (`>= 5.0 GB` free headroom), and numerical library thread caps (`OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `OPENBLAS_NUM_THREADS=1`).
   - Preserves Hindi/Devanagari/non-Latin scripts via Unicode `NFC` normalization while keeping `title_raw` / `artists_raw` intact.
4. **Audio Validation (`preprocessing/audio.py`)**:
   - Decodes one audio file at a time via streaming `soundfile.SoundFile` blocks (`float32` blocks -> `rms_energy`, `clipping_ratio`, `duration_seconds`, `sample_rate`, `channels`, SHA-256). Original audio files remain untouched and offline.
5. **Deduplication & Identity Grouping (`identity/dedup.py`)**:
   - Exact dedup by `(dataset_id, source_track_id)` and `audio_checksum`.
   - Candidate grouping by normalized base title + overlapping artist + duration `±3.0s`, classifying `remaster` / `live` / `remix` / `cover` / `same_recording`. Title-only collisions without artist/duration agreement are never merged and are logged to `data/manifests/uncertain_matches.csv` (`12` flagged cross-dataset title pairs).
6. **Track-Weighted Leakage-Safe Splitting (`splitting/splitter.py`)**:
   - Respects verified single-split official benchmarks when `prefer_official_split` is enabled (`fma_small` `80/10/10` official splits, `mtg_jamendo_moodtheme` `split-0`).
   - For datasets without an official benchmark split (`deam`, `local_cc0_audio`), assigns `recording_group_id` buckets using deterministic **track-weighted greedy allocation** toward `70 / 15 / 15` (`--seed 42`, yielding `deam`: `1,261 / 270 / 271`).
   - Verifies both recording-group uniqueness (`leaked_recording_groups == 0`) and temporal annotation alignment (`orphan_dynamic_annotations == 0`, `temporal_cross_split_leakage == 0`) via `leakage_validation_report.json`.
   - Exports `data/processed/phase5_feature_inputs.parquet` and `data/manifests/phase5_feature_input_contract.json`.
7. **EDA & Manifests (`reporting/eda.py`)**:
   - Streams `canonical_tracks.parquet` and `dynamic_annotations.parquet` metadata to generate `reports/eda_summary.json`, `reports/eda_report.md`, and 5 dark-themed PNG charts (`duration_distribution.png`, `mood_distribution.png`, `dataset_distribution.png`, `split_distribution.png`, `valence_arousal_scatter.png`), separating real music audio (`9,796`), local CC0 WAVs (`4`), and metadata-only records (`100`).
