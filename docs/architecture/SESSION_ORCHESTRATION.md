# Session Orchestration (`server/src/services/sessionOrchestrator.service.js`)

## Authoritative Persistence Architecture

- **MongoDB (`VibeSession`) is authoritative** for user ownership, session metadata, anchor snapshots, progression targets, `stateRevision`, and durable event deduplication (`SessionEventReceipt`).
- **Python FastAPI is stateless** with respect to persisted user accounts; Node sends the stored `engineStateSnapshot` when querying or advancing a session and writes returned state back using atomic conditional updates.

## Optimistic Concurrency & Ownership

- All `/api/v1/vibe-sessions/*` routes require Bearer JWT auth and filter queries by `{ _id: sessionId, userId }` (returning `404 NOT_FOUND` for unowned resources).
- State-changing mutations (`changeMode`, `reseedSession`, `processPlaybackEvent`) verify `expectedStateRevision` and execute `VibeSession.findOneAndUpdate({ _id, userId, stateRevision: expectedRev }, ...)`, failing cleanly with `409 STATE_REVISION_CONFLICT` if a concurrent update won.

## Supported vs Unsupported Seeds

- `startSession` checks recording identity via `recordingIdentity.service.js`.
- Verified `research-audio` tracks initialize an engine anchor, run an initial read-only query (`requestedTopK: 10`), and persist `isSupportedSeed: true` with `VibeAnchor` and version stamps.
- Unmapped YouTube, `local-audio`, or fixture seeds persist `isSupportedSeed: false` with an explicit `unsupportedReason`, returning `recommendations: null` and `queueTracks: []` rather than fabricating compatibility scores.
