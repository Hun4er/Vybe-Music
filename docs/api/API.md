# API v1

Base URL: http://localhost:5000/api/v1. REST JSON responses.

## Phase 8 recommendation & session-orchestration endpoints

- `GET /api/v1/recommendations/supported-tracks?q=&dataset=&playableOnly=true&page=1&limit=24` — Public (`120/min/IP`). Lists indexed playable Creative Commons `research-audio` tracks (`2,797` playable DEAM/FMA works; `Sampling Plus` excluded by default).
- `GET /api/v1/recommendations/coverage` — Public (`120/min/IP`). Reports live Python recommendation service readiness, indexed corpus totals (`2,802` / `2,797` playable / `5` restricted), supported modes/directions, and algorithm/model versions.
- `GET /api/v1/recommendations/audio/:recordingId` — Public (`480/min/IP`). Streams verified local Creative Commons `.mp3` audio with HTTP `Range` (`206 Partial Content`), strict ID/path containment, `403 PLAYBACK_RESTRICTED` on `Sampling Plus` works, and `Cross-Origin-Resource-Policy: cross-origin`.
- `POST /api/v1/recommendations/preview` — Public (`120/min/IP`). Stateless Stay in the Vibe / Go Deeper preview query for guest listening sessions over verified `research-audio` seeds.
- `POST /api/v1/vibe-sessions/start` — Authenticated (`Bearer`). Resolves seed identity/eligibility, initializes `VibeSession` + `VibeAnchor` (`stateRevision: 0`), and returns initial ranked `queueTracks` for supported seeds (or `supported: false` with `reason` and empty recommendations for unmapped YouTube/local tracks).
- `GET /api/v1/vibe-sessions/:id` — Authenticated (`Bearer`, owner-only). Restores persisted session anchor, progression target, mode, and `stateRevision` for reload hydration.
- `POST /api/v1/vibe-sessions/:id/recommendations` — Authenticated (`Bearer`, owner-only). Pure read-only recommendation refresh/refill query; never mutates `stateRevision` or `progressionStepCount`.
- `POST /api/v1/vibe-sessions/:id/mode` — Authenticated (`Bearer`, owner-only). Optimistically versioned (`expectedStateRevision`, `409 STATE_REVISION_CONFLICT`) mode/direction switch (`stay` <-> `deeper`) returning updated session + refreshed recommendations.
- `POST /api/v1/vibe-sessions/:id/reseed` — Authenticated (`Bearer`, owner-only). Explicitly reseeds session onto a new supported `research-audio` track (`explicit_reseed`).
- `POST /api/v1/vibe-sessions/:id/events` — Authenticated (`Bearer`, owner-only). Durable idempotent (`SessionEventReceipt`) playback lifecycle ingestion (`play`, `pause`, `resume`, `skip`, `complete`, `fail`, `queue_recommendation`, `accept_recommendation`), advancing Go Deeper progression **at most once per `playbackOccurrenceId`** strictly upon qualifying playback completion.
- `POST /api/v1/music/tracks/resolve` — Extended in Phase 8 to also resolve `sourceProvider: 'research-audio'` so recommended tracks can be saved to Library or added to Playlists.

## Phase 3 endpoints

- `GET /api/v1/music/search?q=...&pageToken=...&maxResults=...` — Public (rate-limited `20/min/IP`). Normalizes query (`1–120` chars), deduplicates/caches results, enriches via batched `videos.list`, returns `{ items, nextPageToken, prevPageToken, totalResults, query, provider, cached }`. Returns `503 PROVIDER_NOT_CONFIGURED` if `YOUTUBE_API_KEY` is missing, `429 PROVIDER_QUOTA_EXCEEDED` on quota exhaustion.
- `GET /api/v1/music/tracks/:provider/:externalId` — Public (rate-limited `60/min/IP`). Validates `provider=youtube` and 11-char YouTube video ID. Returns normalized track metadata (`artists: []`, `channelTitle`, `durationSeconds`, `embeddable`, `availabilityStatus`, `metadataSource: 'official-provider'`).
- `POST /api/v1/music/tracks/resolve` — Authenticated (`Bearer`, `60/min/IP`). Body `{ sourceProvider: 'youtube', externalId }` or allowlisted `{ sourceProvider: 'local-audio', externalId }`. Materializes or refreshes (30-day policy for YouTube) a track in MongoDB `tracks` using the unique compound index `(sourceProvider, externalId)` with separated `audioSource`, `videoSource`, and `verifiedRecordingMatch`.
- `POST /api/v1/history/events` — Authenticated (`Bearer`, `60/min/IP`). Body `{ trackId, sessionId?, playbackInstanceId, playbackEngine?, eventType, playbackPositionSeconds, listenedDurationSeconds, clientEventId, occurredAt }`. Validates real `youtube` or `local-audio` `trackId`, optional owned `sessionId`, and duration bounds; idempotent on `(userId, clientEventId)`; persists with `source: 'html5-audio-player'` or `'youtube-iframe-player'`.

## Implemented: GET /health

