# Intelligent Queue Architecture (`client/src/store/playerStore.js`)

## Separate Manual vs Recommendation Queues

Following Spotify-inspired queue semantics, `playerStore` keeps two distinct upcoming queues while maintaining the derived unified `queue` and `queueIndex` arrays for seamless compatibility with existing UI controls:

1. **Current Track:** Currently loaded/playing track.
2. **Manual Queue (`queueOrigin: 'manual'`):** User-initiated actions (`Play Next`, `Add to Queue`, playlist/search playback). Strictly prioritized immediately ahead of recommendations and **preserved intact across Stay in the Vibe <-> Go Deeper switches**.
3. **Recommendation Queue (`queueOrigin: 'recommendation'`):** Algorithm-ranked tracks from `Stay in the Vibe` or `Go Deeper`, tagged with `recommendationMeta` (`requestId`, `sessionId`, `stateRevision`, `mode`, `direction`, `rank`, scores, explanation copy, and `predictionUncertainty`).

## Replacement & Refill Rules

- `setRecommendationQueue(tracks, meta)` replaces only `recommendationQueue` after deduplicating against `currentTrack` and `manualQueue`, never interrupting active audio playback.
- `next()` and `handleTrackEnded()` naturally consume `manualQueue[0]` before `recommendationQueue[0]`.
- When `recommendationQueue.length <= 3` in an active supported session, `sessionStore.ensureQueueBuffer()` triggers a low-water read-only refill excluding currently queued tracks (`refillInFlight` lock prevents duplicate bursts).
- Rapid mode-switch clicks in `sessionStore.selectMode()` cancel previous in-flight HTTP calls with `AbortController` and ignore stale `modeReqSeq` responses.
