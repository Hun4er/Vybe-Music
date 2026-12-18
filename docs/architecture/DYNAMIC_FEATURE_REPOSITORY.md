# Dynamic Feature Repository & Atomic Catalog Refresh

## Versioned Parquet Persistence (`research/src/storage/dynamic_repository.py`)

`DynamicFeatureStore` manages atomic, checksum-verified expansion versions under `research/data/dynamic_catalog/`:

- **Per-Version Tables (`versions/<version_id>/`):**
  - `dynamic_acoustic.parquet`
  - `dynamic_normalized.parquet`
  - `dynamic_embeddings.parquet`
  - `dynamic_transitions.parquet`
  - `dynamic_predictions.parquet`
  - `dynamic_metadata.parquet`
  - `version_manifest.json` storing SHA-256 checksums for every table.
- **Atomic Publication:** New versions stage into a temporary directory, compute SHA-256 digests, atomically rename into `versions/<version_id>/`, and swap `catalog_manifest.json` using temporary file write + `os.replace()`.
- **Integrity & Guards:**
  - Blocks any collision with or mutation of the `2,802` immutable baseline IDs (`BaselineMutationForbiddenError`).
  - Rejects duplicate `research_track_id` or duplicate `audio_checksum` among active dynamic rows (`DuplicateDynamicRecordingError`).
  - Enforces exact `feature_schema_version == "1.0.0"` before indexing.
  - Verifies every table's SHA-256 checksum on load (`DynamicCatalogError` if tampered or missing).
  - Supports `revoke_or_remove(..., mode="revoke" | "remove")` and `rollback(target_version)` to revert atomically to any prior verified catalog version (including `baseline_v1`).

## FastAPI Atomic Snapshot Swap (`research/src/serving/engine_loader.py` & `routes.py`)

1. Requests on `/internal/v1/catalog/ingest`, `/internal/v1/catalog/refresh`, `/internal/v1/catalog/revoke`, and `/internal/v1/catalog/rollback` require `X-VYBE-Internal-Token` authentication.
2. `refresh_engine_runtime(app)` acquires `app.state.refresh_lock` (`threading.Lock`), loads a clean `EngineRuntimeState` (`FeatureRepository.load()` + `VibeModeEngine`), checks `baseline_count` invariance, and atomically swaps `app.state.runtime`.
3. **In-Flight Consistency & Failure Rollback:** Readers obtain an atomic reference to `app.state.runtime`; if a refresh fails (e.g., missing snapshot or checksum failure), the exception leaves the previous valid `app.state.runtime` active and uncorrupted.
4. **Node Eligibility Synchronization:** Node's `playbackEligibility.service.js` exposes `invalidateCache()` so newly published or revoked recordings update coverage and playback eligibility immediately without restarting Express or FastAPI.
