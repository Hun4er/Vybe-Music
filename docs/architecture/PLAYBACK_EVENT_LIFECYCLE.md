# Playback Event Lifecycle (`PLAYBACK_EVENT_LIFECYCLE.md`)

## Once-Per-Playback-Occurrence Advancement

Live integration enforces Phase 7's `once_per_playback_occurrence` policy across `audioEngine.js` -> `playerStore.js` -> `sessionStore.js` -> `sessionOrchestrator.service.js` -> `SessionManager` (Python):

- `playerStore` generates a stable `playbackOccurrenceId` (`occ-<trackId>-<ts>-<seq>`) when a track loads or starts an explicit replay (`repeatMode === 'one'` or manual track re-selection), reusing that ID across `play`, `pause`, `resume`, `complete`, `skip`, and `fail`.
- **Wall-Clock Listening Accumulation (`audioEngine.js`):** Tracks active playing intervals in milliseconds (`activePlayStartedAt` / `accumulatedPlayMs`), flushed on `pause`, `waiting`, `ended`, `error`, and `seekTo`. Seeking forward to the end does **not** inflate `getObservedListeningSeconds()`, and `handleTrackEnded()` snapshots sub-second precision before resetting timers or advancing the queue.
- **Server-Derived Qualifying Completion (`evaluateQualifyingCompletion()`):**
  - Only `complete` events where `advanceProgression !== false`, occurrence has not yet advanced, and accumulated listening duration meets the configurable server policy qualify:
    `listenedDurationSeconds >= min(QUALIFYING_COMPLETION_MIN_SECONDS, QUALIFYING_COMPLETION_SHORT_TRACK_RATIO * effectiveDuration) OR serverObservedRatio >= QUALIFYING_COMPLETION_RATIO_THRESHOLD`
  - **Configurable Defaults:** `20s` cap (`QUALIFYING_COMPLETION_MIN_SECONDS=20`), `0.5` short-track multiplier (`QUALIFYING_COMPLETION_SHORT_TRACK_RATIO=0.5`), and `0.7` completion ratio (`QUALIFYING_COMPLETION_RATIO_THRESHOLD=0.7`).
  - Client-supplied `completionRatio` is **never trusted** for progression gating; the server recomputes `observedRatio = observedListenedSeconds / effectiveDuration` directly from `listenedDurationSeconds`.
- **Atomic MongoDB Replica-Set Persistence:** `processPlaybackEvent()` wraps `VibeSession.findOneAndUpdate({ _id, userId, stateRevision })`, `ListeningEvent.findOneAndUpdate`, and `SessionEventReceipt.create` inside a single `mongoose.connection.transaction()` session so receipt persistence failures roll back session/event mutations cleanly and transient write conflicts map cleanly to `409 STATE_REVISION_CONFLICT` without duplicate progression.
- **Durable Idempotency (`SessionEventReceipt`):**
  - Unique index `{ sessionId: 1, eventId: 1 }` makes retries idempotent.
  - Partial unique index `{ sessionId: 1, playbackOccurrenceId: 1 }` (where `progressionAdvanced: true`) prevents duplicate progression even across distinct `eventId`s.
- **Client Conflict Recovery (`sessionStore.js`):** `reportPlaybackEvent()` serializes requests cleanly and retries up to 3 attempts on `409 STATE_REVISION_CONFLICT` by refreshing `getSession()` while preserving the same `eventId`, preventing telemetry loss when rapid mode/direction changes overlap playback start.
