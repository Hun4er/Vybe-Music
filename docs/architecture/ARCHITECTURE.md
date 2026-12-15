# Architecture

## Phase 3 hybrid audio-first architecture

VYBE is an **audio-first** music streaming and recommendation application. Video playback is optional and explicitly selected by the listener, while future recommendation logic remains independent of any playback provider:

- **Music discovery**: `SearchPage` → `GET /api/v1/music/search` → `musicService` → `YouTubeProvider` (`server/src/providers/youtube/`) with query normalization, TTL caching, in-flight deduplication, batched `videos.list` enrichment, and quota tracking. See [YouTube Integration](YOUTUBE_INTEGRATION.md).
- **Hybrid dual-engine playback**: Unified `playbackManager.js` coordinates two decoupled engines behind `playerStore.js`:
  - `audioEngine.js`: Browser HTML5 Audio API (`new Audio()`) + `navigator.mediaSession` for independently authorized audio tracks (`local-audio` CC0 development audio; future Jamendo/Audius upon approval). Defaults to audio mode whenever authorized audio exists; closing Now Playing never pauses independent audio.
  - `videoEngine.js`: Official YouTube IFrame Player API mounted once inside `GlobalPlayerShell`, used strictly for optional `Switch to video` playback or YouTube-only tracks, enforcing mutual exclusion (never simultaneous audio + video) and `>= 200×200px` visible player compliance. See [Playback Architecture](PLAYBACK_ARCHITECTURE.md) and [Queue Management](QUEUE_MANAGEMENT.md).
- **Independent Track sources & persistence**: `Track` separates `audioSource`, `videoSource`, and `verifiedRecordingMatch`. Authenticated users materialize `youtube` or allowlisted `local-audio` tracks via `POST /api/v1/music/tracks/resolve` and record observed playback events (`html5-audio-player` or `youtube-iframe-player`) to `POST /api/v1/history/events`.

## Phase 2 architecture

Routes now call strict Zod validation, bearer authentication, controllers, services and Mongoose models. `server/src/models/index.js` defines the eight related collections; `auth.service.js` owns identity/token lifecycle, and `resources.service.js` owns private music resources. See [database schemas](DATABASE_SCHEMA.md), [authentication](AUTHENTICATION.md) and [security](../security/SECURITY.md).

Refresh families use atomic single-document rotation. Playlist mutations and session deletion use MongoDB transactions (configured deployment verified as compatible). Tests use an isolated temporary replica set rather than development data.

Client integration uses a memory-only auth store, dedicated auth transport, single-flight refresh, protected/guest guards and resource services. The seven approved pages use these APIs. Home remains public; Vibe Session supports guest exploration and authenticated persistence while preserving the approved layout.

## Monorepo

One npm-workspace repository with client and server packages. JavaScript ES modules throughout; JSX only in React components. Root tooling supplies lint, test, formatting and shared dev orchestration. Exact versions and lockfile support reproducibility.

## Frontend

React Router owns navigation, AppLayout owns the persistent shell, pages compose focused components. Login/registration use a centered authentication layout; profile/library/playlists/history/settings reuse the shell. Session/:id is owner-only. Search and Queue remain explicitly labeled future-integration placeholders.

Mock fixtures live in data/mockMusic.js. Four Zustand stores own distinct concerns:

- Player: track, bounded position/volume, playback state, queue/index.
- Session: ID, name, seed, mode, selected mood, status and server-confirmed persistence. Operation versions ignore stale async results; identity changes reset private music state.
- Authentication: user, in-memory access token, initialization/loading/error. No localStorage token persistence.
- UI: responsive navigation and dialog state.

The simulation timer is mounted once in AppLayout and cleans up on unmount. It never plays audio or creates listening events. Axios services provide a timeout-bound API boundary. Resource lists remain page-local using useResource with stale-result cancellation, pagination and explicit retry. Signed-in session actions update only after successful API responses.

## Backend

server.js loads/validates environment, starts HTTP, connects MongoDB and handles process signals. app.js is a testable factory without side effects. Routes, configuration, logging and errors are separate modules.

Express 5 forwards rejected async route promises to central error handling; no redundant async wrapper dependency. Readiness checks the Mongoose connection state AND sends an actual database ping. Failure returns 503; liveness is independent. No fabricated successful database response.

HTTP starts even if MongoDB is absent in development so UI work can proceed. Initial connection failure is logged without URI details; restart after correcting configuration. Production requires a URI, and readiness should gate traffic. Shutdown stops accepting HTTP connections, waits for initialization and disconnects MongoDB, with a 10-second deadline.

## Security

Helmet, exact-origin credentialed CORS, signed CSRF protection, HTTP-only refresh cookies, 16KB JSON limit, 120 API requests/minute/IP, no implicit proxy trust. Logs record request ID, method, status and timing, not query strings, bodies or credentials. Error responses contain safe codes/messages. No secrets enter client builds or localStorage. Future deployment must review proxy trust, distributed rate limiting and same-site cookie topology.

## Database strategy

Implemented collections (see DATABASE_SCHEMA.md):

- Users: account identity and preferences.
- Tracks: external music/video identity and permitted metadata.
- VibeSessions: seed, selected mode and session lifecycle.
- ListeningEvents: consented interaction history.
- Playlists and SavedTracks: user-curated references.
- RefreshSessions: bounded token-family state and absolute expiry.
- PlaylistItems: referenced, ordered items with transactional mutations.

No audio files in MongoDB. Indexes, ownership and deletion behavior are implemented. Recommendations, TrackFeatures, AudioEmbeddings, RecommendationFeedback, ModelVersions and EvaluationResults remain future collections; provider retention and research consent require review before Phase 3 data collection.

## Future integration

Browser → Node REST API → official YouTube APIs / independent recommendation service.
YouTube Data API keys stay server-side. A future visible IFrame Player API adapter will replace the mock player store actions; it must not extract audio, bypass ads, hide the player or simulate unsupported crossfade. Node will validate recommendation inputs/outputs, set service timeouts and distinguish unavailable inference from real results.

## Trade-offs

- Native dialog supplies modal focus management without another UI dependency.
- Tailwind tokens + semantic CSS keep the cinematic design centralized rather than copying exported utility-heavy HTML.
- Local artwork/fonts remove runtime third-party design-host dependence at the cost of a larger asset folder.
- Playlist transactions require a replica set; the development deployment and isolated test replica sets support them.
- Separate browser QA tooling is justified by the explicit responsive verification requirement.

## Verified documentation sources

- [Vite requirements](https://vite.dev/guide/)
- [Tailwind Vite integration](https://tailwindcss.com/docs/installation/using-vite)
- [Express 5 asynchronous error handling](https://expressjs.com/en/5x/guide/error-handling/)
