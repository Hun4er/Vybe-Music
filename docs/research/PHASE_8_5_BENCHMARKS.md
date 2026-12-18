# Phase 8.5 Checkpoint 3 Benchmarks & Diagnostic Notes

Measured on CPU-only Python 3.12.10 (`1` worker) against the isolated 5-track Creative Commons FMA Small smoke ingestion (`research/data/recommendations/phase85_checkpoint3_benchmarks.json`).

## 1. Per-Track Dynamic Extraction & Refresh Latency

Each call decoded an uncompressed ~30 s MP3 once, computed shared STFT/Mel/MFCC features (`212` raw dims), applied frozen `log1p` + z-score normalization and frozen `PCA-32`, evaluated both frozen static emotion HGB models + OOD distance, wrote atomic Parquet snapshots, and atomically swapped `app.state.runtime`:

| Track ID        | Decode (s) | Acoustic (s) | Temporal (s) | Trans + Emotion (s) | Core Total (s) | E2E Wall Time w/ Refresh (ms) | Peak Process RSS (MB) |
| --------------- | ---------: | -----------: | -----------: | ------------------: | -------------: | ----------------------------: | --------------------: |
| `fma_small:2`   |    `0.147` |      `2.286` |      `0.002` |             `0.056` |        `2.491` |                     `6392.06` |              `383.47` |
| `fma_small:5`   |    `0.151` |      `2.228` |      `0.003` |             `0.055` |        `2.436` |                     `5869.75` |              `393.01` |
| `fma_small:140` |    `0.126` |      `2.246` |      `0.002` |             `0.055` |        `2.429` |                     `6002.91` |              `395.45` |
| `fma_small:141` |    `0.155` |      `2.228` |      `0.003` |             `0.064` |        `2.450` |                     `6030.40` |              `400.01` |
| `fma_small:148` |    `0.142` |      `2.288` |      `0.002` |             `0.061` |        `2.493` |                     `5965.73` |              `400.75` |

## 2. Standalone Atomic Catalog Refresh Overhead

- **Catalog Refresh Latency (`3` consecutive refreshes of `2,807`-track catalog):** `3107.41 ms`, `2879.09 ms`, `3164.96 ms` (mean `3050.49 ms`).
- **Memory Overhead:**
  - `rss_before_mb`: `378.20 MB`
  - `rss_after_mb`: `395.37 MB` (`+17.17 MB` total delta after loading extractor, frozen models, 5 dynamic tracks, and performing refreshes)
  - `peak_rss_mb`: `400.75 MB` (well below `4,096 MB` ceiling)
  - `available_ram_gb`: `4.87 GB` (safely above `2.0 GB` host floor)
- **Disk Usage:** `1884.45 KB` (~`1.84 MB`) total across all 5 version snapshots under `research/data/dynamic_catalog/`.

## 3. Investigation of the Five Python `pytest` Warnings

All 5 warnings emitted by `pytest -v` are preserved without suppression:

1. **`StarletteDeprecationWarning` (`fastapi/testclient.py:1`):** `Using httpx with starlette.testclient is deprecated; install httpx2 instead.` Triggered solely at FastAPI/Starlette `TestClient` import time in test harnesses due to pinned `fastapi`/`starlette`/`httpx` package versions in `.venv`; zero effect on Uvicorn HTTP runtime.
2. **Four `ConvergenceWarning` messages (`tests/test_recommendation_engine_and_cli.py`):** Emitted inside `sklearn.linear_model._coordinate_descent` when training the Phase 6 ElasticNet linear baseline probe against a `30`-track synthetic fixture (`12` training rows vs `212` features, i.e., `p >> n`), where duality gaps (`2.374e-4` to `3.640e-4`) end close to `tol=2.0e-4`. Production VYBE emotion prediction uses trained `HistGradientBoostingRegressor` models, not ElasticNet.

---

## 4. Checkpoint 4 Cached-Baseline Refresh & Batch Publication Benchmarks

