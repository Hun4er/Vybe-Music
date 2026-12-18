# Feature Extraction Jobs & Ingestion Lifecycle

`server/src/services/featureExtractionJob.service.js` coordinates authorized on-demand acoustic extraction between Express, MongoDB (`FeatureExtractionJob`, `AudioAuthorizationRecord`, `MusicIntelligenceRecord`, `CatalogVersion`), and FastAPI (`/internal/v1/catalog/*`).

## State Machine

- **Lifecycle States:** `PENDING` -> `EXTRACTING_FEATURES` -> `READY`
- **Terminal Non-Success States:** `RESTRICTED`, `FAILED`, `CANCELLED`
- **Active Partial Unique Index:** MongoDB enforces uniqueness on `{ canonicalRecordingId: 1, featureSchemaVersion: 1 }` across active/`READY` statuses while permitting multiple historical `FAILED` attempts or schema upgrades.

## Safety, Idempotency & Security Controls

1. **Public API Containment:** Routes `POST /api/v1/music-intelligence/extraction-jobs`, `GET /api/v1/music-intelligence/extraction-jobs/:jobId`, and `POST /api/v1/music-intelligence/extraction-jobs/:jobId/cancel` require JWT auth, strict Zod schema validation, and rate limiting. Arbitrary absolute paths, `..` traversal, NUL bytes, and symlink escapes outside `research/data/raw` are rejected fail-closed (`400 INVALID_AUDIO_PATH`) before execution.
2. **Fail-Closed License Gate:** Providers not cleared for acoustic analysis (`youtube`, `Sampling Plus`, unknown/missing licenses) persist a `RESTRICTED` job record and return `403 AUDIO_ANALYSIS_UNAUTHORIZED`. Authorization is revalidated in both Node and Python (`DynamicAcousticExtractor`) prior to extraction and catalog publication.
3. **Idempotent Deduplication:** Requests matching an existing active or `READY` job return `{ deduplicated: true, job }` cleanly without launching redundant Python CPU work (`200 OK` vs `201 Created`).
4. **Bounded Concurrency & No Auto-Restart:** `maxConcurrentJobs = 1` prevents host overload (`429 EXTRACTION_CONCURRENCY_LIMIT`). Failed jobs are never auto-restarted (`409 EXTRACTION_FAILED_REQUIRES_EXPLICIT_RETRY` unless `retryFailed: true` and `retryCount < maxRetries`). `recoverInterruptedJobs()` transitions stale non-terminal jobs from crashes to `FAILED` (`INTERRUPTED_BY_PROCESS_RESTART`).
5. **Cancellation & Revocation:** `cancelJob(jobId)` transitions non-terminal jobs to `CANCELLED` (refusing `409` on already `READY` jobs); cancellation racing against active Python extraction triggers automatic dynamic revocation before returning. `revokeDynamicRecording` removes/revokes the track in FastAPI, invalidates `eligibilityService.invalidateCache()`, and sets `MusicIntelligenceRecord.intelligenceLevel = 'LEVEL_4_UNSUPPORTED'`.
