# Phase 4 Verification & Test Report

**Final Phase 4 Status:** **COMPLETE** (with owner-approved scope deferral of `saraga_hindustani` until cross-cultural evaluation).

## 1. Workspace & Host Audit Summary

- **Existing MERN State:** React 19 / Vite 8 client + Express 5 / Mongoose 9 API operational with YouTube Data API v3 search, decoupled HTML5 `audioEngine.js` + YouTube IFrame `videoEngine.js`, unmodified MongoDB `Track` schema, 125 Vitest tests passing, 0 lint errors, production Vite build succeeding.
- **Host Environment Verified:** Windows host with **15.25 GB physical RAM** (`16,369,967,104` bytes reported via WMI), **12 logical CPU cores**, **203.26 GiB** free disk pre-download (**185.14 GiB** remaining after Phase 4 completion), Python **3.12.10** isolated in `research/.venv`.
- **Hardware Safety Guards Enforced:** `4.0 GB` max process-tree RSS (`psutil`), `2.0 GB` min available RAM floor, `5.0 GB` min free disk headroom, `OMP_NUM_THREADS=1` / `MKL_NUM_THREADS=1`, max 2 workers (`1` default), single-file `soundfile` decoding, chunked `dynamic_annotations.parquet` merge, and `PipelineLock` (`research/data/.pipeline.lock`).
- **Deferred External Playback Issue:** Scalable third-party independent audio streaming (Jamendo/Audius API) remains deferred until after core app development.

## 2. Dataset Acquisition, Progressive Processing & Validation Results

### 2.1 DEAM (`deam`, v2017, CC BY-NC) — **COMPLETED & AUDITED**

- **Official Archives Verified:** `DEAM_Annotations.zip` (`4,735,283` B, sha256 `809b0feb...`), `metadata.zip` (`344,760` B, sha256 `3d1d5ab4...`), `DEAM_audio.zip` (`1,343,203,527` B, sha256 `e2814325...`); total downloaded `1,348,283,570` B (`2.563 GiB` on disk with extracted audio).
- **Checkpoint Recovery Verified:** Resumed cleanly from `1,300`-track checkpoint; final resume run elapsed `103.723s` with **peak process-tree RSS `171.29 MB`**.
- **DEAM Integrity Audit:** `1,802` valid audio tracks (`0` rejected, `0` duplicates, `0` missing audio files), `1,802` static human valence/arousal pairs normalized `[1, 9] -> [-1, 1]` with `*_raw` preserved verbatim, and **`129,995`** validated 2 Hz dynamic emotion rows across all `1,802` tracks (`1,744` 45s clips × 60 rows + `58` full songs `2001–2058`), `0` orphan rows, `0` timestamp/range defects.

### 2.2 FMA Small (`fma_small`, v1.0, per-track CC) — **COMPLETED & VALIDATED**

- **Official Archives Verified:** `fma_metadata.zip` (`358,412,441` B, sha1 `f0df49ff...` / sha256 `d9527a52...`) + `fma_small.zip` (`7,679,594,875` B, sha1 `ade154f7...` / sha256 `f923bbef...`); total downloaded `8,038,007,316` B (`16.278 GiB` on disk with extracted MP3 tree).
- **Cumulative Progressive Preprocessing (`--workers 1 --batch-size 100 --resume`):**

| Cumulative Milestone   | Valid Audio | Rejected | Elapsed (s) | Peak RSS (MB) | Available RAM (GB) | Free Disk (GB) |
| ---------------------- | ----------: | -------: | ----------: | ------------: | -----------------: | -------------: |
| 100 tracks             |         100 |        0 |      14.288 |        121.39 |               3.84 |         185.44 |
| 500 tracks             |         500 |        0 |      57.124 |        121.11 |               3.91 |         185.67 |
| 1,000 tracks           |       1,000 |        0 |      66.146 |        122.68 |               3.95 |         185.90 |
| 2,000 tracks           |       2,000 |        0 |      94.987 |        123.46 |               4.47 |         185.89 |
| 4,000 tracks           |       4,000 |        0 |     250.419 |        124.05 |               4.02 |         185.99 |
| **Complete (`8,000`)** |   **7,994** |    **6** | **360.033** |    **125.61** |           **4.27** |     **185.94** |

