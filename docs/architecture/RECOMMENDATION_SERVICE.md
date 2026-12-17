# Recommendation Service (`research/src/serving/`)

## Overview

Phase 8 introduces an internal HTTP microservice wrapping VYBE's Phase 6 and Phase 7 Python recommendation intelligence (`VibeModeEngine`) for local Node.js backend integration.

- **Runtime:** Python 3.12 (`research/.venv`), FastAPI + single-worker Uvicorn (`127.0.0.1:8001` default).
- **Thread & Resource Discipline:** `apply_thread_caps()` sets `OMP_NUM_THREADS=1`, `OPENBLAS_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `NUMEXPR_NUM_THREADS=1`, `VECLIB_MAXIMUM_THREADS=1`, and `NUMBA_NUM_THREADS=1` prior to heavy scientific imports. Measured peak RSS is `247.20 MB` under a `4.0 GB` budget with `1` worker.
- **Startup Lifespan:** `load_engine_runtime` loads `FeatureRepository`, static `HistGradientBoostingRegressor` emotion models, transition features, and `VibeModeEngine` once during ASGI startup (`3215.85 ms` cold start). Warm queries decode zero audio files.

## Security & Network Boundary

- Bound strictly to loopback (`127.0.0.1:8001`) — never exposed to browsers directly.
- Shared internal token verification via `hmac.compare_digest` on `X-VYBE-Internal-Token` (`401 UNAUTHORIZED_INTERNAL_CALL`).
- Request body limit enforced via middleware (`VYBE_REC_MAX_BODY_BYTES`, returning `413 PAYLOAD_TOO_LARGE`).
- No public browser CORS middleware; `/docs`, `/redoc`, and `/openapi.json` are automatically disabled when `VYBE_REC_ENV=production`.
- Startup refuses to boot if `allow_dynamic_valence` is enabled in `progression.yaml`.

## Endpoints

- `GET /health/live`: Process liveness probe (`{ status: "alive", pid, uptime_seconds }`).
- `GET /health/ready`: Readiness + memory/catalog probe (`503` until `engine_loaded` is true; includes `corpus_size: 2802`, `playable_count: 2797`, `restricted_count: 5`, `rss_mb`, `available_ram_gb`).
- `GET /internal/v1/engine/info`: Algorithm, feature schema, emotion model, and configuration versions plus runtime RSS.
- `GET /internal/v1/catalog/recordings`: Paginated/filtered research catalog (`q`, `dataset`, `playable_only`, `by_ids`).
- `POST /internal/v1/recordings/validate`: Checks whether supplied IDs exist in `FeatureRepository` and returns eligibility metadata.
- `POST /internal/v1/session/initialize`: Initializes `SessionStateModel` (`state_revision: 0`) for a supported `seed_recording_id` (`422` if unindexed).
- `POST /internal/v1/recommendations/query`: Read-only candidate ranking + optional 3-step sequence lookahead, honoring optional `allowed_recording_ids` / `playable_only=True`. Never mutates `session_state`.
- `POST /internal/v1/recommendations/sequence`: Read-only lookahead sequence planner (`greedy` default or `beam`).
- `POST /internal/v1/session/advance`, `/change-mode`, `/reseed`: Copy-on-write state transitions enforcing optimistic `expected_state_revision` (`409 STATE_REVISION_CONFLICT`) and `once_per_playback_occurrence` progression semantics.
