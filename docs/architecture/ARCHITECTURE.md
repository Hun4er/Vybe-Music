# Architecture

## Monorepo

One npm-workspace repository with client and server packages. JavaScript ES modules throughout; JSX only in React components. Root tooling supplies lint, test, formatting and shared dev orchestration. Exact versions and lockfile support reproducibility.

## Frontend

React Router owns navigation, AppLayout owns the persistent shell, pages compose focused components. Home and Session are implemented; Search, Queue, Library, History and Settings are placeholders as approved. Session/:id resolves the known demo session only.

Mock fixtures live in data/mockMusic.js. The three Zustand stores own distinct concerns:

- Player: track, bounded position/volume, playback state, queue/index.
- Session: ID, name, seed, mode, status, illustrative progression, memory-only save flag.
- UI: responsive navigation and dialog state.

The simulation timer is mounted once in AppLayout and cleans up on unmount. It never plays audio. Axios services provide a timeout-bound API boundary, currently unused by the mock UI. Do not mirror future server-owned data indiscriminately into Zustand.

## Backend

server.js loads/validates environment, starts HTTP, connects MongoDB and handles process signals. app.js is a testable factory without side effects. Routes, configuration, logging and errors are separate modules.

Express 5 forwards rejected async route promises to central error handling; no redundant async wrapper dependency. Readiness checks the Mongoose connection state AND sends an actual database ping. Failure returns 503; liveness is independent. No fabricated successful database response.

HTTP starts even if MongoDB is absent in development so UI work can proceed. Initial connection failure is logged without URI details; restart after correcting configuration. Production requires a URI, and readiness should gate traffic. Shutdown stops accepting HTTP connections, waits for initialization and disconnects MongoDB, with a 10-second deadline.

## Security

Helmet, exact-origin CORS, 16KB JSON limit, 120 API requests/minute/IP, no implicit proxy trust. Logs record request ID, method, status and timing, not query strings, bodies or credentials. Error responses contain safe codes/messages. No auth endpoints, cookies, secrets in client builds or persistent localStorage. Future deployment must review proxy trust, distributed rate limiting, auth and CORS against the actual topology.

## Database strategy

No premature schemas. Future collections:

- Users: account identity and preferences.
- Tracks: external music/video identity and permitted metadata.
- VibeSessions: seed, selected mode and session lifecycle.
- ListeningEvents: consented interaction history.
- Playlists and SavedTracks: user-curated references.
- Recommendations: explanation and ranking provenance.
- TrackFeatures: authorized feature vectors with dataset/model/version provenance.

No large audio files in MongoDB. Retention, consent, indexes and ownership boundaries require later design.

## Future integration

Browser → Node REST API → official YouTube APIs / independent recommendation service.
YouTube Data API keys stay server-side. A future visible IFrame Player API adapter will replace the mock player store actions; it must not extract audio, bypass ads, hide the player or simulate unsupported crossfade. Node will validate recommendation inputs/outputs, set service timeouts and distinguish unavailable inference from real results.

## Trade-offs

- Native dialog supplies modal focus management without another UI dependency.
- Tailwind tokens + semantic CSS keep the cinematic design centralized rather than copying exported utility-heavy HTML.
- Local artwork/fonts remove runtime third-party design-host dependence at the cost of a larger asset folder.
- No database models or recommendation endpoints before requirements are settled.
- Separate browser QA tooling is justified by the explicit responsive verification requirement.

## Verified documentation sources

- [Vite requirements](https://vite.dev/guide/)
- [Tailwind Vite integration](https://tailwindcss.com/docs/installation/using-vite)
- [Express 5 asynchronous error handling](https://expressjs.com/en/5x/guide/error-handling/)