- **Rejected Upstream FMA Tracks (`6` × `INVALID_OR_CORRUPT_AUDIO`):** `98565` (decode failure), `98567` (`0.54s < 1.0s` minimum), `98569` (decode failure), `99134` (missing MP3), `108925` (missing MP3), `133297` (missing MP3). `valence` / `arousal` remain `null` across all `7,994` tracks.

### 2.3 MTG-Jamendo Metadata Pilot & Local CC0 Audio — **COMPLETED**

- `mtg_jamendo_moodtheme`: 5 official TSVs (`11,463,061` B / `10.93 MiB`), **`100`** metadata-only records (`audio_available: false`, full MP3 archive deferred), benchmark `2.707s` / `116.96 MB` peak RSS.
- `local_cc0_audio`: **`4`** local synthetic CC0 WAVs (`2.5` MB) validated via `soundfile`.

### 2.4 Saraga Hindustani (`saraga_hindustani`, v1.5, Zenodo `4301737`) — **DEFERRED (OWNER-APPROVED)**

- Download paused cleanly on owner scope approval due to slow Zenodo upstream transfer (~0.75 MB/s).
- **Preserved on disk:** `research/data/raw/saraga_hindustani/saraga1.5_hindustani.zip.part` (**`801,112,064` bytes** / `764.00 MiB`, `19.50%` of `4,109,172,493` B) + `resume_state.json`. Ready for HTTP `Range` resumption during future cross-cultural evaluation.

## 3. Unified Corpus Integration, Split Root-Cause Fix & Leakage Validation

- **Merged Totals (`research/data/processed/canonical_tracks.parquet`):** `9,906` seen -> **`9,900` valid records**, **`6` rejected**, **`0` exact duplicates**, **`12` ambiguous title matches flagged** in `uncertain_matches.csv` (`kept_separate_manual_review`), **`9,900` unique `recording_group_id`s**.
- **Real Music vs Test Audio vs Metadata Breakdown (`9,900` total):**
  - Real music audio recordings (`mp3`): **`9,796`** (`1,802` DEAM + `7,994` FMA Small; sample rates `44100 Hz`: `9,347`, `48000 Hz`: `431`, `22050 Hz`: `21`, `16000 Hz`: `1` including 4 CC0 22050/44100 WAVs)
  - Local CC0 test audio (`wav`): **`4`**
  - Metadata-only records (`audio_available: false`): **`100`**
- **Root-Cause Investigation of Earlier `47 / 17 / 40` Pilot Split:**
  1. The pilot dataset had `100` MTG-Jamendo rows carrying official `split-0` memberships (`45 / 16 / 39`) preserved by `prefer_official_split=True`, plus only `4` flexible CC0 tracks (`2 / 1 / 1`).
  2. `splitter.py` originally allocated flexible recording groups by _group count_ rather than _track count_. It was refactored to deterministic **track-weighted greedy deficit allocation** targeting `70/15/15` while continuing to respect verified single-split official benchmarks (`fma_small` `80/10/10`, `mtg_jamendo_moodtheme` `split-0`).

| Dataset                 | Official Benchmark Split Preserved | Ratio-Assigned (70/15/15) |     Train | Validation |      Test |     Total |
| ----------------------- | ---------------------------------: | ------------------------: | --------: | ---------: | --------: | --------: |
| `deam`                  |                                  0 |                     1,802 | **1,261** |    **270** |   **271** | **1,802** |
| `fma_small`             |       7,994 (`fma_small` official) |                         0 | **6,394** |    **800** |   **800** | **7,994** |
| `mtg_jamendo_moodtheme` |           100 (`split-0` official) |                         0 |    **45** |     **16** |    **39** |   **100** |
| `local_cc0_audio`       |                                  0 |                         4 |     **3** |      **1** |     **0** |     **4** |
| **Combined Corpus**     |                          **8,094** |                 **1,806** | **7,703** |  **1,087** | **1,110** | **9,900** |

- **Leakage Validation (`leakage_validation_report.json`):** `passed: true`, `leaked_recording_groups: 0`, `dynamic_annotations_checked: 129,995`, `tracks_with_dynamic_annotations: 1,802`, `orphan_dynamic_annotations: 0`, **`temporal_cross_split_leakage: 0`**.

## 4. Python & MERN Automated Test Results

