# Phase 5 Feature Extraction Benchmarks & Runtime Results

**Hardware Context (`psutil`, Windows 16 GB CPU-Only Host):**

- Logical CPUs: `12` | Physical RAM: `15.25 GB` | CPU Workers: `1` (numerical thread caps `= 1`)
- Remaining Free Disk After Phase 5 Completion: **`184.46 GiB`** (`research/data/features/` total: **`163.91 MiB`**)

## 1. Stage A — Pipeline Verification (4 CC0 WAVs + 4 Real DEAM MP3s)

| Cohort                                 |           Valid / Partial | Failed | Feature Dims | Aligned Emotion Rows | Elapsed (s) | Peak RSS (MB) |
| -------------------------------------- | ------------------------: | -----: | -----------: | -------------------: | ----------: | ------------: |
| `local_cc0_audio` (`4` synthetic WAVs) | 4 (`partial` weak rhythm) |      0 |          212 |                    0 |       9.163 |        364.43 |
| `deam` (`4` real MP3s, resumed)        |               4 (`valid`) |      0 |          212 |                  240 |      18.875 |        365.38 |

## 2. Stage B — 100-Recording Stratified Benchmark (`30 DEAM + 70 FMA Small`)

| Metric                                                         |                                                           Measured Value |
| -------------------------------------------------------------- | -----------------------------------------------------------------------: |
| Cohort size                                                    | **100** (`66` clean valid, `34` partial weak-percussion/key; `0` failed) |
| Total audio duration                                           |                                                          **18,543.32 s** |
| Total benchmark wall time (`1` worker)                         |                                               **275.732 s** (`4.60 min`) |
| Decode (`soundfile` + `soxr`)                                  |                                                    **14.255 s** (`5.2%`) |
| Acoustic DSP (`STFT/HPSS/spectral/rhythm`)                     |                                                  **252.760 s** (`91.7%`) |
| Temporal window slicing                                        |                                                   **0.195 s** (`< 0.1%`) |
| Transition & emotion alignment                                 |                                                     **6.071 s** (`2.2%`) |
| Mean / Median / P95 per track                                  |                               **2.7328 s** / **2.3615 s** / **3.5336 s** |
| Peak process-tree RSS / Min Avail RAM                          |                                              **369.81 MB** / **4.45 GB** |
| Linear projection for DEAM (`1,802` tracks, `1` worker)        |                                             **~82.08 min (~1.37 hours)** |
| Linear projection for full corpus (`9,796` tracks, `1` worker) |                          **~446.18 min (~7.44 hours)** / **~425.36 MiB** |

## 3. Stage C — Owner-Approved Cumulative Progressive Extraction (`2,802` Real Tracks)

Following Stage B runtime projections, the owner approved extracting **full DEAM (`1,802`) + `1,000` FMA Small** (`2,802` real music recordings total, keeping Approach A PCA-32 active and deferring heavy PyTorch/TensorFlow models and remaining `6,994` FMA Small tracks):

| Cumulative Milestone                                 | Newly Processed | Total In Store | Failed | Mean / Median / P95 (s)                                          | Elapsed (s) | Peak RSS (MB) | Avail RAM (GB) |
| ---------------------------------------------------- | --------------: | -------------: | -----: | ---------------------------------------------------------------- | ----------: | ------------: | -------------: |
| Stage B (`30 DEAM + 70 FMA`)                         |             100 |            100 |      0 | `2.733 / 2.362 / 3.534`                                          |     275.732 |        369.81 |           4.45 |
| Stage C1 (`DEAM 500`, resumed from 30)               |             470 |            570 |      0 | `3.503 / 3.478 / 3.717`                                          |   1,657.179 |        370.51 |           4.27 |
| Stage C2 (`DEAM 1,000`, resumed from 500)            |             500 |          1,070 |      0 | `3.673 / 3.591 / 4.048`                                          |   1,848.998 |        369.63 |           4.44 |
| Stage C3 (`DEAM 1,802`, resumed + clean pause/flush) |             802 |          1,872 |      0 | — (incl. 58 full songs; resumed via `pause_recovery_state.json`) |           — |        532.40 |           3.98 |
| Stage C4a (`FMA Small 500`, resumed from 70)         |             430 |          2,302 |      0 | `2.376 / 2.355 / 2.652`                                          |   1,034.368 |        365.95 |           5.77 |
| Stage C4b (`FMA Small 1,000`, resumed from 500)      |             500 |      **2,802** |  **0** | `2.328 / 2.317 / 2.459`                                          |   1,177.229 |        368.80 |           6.25 |

- Shutdown recovery verified mid-Stage C3: `pause_recovery_state.json` recorded exact hash-matched completion (`1,872` tracks, `129,995` aligned emotion rows, `36,739` temporal windows, `0` failed) and resumed cleanly across `C4a` + `C4b` without reprocessing DEAM or the initial `70` FMA tracks.

## 4. Final Stage D Storage Breakdown (`research/data/features/`)

| Subdirectory               |    Size (Bytes) | Size (MiB) | Contents                                                       |
| -------------------------- | --------------: | ---------: | -------------------------------------------------------------- |
| `acoustic/`                |      36,248,524 |      34.57 | Raw 212-dim + train-normalized Parquet & recovery JSONL        |
| `emotional/`               |     100,841,166 |      96.17 | `2,802` trajectory rows + `129,995` causal aligned 2 Hz rows   |
| `temporal/`                |      13,944,180 |      13.30 | `47,365` sliding 5s / 2.5s window summaries                    |
| `transitions/`             |       8,908,702 |       8.50 | `2,802` opening / closing transition boundary vectors          |
| `embeddings/`              |         574,834 |       0.55 | `2,802` train-fitted `engineered_pca_v1` (32-dim) vectors      |
| `unified/`                 |      11,073,050 |      10.56 | `phase6_feature_inputs.parquet` (`2,802` rows × `492` cols)    |
| `manifests/`               |         281,788 |       0.27 | Checkpoints, scaler/PCA params, validation & Phase 6 contracts |
| **Total `data/features/`** | **171,872,244** | **163.91** | Strictly `.gitignore`-excluded                                 |
