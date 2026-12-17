# VYBE Music

**Continue the feeling.**

An AI-powered, vibe-first music discovery and recommendation platform focused on emotional continuity, acoustic similarity and immersive listening experiences.

VYBE is a non-commercial research project. Phase 3–8 use a Spotify-inspired **audio-first hybrid playback architecture** paired with **live session-aware acoustic and emotional recommendations**: authorized HTML5 audio (`research-audio` `2,797` verified Creative Commons DEAM & FMA Small tracks plus `4` `local-audio` CC0 synth tracks) plays by default across routes without requiring a video view, while official YouTube Data API v3 search and embedded YouTube IFrame playback operate exclusively for optional `Switch to video` mode or YouTube-only tracks. **Stay in the Vibe** and **Go Deeper** buttons in Vibe Sessions connect live via Express (`/api/v1/vibe-sessions/*`) to VYBE's internal CPU-only FastAPI engine (`research/src/serving/`), populating `recommendationQueue` (distinct from user `manualQueue`) with ranked tracks, human-readable explanations, and `once_per_playback_occurrence` progression advancement. Five `Sampling Plus` FMA tracks are excluded as `playback_restricted`, and unmapped YouTube/fixture tracks never fabricate similarity scores. See [PHASE_9_READINESS.md](docs/research/PHASE_9_READINESS.md).

## Quick start

The seven approved screens are implemented as reusable React components. See [Phase 2 verification](docs/testing/PHASE_2_TEST_REPORT.md), [database design](docs/architecture/DATABASE_SCHEMA.md), [authentication](docs/architecture/AUTHENTICATION.md) and the [screen gallery](docs/design/screenshots/phase2/index.html).

For local account and YouTube discovery setup, configure MongoDB and `YOUTUBE_API_KEY` in `server/.env`, then run `node scripts/configure-auth.js` to generate a private signing secret without displaying it. MongoDB must support transactions (replica set or sharded deployment). Never paste secrets into client configuration.

Use Node.js 24 LTS and npm. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

```sh
npm install
npm run dev
```

Open http://localhost:5173. The API runs on http://localhost:5000.
For reproducible installation after checkout, use `npm ci`.

Copy `server/.env.example` to `server/.env` and `client/.env.example` to `client/.env` when overriding defaults. Set your MongoDB URI only in the server environment. With no URI, the API runs and readiness returns 503. No credentials are required for visual development. Never put API secrets in a `VITE_` variable.

## Commands

| Command                  | Purpose                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `npm install` / `npm ci` | Install both workspaces                                                              |
| `npm run dev`            | Run frontend and backend                                                             |
| `npm run dev:client`     | Run Vite independently                                                               |
| `npm run dev:server`     | Run Express with Node watch mode                                                     |
| `npm run dev:rec`        | Run internal Phase 8 Python FastAPI recommendation service (`127.0.0.1:8001`)        |
| `npm run lint`           | Check application and tooling JavaScript                                             |
| `npm run test`           | Run frontend, backend unit, and live Node-to-Python integration tests                |
| `npm run build`          | Build client into client/dist                                                        |
| `npm run format:check`   | Check formatting                                                                     |
| `npm run test:visual`    | Chromium responsive checks and screenshots                                           |
| `npm run test:e2e`       | Real account/persistence flows and seven responsive pages using isolated MongoDB     |
| `npm run test:phase3`    | Phase 3 YouTube discovery/playback/queue workflows and 10-viewport responsive checks |
| `npm run test:phase8`    | Phase 8 live Stay in the Vibe / Go Deeper / Range audio / fallback E2E workflows     |

Before browser checks: `npx playwright install chromium`.

## Implemented

