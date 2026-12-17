# Recommendation Failure & Degradation Handling

## Graceful Degradation Guarantees

Failure or unavailability of the internal Python recommendation service must never crash the MERN API, interrupt currently playing audio, or wipe a user's manual queue.

| Failure Scenario                                      | Layer Response                                                                | User Experience                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Python FastAPI down / unreachable                     | Node client returns `503 RECOMMENDATION_ENGINE_UNAVAILABLE`                   | Session UI shows degraded alert + `Retry` button; audio & manual queue continue playing |
| Python request timeout (`3s` query / `5s` sequence)   | `AbortController` aborts fetch -> `504 RECOMMENDATION_ENGINE_TIMEOUT`         | Mode selector stops spinning, shows retry banner cleanly                                |
| Unmapped / YouTube seed track                         | Node returns `supported: false` (never fabricates scores)                     | Honest unsupported banner + 1-click switch to supported CC tracks                       |
| Stale `expectedStateRevision`                         | Node/Python return `409 STATE_REVISION_CONFLICT`                              | Frontend refreshes latest persisted state once transparently or prompts reload          |
| Rapid button switching (`Stay` -> `Deeper` -> `Stay`) | `sessionStore` aborts prior `AbortController` + checks monotonic `modeReqSeq` | Only the latest requested mode updates the queue                                        |
| `Sampling Plus` track requested                       | Python marks `playback_restricted`; Node returns `403 PLAYBACK_RESTRICTED`    | Excluded by default from live recommendation queues                                     |
| Background low-water refill fails                     | `ensureQueueBuffer()` swallows transient error quietly                        | Existing remaining tracks and manual queue play without interruption                    |
