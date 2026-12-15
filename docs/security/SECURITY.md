# Phase 2 security review

Backend controls implemented: Argon2id, algorithm/issuer/audience-restricted short JWTs, hash-only refresh persistence, atomic rotation/reuse revocation, absolute session expiry, HTTP-only cookies, signed CSRF double-submit with strict origin checking, exact credentialed CORS, Helmet, 16KB JSON limit, strict Zod input schemas, ObjectId validation, explicit response projections, owner-scoped queries and transactional playlist mutations.

Rate limits are per IP: API 120/minute, registration 10/15min, login 20/15min, refresh and CSRF 120/15min, password changes 10/15min. In-memory limits are single-instance controls; distributed deployment will need shared counters and reviewed reverse-proxy settings. No trust-proxy wildcard is configured.

Controllers handle HTTP; services contain business rules; models own constraints. Unknown fields and MongoDB operator objects fail validation. Raw request objects never become database query filters. Account resources derive userId from JWTs. Error responses omit database internals and stacks. Request logs omit URLs, request bodies, credentials and headers. Expected API errors are deliberately not logged with their payloads.

## Phase 3 security controls

- **Server-only API credentials**: `YOUTUBE_API_KEY` stays strictly on the Express server, is never passed to `VITE_*`, and is never logged on errors or requests.
- **SSRF & endpoint allowlisting**: `YOUTUBE_API_BASE_URL` is validated at startup to require `https:` and host `www.googleapis.com`; `youtube.client.js` allows only `search` and `videos`.
- **Input & identifier validation**: Search queries (`1–120` chars), `pageToken`, `maxResults` (`1–20`), `provider` (`youtube`), 11-character YouTube `externalId`, and listening event payloads (including bounded `listenedDurationSeconds`) are strictly validated with Zod.
- **Rate limiting**: `/api/v1/music/search` is limited to 20 requests/minute/IP; `/api/v1/music/tracks/*` and `/api/v1/history/events` are limited to 60 requests/minute/IP.
- **XSS & iframe isolation**: External titles and channel names render as escaped React text; no provider HTML or descriptions are injected via `dangerouslySetInnerHTML`. Official playback uses `enablejsapi=1` with explicit `origin: window.location.origin`.
- **Privacy**: Listening history, saved tracks, playlists, and Vibe Sessions remain private (`userId`-scoped); no data is silently collected for ML model training.

## Known limits and pending work

- Stateless access tokens survive refresh logout/revocation until expiry (up to 15 minutes).
- Concurrent refresh from separate browser tabs fails closed and can require signing in again.
- Duplicate registration status can disclose account existence despite generic wording.
- Same-site deployment is required by Strict cookies. TLS and deployment infrastructure are not configured in Phase 2.
- React renders names/descriptions as escaped text; no exported HTML is embedded and no dangerouslySetInnerHTML path exists. Access tokens stay in memory, refresh cookies are HTTP-only, and identity changes clear private session/player state. Protected routes wait for initialization. Browser tests exercise registration, reload recovery, cookie flags, password changes and logout-all; unit/integration tests cover rejected credentials, JWT validation, CSRF, reuse and ownership.
- No production deployment, live YouTube calls, real playback collection, provider metadata retention implementation or training-data collection.
- Tests must never import server/.env. Integration tests create their own temporary MongoDB replica set and delete only records in that isolated instance.

No secrets were displayed or committed. The Git repair retains nested history under root .git, and the original index is backed up. Generated assets and dependencies stay ignored. No commit or push has been performed.