- Responsive Home/Vibe Session, Search, Queue, Now Playing, Login, Registration, Profile, Library, Playlist, History, and Settings.
- Official server-side YouTube Data API v3 search (`GET /api/v1/music/search`, `GET /api/v1/music/tracks/:provider/:externalId`) with query normalization, TTL caching, in-flight deduplication, batched `videos.list` enrichment, and quota tracking.
- Unified hybrid playback architecture (`playbackManager.js`) decoupling independent HTML5 Audio (`audioEngine.js`) from optional official YouTube IFrame video (`videoEngine.js`), guaranteeing zero simultaneous playback.
- Collapsible Spotify-inspired Now Playing panel with large album artwork in audio mode, explicit `Switch to video` / `Switch to audio` controls for verified hybrid tracks, and video-only YouTube visibility enforcement (`>= 200×200px`).
- User-controlled playback queue (Play now, Play next, Add to queue, Remove, Reorder, Shuffle, Repeat off/queue/one) and authenticated real-track persistence across Saved Tracks, Playlists, Vibe Sessions, and observed Listening History.
- Locally bundled Plus Jakarta Sans and artwork reused from the selected A1/A2 exports.
- Separate Zustand authentication, player, session and UI stores; access token stays in memory, HTTP-only refresh cookie restores sign-in after reload.
- Argon2id accounts, rotating refresh sessions, strict validation and private ownership; saved tracks, playlists, session lifecycle, profile/preferences and password changes persist in MongoDB.
- Accessible labels, keyboard focus, native modal focus containment, reduced-motion support.
- Express security middleware, validated environment, bounded JSON requests, rate limiting, request IDs and sanitized logging.
- Mongoose adapter, actual dependency readiness ping, graceful shutdown.
- Health and readiness REST endpoints, unit/integration tests and browser checks.

## Stack

JavaScript ES modules and JSX; React, Vite, Tailwind CSS, React Router, Zustand, Axios, Motion for React, Lucide React; Node, Express, MongoDB/Mongoose, dotenv, Helmet, CORS, Express Rate Limit and Zod. ESLint, Prettier, Vitest, React Testing Library, Supertest and Playwright support development. Exact dependency versions are pinned in package manifests and package-lock.json.

## Structure

```text
client/          React application, local artwork, environment example
server/          Express application, configuration, middleware and tests
docs/
  design/        Design system, approved reference, archived exports, QA screenshots
  architecture/  Boundaries and decisions
  api/           Implemented endpoints
  research/      Planned recommendation contract
research/        Phases 4–7 CPU-only Python 3.12 dataset, feature extraction, emotion ML, core hybrid & Stay in the Vibe / Go Deeper research engine
scripts/         Optional selected-artwork import utility
tests/visual/    Browser checks
```

## Research direction

Future recommendation work will evaluate emotional compatibility, acoustic similarity, atmosphere, transition quality and session context across genre and language. Stay in the Vibe preserves atmosphere; Go Deeper increases immersion without necessarily making the music sadder. The future Python engine is independent of this application.

## Limitations

- Real recommendation coverage is bounded to `2,797` playable Creative Commons DEAM/FMA Small excerpts (`30s–45s`); zero Hindi/Bollywood or mainstream commercial audio tracks are indexed yet.
- Unmapped YouTube tracks and local CC0 synthetic tracks explicitly report unsupported status and cannot generate Stay in the Vibe or Go Deeper similarity scores.
- Live YouTube Data API v3 search requires configuring `YOUTUBE_API_KEY` in untracked `server/.env`; without it, search explicitly returns `503 PROVIDER_NOT_CONFIGURED`.
- YouTube-controlled loading, ads, and browser autoplay policies apply; gapless playback, crossfade, and background audio-only YouTube playback are intentionally not implemented.
- Personalized preference learning / user feedback re-ranking (Phase 9), scalable external independent audio providers (Phase 11), and Saraga cross-cultural extraction remain future work.
- Guest exploration stays in memory; saving private resources requires sign-in. Persisted sessions restore their seed, name, mood and mode; simulated playback position/queue progress is not recorded.
- Stateless access tokens can remain valid for up to 15 minutes after refresh-session revocation. Multi-tab concurrent refresh fails closed and may require sign-in again.
- The approved image shows the top portion of A1/A2. Lower sections follow the original A exports; responsive layouts are checked at five viewport sizes.
- Imported artwork is design-reference material, not verified official album artwork or a distribution license.
- This is a visual/architecture prototype, not a pixel-perfect claim or comprehensive accessibility certification.

See [development](docs/DEVELOPMENT.md), [design](docs/design/DESIGN.md), [architecture](docs/architecture/ARCHITECTURE.md), [API](docs/api/API.md), and [verification report](docs/PHASE1_REPORT.md).