Process liveness only. No request body. 200:

```json
{ "success": true, "data": { "status": "ok", "service": "vybe-api" } }
```

## Implemented: GET /ready

Checks Mongoose connected state plus an actual MongoDB ping. 200:

```json
{
  "success": true,
  "data": { "status": "ready", "dependencies": { "mongodb": "connected" } }
}
```

503 when missing, disconnected, or failing ping:

```json
{
  "success": false,
  "data": {
    "status": "not_ready",
    "dependencies": { "mongodb": "unavailable" }
  }
}
```

## Error envelope

```json
{
  "success": false,
  "error": { "code": "NOT_FOUND", "message": "Endpoint not found" }
}
```

Codes/status: NOT_FOUND 404; INVALID_JSON 400; ORIGIN_NOT_ALLOWED 403; PAYLOAD_TOO_LARGE 413; RATE_LIMITED 429; INTERNAL_ERROR 500. Every request receives X-Request-Id. Responses never include stack traces or connection strings.

API limit: 120 requests/minute/IP. JSON body limit: 16KB. Only CLIENT_URL is allowed as a browser origin; non-browser requests without Origin remain permitted. CORS is not authentication.

## Phase 2 implemented backend

Account routes mount when JWT_ACCESS_SECRET is configured. Every body/query/parameter schema rejects unexpected fields. Resource IDs are ObjectIds. Successful reads/updates return `{success:true,data:...}`; deletes/logout/password changes return 204 with no body. List data is `{items,page,limit,total,hasMore}`; page defaults to 1 and limit to 20 (maximum 50). See server/src/validation/schemas.js for the executable contracts.

Authentication: **B** means Bearer access token; **C** means configured Origin plus signed CSRF header and cookie; **R** means refresh cookie. POST bodies are JSON, including `{}` for actions. Cookies use HTTP-only, SameSite=Strict, production Secure; see AUTHENTICATION.md.

| Endpoint                               | Auth                           | Body / query                                                   | Success                                      |
| -------------------------------------- | ------------------------------ | -------------------------------------------------------------- | -------------------------------------------- |
| GET /auth/csrf                         | public, trusted browser origin | none                                                           | 200 data.csrfToken; sets CSRF cookie         |
| POST /tracks/fixtures                  | B                              | externalId from the server fixture allowlist                   | 201 development fixture track; idempotent    |
| POST /auth/register                    | C                              | displayName, email, password, confirmPassword                  | 201 user+accessToken; sets refresh cookie    |
| POST /auth/login                       | C                              | email, password                                                | 200 user+accessToken; sets refresh cookie    |
| POST /auth/refresh                     | C+R                            | empty                                                          | 200 user+accessToken; rotates refresh cookie |
| POST /auth/logout                      | C                              | empty                                                          | 204 revoke current family and clear cookie   |
| POST /auth/logout-all                  | C+B                            | empty                                                          | 204 revoke all families and clear cookie     |
| GET /auth/me, /users/me                | B                              | none                                                           | 200 public user projection                   |
| PATCH /users/me                        | B                              | displayName                                                    | 200 public user projection                   |
| GET /users/me/preferences              | B                              | none                                                           | 200 preferences                              |
| PATCH /users/me/preferences            | B                              | optional languages, moods, genres, defaultMode, allowExplicit  | 200 preferences                              |
| PATCH /users/me/password               | B                              | currentPassword, password, confirmPassword                     | 204; revoke other families                   |
| POST /sessions                         | B                              | optional name, seedTrackId, selectedMood, recommendationMode   | 201 session                                  |
| GET /sessions                          | B                              | page, limit, optional saved=true                               | 200 page                                     |
| GET /sessions/:id                      | B                              | none                                                           | 200 session                                  |
| PATCH /sessions/:id                    | B                              | optional name, selectedMood, recommendationMode, status=paused | 200 session                                  |
| POST /sessions/:id/save, /resume, /end | B                              | empty                                                          | 200 session                                  |
| DELETE /sessions/:id                   | B                              | none                                                           | 204; detach history references               |
| GET /library/saved-tracks              | B                              | page, limit                                                    | 200 page with populated tracks               |
| POST /library/saved-tracks             | B                              | trackId                                                        | 201 saved record; duplicate is idempotent    |
| DELETE /library/saved-tracks/:trackId  | B                              | none                                                           | 204 idempotent                               |
| POST /playlists                        | B                              | name, optional description                                     | 201 private playlist                         |
| GET /playlists                         | B                              | page, limit                                                    | 200 page                                     |
| GET /playlists/:id                     | B                              | page, limit                                                    | 200 playlist, revision and tracks page       |
| PATCH /playlists/:id                   | B                              | optional name, description                                     | 200 playlist                                 |
| DELETE /playlists/:id                  | B                              | none                                                           | 204; delete child items atomically           |
| POST /playlists/:id/tracks             | B                              | trackId                                                        | 201 item; duplicates reuse existing item     |
| DELETE /playlists/:id/tracks/:itemId   | B                              | none                                                           | 204; positions compacted                     |
| PATCH /playlists/:id/tracks/reorder    | B                              | itemId, zero-based position, last-read revision                | 200 new revision                             |
| GET /history                           | B                              | page, limit                                                    | 200 fixture-event page with track/session    |
| DELETE /history                        | B                              | none                                                           | 204; sessions retained                       |

