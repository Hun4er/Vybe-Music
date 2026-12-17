# Phase 8 Performance & Resource Benchmarks

Measured on Windows 11 (`Node v24.18.0`, `Python 3.12.10`, `CPU-only`, single Python worker, `OMP_NUM_THREADS=1`) against a live isolated single-node MongoDB replica set, live Python FastAPI service, and live Express server (`scripts/benchmark-phase8-e2e.js`, saved to `research/data/recommendations/phase8_benchmarks.json`), alongside isolated Python FastAPI `TestClient` profiling (`research/scripts/benchmark_phase8.py`).

## End-to-End & Subsystem Latency Distribution (`benchmark-phase8-e2e.js`)

| Benchmark Metric                                                              | `N` | Mean (`ms`) | Median (`ms`) | P95 (`ms`) | Max (`ms`) | Target / Notes                                     |
| ----------------------------------------------------------------------------- | --- | ----------- | ------------- | ---------- | ---------- | -------------------------------------------------- |
| Cold Python Uvicorn + Engine Startup (`spawn` -> `/health/ready`)             | 3   | `6281.62`   | `6238.83`     | `6738.18`  | `6738.18`  | Once at service boot (`load_engine_runtime` ~3.2s) |
| Warm Python Stay Query (`include_sequence=True`, `top_k=10`)                  | 25  | `76.54`     | `77.82`       | `88.09`    | `88.94`    | Over local loopback HTTP (no seq: `35.19 ms`)      |
| Warm Python Deeper (`calmer`, `include_sequence=True`, `top_k=10`)            | 25  | `81.43`     | `77.38`       | `98.50`    | `113.42`   | Bounded `< 150 ms` warm Python target              |
| Warm Express Recommendation Query (`POST /vibe-sessions/:id/recommendations`) | 25  | `83.15`     | `83.41`       | `94.38`    | `110.80`   | End-to-end Node <-> Python (`< 300 ms` target)     |
| Express Mode Switch & E2E Queue Generation (`POST /vibe-sessions/:id/mode`)   | 25  | `142.22`    | `141.02`      | `156.46`   | `159.77`   | Includes Python switch + MongoDB save + queue      |
| Recording Identity Mapping (`resolveIdentity`)                                | 50  | `0.46`      | `0.37`        | `1.26`     | `1.56`     | Cached catalog lookup + MongoDB unmapped check     |
| Playback Eligibility Filter (`resolveAuthorizedAudioFile` + track format)     | 100 | `0.24`      | `0.25`        | `0.65`     | `1.68`     | Includes `fs.realpathSync` symlink containment     |
| MongoDB Session Start (`POST /vibe-sessions/start`)                           | 25  | `152.93`    | `153.80`      | `174.98`   | `182.79`   | Init Python anchor + materialize track + save      |
| MongoDB Session Read (`GET /vibe-sessions/:id`)                               | 25  | `9.54`      | `9.55`        | `11.87`    | `12.76`    | Owned session query + Track populate               |
| MongoDB Transactional Playback Event (`POST /vibe-sessions/:id/events`)       | 25  | `71.78`     | `73.32`       | `77.00`    | `91.51`    | Replica-set tx (`VibeSession`+`Event`+`Receipt`)   |

## Isolated Python Query Latency (`benchmark_phase8.py`, `include_sequence=False`)

| Metric                                                | Measured Value                     | Target / Budget               |
| ----------------------------------------------------- | ---------------------------------- | ----------------------------- |
| `load_engine_runtime` In-Process Load                 | `3215.85 ms`                       | Startup asset load only       |
| Stay in the Vibe Single-Step (`N=15`, `top_k=10`)     | `35.19 ms` mean / `56.36 ms` P95   | `< 150 ms` warm Python target |
| Go Deeper (`calmer`) Single-Step (`N=15`, `top_k=10`) | `35.42 ms` mean / `57.12 ms` P95   | `< 150 ms` warm Python target |
| Go Deeper + 3-Step Greedy Sequence (`N=5`)            | `106.17 ms` mean / `125.70 ms` P95 | Bounded lookahead             |

## Combined Memory & Resource Budget (`psutil`)

- **Peak Python FastAPI RSS:** `250.92 MB`
- **Peak Node.js Express Process RSS:** `166.75 MB`
- **Peak Combined Python + Node RSS:** `417.67 MB` (ceiling: `<= 4,096 MB`)
- **Minimum Available System RAM During Benchmarks:** `4.239 GB` (safety floor: `>= 2.0 GB`)