After Checkpoint 3 isolated refresh profiling traced `3,032.1 ms` of the `3,770.9 ms` uncached load to `_build_catalog_index()` performing `2,802` individual NTFS `.resolve()` / `.is_file()` checks on immutable baseline files plus re-loading immutable baseline NumPy/Parquet matrices, Checkpoint 4 introduced:

- **`DynamicFeatureStore.publish_bundles_batch(bundles, allow_replace=False)`** (`POST /internal/v1/catalog/ingest-batch`), publishing multiple extracted recordings under a single atomic version snapshot and SHA-256 verification.
- **`BaselineRepositorySnapshot` & `baseline_catalog_cache`** in [feature_repository.py](file:///c:/Project/Vybe%20Music/research/src/recommendation/feature_repository.py) and [engine_loader.py](file:///c:/Project/Vybe%20Music/research/src/serving/engine_loader.py), reusing immutable `2,802`-track baseline feature arrays and path-verified catalog entries across refreshes while re-reading only the dynamic expansion partition under `refresh_lock` rollback safety.

### Verified Timing & Resource Measurements (`2,807`-Track Catalog: `2,802` Baseline + `5` Dynamic, `2,802` Playable)

| Metric                                                 |                  Value | Notes                                                                   |
| ------------------------------------------------------ | ---------------------: | ----------------------------------------------------------------------- |
| **Cold Engine Boot**                                   |           `3457.62 ms` | Initial baseline + dynamic load + index build                           |
| **Uncached Refresh Mean (Checkpoint 3 baseline)**      |           `3050.49 ms` | 3 full reloads `[3107.41, 2879.09, 3164.96] ms`                         |
| **Cached-Baseline Atomic Refresh Mean (Checkpoint 4)** |        **`190.50 ms`** | 3 cached refreshes `[181.33, 144.93, 245.25] ms` — **`16.01x` speedup** |
| **Full Process-Tree RSS (Boot / Refresh Peak)**        |            `264.61 MB` | Measured via `get_process_tree_rss_bytes`; `258.84 MB` post-snapshot    |
| **Host Available RAM / Free Disk**                     | `4.62 GB` / `180.5 GB` | Well within `<= 4 GB` RSS ceiling and `>= 2 GB` RAM floor               |

## 5. Checkpoint 4 Live External Provider Routing Latencies

Measured across the 5-track Hindi POC (`research/data/recommendations/phase85_checkpoint4_poc.json`; real MusicBrainz, AcousticBrainz, YouTube Data API v3):

| Seed Track                | Resolved Level                                             | Uncached Latency (ms) | In-Memory TTL Cached Latency (ms) |
| ------------------------- | ---------------------------------------------------------- | --------------------: | --------------------------------: |
| _Koi Fariyaad_            | `LEVEL_4_UNSUPPORTED` (`UNKNOWN_RECORDING`)                |              `717.96` |                            `1.16` |
| _Toh Phir Aao_            | `LEVEL_4_UNSUPPORTED` (`PROVIDER_CREDENTIALS_UNAVAILABLE`) |             `2400.52` |                            `0.30` |
| _Phir Mohabbat_           | `LEVEL_2_PARTIAL_FEATURES` (`0` compatible AB cands)       |             `7827.38` |                            `1.85` |
| _Tum Hi Ho_               | `LEVEL_2_PARTIAL_FEATURES` (`0` compatible AB cands)       |             `3032.58` |                            `0.39` |
| _Hoshwalon Ko Khabar Kya_ | `LEVEL_2_PARTIAL_FEATURES` (`2` ranked + YT verified)      |             `9559.94` |                            `2.01` |

Rate-limited uncached calls reflect polite MusicBrainz (`1 req/s`) + AcousticBrainz (`~4 req/s`) + YouTube Data API lookups across candidate discovery funnels; warm TTL-cached resolution completes in `0.30–2.01 ms`.