User response fields: id, displayName, email, role, preferences, createdAt. No password hashes or refresh tokens are returned. Model resources contain their documented fields, ObjectId strings, timestamps and version; no authentication fields are populated into them. Missing referenced tracks populate as null; frontend integration must render an unavailable-track state.

Errors: VALIDATION_ERROR 400, UNAUTHENTICATED/INVALID_CREDENTIALS 401, CSRF_FAILED/ORIGIN_NOT_ALLOWED 403, NOT_FOUND 404 (also foreign private resources), REGISTRATION_UNAVAILABLE/CONFLICT/INVALID_TRANSITION/STALE_PLAYLIST 409, INVALID_POSITION 400, RATE_LIMITED 429, INTERNAL_ERROR 500. Refresh errors clear the refresh cookie. Rate limits: API 120/min/IP; register 10/15min; login/password 20/10 per 15min respectively; refresh/CSRF 120/15min.

GET /auth/csrf also returns data.hasRefreshCookie (presence only, not authenticated status). GET /sessions/:id populates the optional seed track so the illustrative player can restore the seed after reload. Missing saved-track references retain their ObjectId with an unavailable placeholder so removal remains possible.

No audio files are stored or proxied. YouTube metadata is materialized on explicit user save/playlist/session/playback actions and refreshed after 30 days. Recommendations remain a future Phase 4+ contract (`../research/RECOMMENDATION_INTEGRATION_CONTRACT.md`).

### Phase 8.5 Music Intelligence, Extraction Jobs & Routed Recommendations (`/api/v1`)

| Endpoint                                                 | Auth                                | Body / query                                                                                                                                                                                                                                                             | Success                                                                                                                                                  |
| -------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /music-intelligence/providers`                      | public                              | none                                                                                                                                                                                                                                                                     | `200` `{ providers: [...] }` capability and fail-closed usage matrix (zero secrets)                                                                      |
| `POST /music-intelligence/resolve`                       | public                              | `{ provider?, externalId?, recordingId?, title?, artists?, channelTitle?, durationSeconds?, isrc?, mbid?, allowExternalLookup? }`                                                                                                                                        | `200` canonical identity, 10-flag authorization record, resolved intelligence level (`LEVEL_1`–`LEVEL_4`)                                                |
| `POST /recommendations/routed`                           | public (`120/min/IP`)               | `{ provider?, externalId?, recordingId?, title?, artists?, mbid?, isrc?, mode?, progressionDirection?, progressionStrength?, requestedTopK?, lockedIntelligenceLevel?, allowMethodSwitch?, playableOnly?, excludedRecordingIds?, recentArtists?, allowExternalLookup? }` | `200` Level 1–4 isolated recommendation response, `supportedModes`, `evidenceCoverage`, `candidateFunnel`, `fallbackReason`, `rankedCandidates`          |
| `POST /music-intelligence/extraction-jobs`               | **Bearer + Admin** (`requireAdmin`) | `createExtractionJobBodySchema` (`researchTrackId`, `canonicalRecordingId`, relative `audioPath`, `https://` `sourceUrl?`, `license`, `isFullTrack`, `audiodownloadAllowed`)                                                                                             | `201` (or `200` deduplicated) extraction job; rejects non-admin callers with `403 ADMIN_REQUIRED` (`INVALID_SOURCE_URL` `400` on private/non-HTTPS URLs) |
| `GET /music-intelligence/extraction-jobs/:jobId`         | Bearer (owner or admin)             | `jobId` param                                                                                                                                                                                                                                                            | `200` `{ job }`; rejects non-owner, non-admin callers with `403 FORBIDDEN`                                                                               |
| `POST /music-intelligence/extraction-jobs/:jobId/cancel` | Bearer (owner or admin)             | `jobId` param                                                                                                                                                                                                                                                            | `200` `{ job }`; rejects non-owner, non-admin callers with `403 FORBIDDEN`                                                                               |

#### `POST /api/v1/recommendations/routed` Notes

- Never mixes Level 1 (`vybe_full_acoustic_v1`), Level 2 (`vybe_level2_partial_acousticbrainz_v1`), and Level 3 (`vybe_level3_metadata_lastfm_v1`) numerical scales.
- Enforces `lockedIntelligenceLevel`: returns `fallbackReason: "SESSION_METHOD_LOCKED"` with `rankedCandidates: []` when the resolved seed level differs from the session's locked method and `allowMethodSwitch` is `false`.
- Level 2 & Level 3 strictly disable `mode: 'deeper'` (`fallbackReason: "UNSUPPORTED_PROGRESSION_DIRECTION"`), never invent missing valence/arousal (`null` at Levels 2–3), and verify YouTube candidate versions before marking `playback.playbackEligible: true`.