### 4.1 Python Research Suite (`research\.venv\Scripts\python.exe -m pytest -v`)

- **Result:** **13 passed, 0 failed** (`5.16s`) across all 6 test files:
  - `test_registry_and_config.py` (2), `test_acquisition.py` (3), `test_adapters_and_preprocessing.py` (3), `test_audio_validation.py` (1), `test_identity_and_splitting.py` (2), `test_cli_and_reproducibility.py` (2 — including `test_split_preserves_dynamic_annotation_alignment`).

### 4.2 MERN Application Regression Suite

| Command                    | Scope                                                                                   | Result                    |
| -------------------------- | --------------------------------------------------------------------------------------- | ------------------------- |
| `npm.cmd run lint`         | Client + server JS/JSX ESLint (0 errors/warnings)                                       | **PASS**                  |
| `npm.cmd run format:check` | Prettier code style verification                                                        | **PASS**                  |
| `npm.cmd run test`         | Vitest suite (13 files: API/auth/YouTube/DB + UI/audio-first player)                    | **PASS (125 / 125)**      |
| `npm.cmd run build`        | Production Vite client bundle (`client/dist`)                                           | **PASS**                  |
| `npm.cmd run test:visual`  | Responsive Home/Session checks & keyboard accessibility                                 | **PASS (7 / 7, 27.9s)**   |
| `npm.cmd run test:e2e`     | Phase 2 isolated replica-set auth, library, playlist & session E2E                      | **PASS (9 / 9, 1.0m)**    |
| `npm.cmd run test:phase3`  | Audio-first continuity + YouTube Search/Queue + 10 viewports (`1920x1080` to `320x568`) | **PASS (13 / 13, 59.2s)** |

## 5. Phase 4 Acceptance Criteria Checklist

| Criterion                                        | Status                        | Evidence / Notes                                                                                 |
| ------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| 1. Existing MERN architecture & host audited     | **PASS**                      | Verified MERN tests, RAM (`15.25 GB`), CPU (`12`), Python `3.12.10`                              |
| 2. 11 dataset candidates researched & documented | **PASS**                      | `docs/research/DATASET_RESEARCH.md`                                                              |
| 3. Licenses & usage constraints verified         | **PASS**                      | `docs/research/DATASET_LICENSES.md` + `datasets.yaml`                                            |
| 4. DEAM validated & audited                      | **PASS**                      | `1,802` audio + `129,995` dynamic rows + checkpoint recovery (`1,300` -> `1,802`)                |
| 5. FMA Small acquired & progressively validated  | **PASS**                      | `100->500->1000->2000->4000->7,994` valid + `6` upstream corrupt rejected                        |
| 6. Saraga Hindustani handled per scope           | **DEFERRED (Owner-Approved)** | Paused at `801,112,064 B` (`saraga1.5_hindustani.zip.part`) + `resume_state.json`                |
| 7. Unified canonical integration & dedup         | **PASS**                      | `9,900` records merged; `12` ambiguous title matches kept separate for review                    |
| 8. Provider-independent track identity           | **PASS**                      | `research_track_id` & `provider_mappings.json` decoupled from YouTube/MongoDB                    |
| 9. Reproducible splits & zero leakage checks     | **PASS**                      | `7,703 / 1,087 / 1,110` (`seed=42`); `0` recording & `0` temporal cross-split leaks              |
| 10. Resource safety ceiling respected            | **PASS**                      | Max observed RSS `171.29 MB` (`<= 4,096 MB`), min avail RAM `>= 3.84 GB`, disk free `185.14 GiB` |
| 11. Final EDA reports & charts generated         | **PASS**                      | `eda_summary.json`, `eda_report.md`, and 5 dark-themed PNG charts                                |
| 12. Phase 5 input contracts ready                | **PASS**                      | `phase5_feature_inputs.parquet`, `phase5_feature_input_contract.json`, `PHASE_5_READINESS.md`    |
| 13. Python & MERN test suites pass               | **PASS**                      | `13/13` pytest + `125/125` Vitest + `29/29` Playwright visual/E2E/Phase 3                        |
| 14. Git hygiene checks pass                      | **PASS**                      | `.venv`, `data/`, `reports/`, `*.parquet`, `*.zip`, `*.part` strictly gitignored                 |
