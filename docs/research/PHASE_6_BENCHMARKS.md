# Phase 6 Performance Benchmarks & Resource Consumption

Host: Windows, `15.25 GB` physical RAM, `12` logical CPUs, `1` CPU worker (`OMP_NUM_THREADS=1`).

## 1. Emotion Model Training, Inference & Index Build Runtime

| Operation                                                 |                Wall Time | Peak Process-Tree RSS | Notes                                                      |
| --------------------------------------------------------- | -----------------------: | --------------------: | ---------------------------------------------------------- |
| `models train-static` (`160` DEAM experiments + CI)       | **279.367 s** (`4m 39s`) |            `< 400 MB` | Includes 8 RF & HGB sweeps × 4 representations × 2 targets |
| `models train-dynamic` (`16` experiments, `129,995` rows) |              **6.191 s** |            `< 400 MB` | Causal 27-lag HistGradientBoosting + Ridge                 |
| `models predict` (`2,802` corpus tracks + OOD)            |              **0.613 s** |         **244.78 MB** | Zero audio decoding                                        |
| `recommend build-index` (`2,802` × `212` + `32` + `2`)    |              **0.439 s** |            `< 250 MB` | `4.97 MB` Joblib artifact (`4.74 MiB`)                     |

## 2. Recommendation Query Latency (`phase6_benchmarks.json`, `100` Held-Out Queries, `top_k = 10`)

| Path                                            |    Mean Latency |  Median Latency |     P95 Latency |     Max Latency |                Target |
| ----------------------------------------------- | --------------: | --------------: | --------------: | --------------: | --------------------: |
| Cold load (`FeatureRepository.load`)            |    `327.283 ms` |               — |               — |               — |                     — |
| Cold first query (load + 1st exact query)       |    `358.137 ms` |               — |               — |               — |                     — |
| **Warm Exact Full Corpus (`2,801` candidates)** | **`31.856 ms`** | **`29.772 ms`** | **`44.880 ms`** | **`56.975 ms`** | `< 250 ms` (**PASS**) |
| **Warm Pooled (`top-100 ac ∪ top-100 em`)**     | **`21.661 ms`** | **`20.032 ms`** | **`29.954 ms`** | **`31.605 ms`** | `< 250 ms` (**PASS**) |

- Benchmark peak process-tree RSS: **`248.07 MB`** (`6.0%` of `4,096 MB` ceiling); minimum available RAM stayed **`>= 4.86–5.17 GB`**.

## 3. Phase 6 Storage Breakdown (`research/`)

| Directory                                        |       Bytes | Size (MiB) | Git Status              |
| ------------------------------------------------ | ----------: | ---------: | ----------------------- |
| `models/` (saved Joblib + manifests)             | `1,318,122` |     `1.26` | Excluded (`.gitignore`) |
| `data/predictions/` (`2,802` static preds + OOD) |   `218,142` |     `0.21` | Excluded                |
| `data/indexes/` (`candidate_index.joblib`)       | `4,968,743` |     `4.74` | Excluded                |
| `data/evaluation/` (`Phase 6 JSON summaries`)    |   `198,444` |     `0.19` | Excluded                |
| `data/recommendations/` (`Phase 7 contract`)     |    `52,314` |     `0.05` | Excluded                |
| `reports/charts/` (Phase 4–6 PNG charts)         |   `895,220` |     `0.85` | Excluded                |

Remaining free disk on `C:`: **`187.66 GiB`**.
