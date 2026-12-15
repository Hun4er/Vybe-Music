# VYBE Music

**Continue the feeling.**

An AI-powered, vibe-first music discovery and recommendation platform focused on emotional continuity, acoustic similarity and immersive listening experiences.

VYBE is a non-commercial research project. Phase 2 adds real accounts, private libraries, playlists, preferences and persistent vibe sessions to the approved Cinematic Immersive interface. **Recommendations and playback remain illustrative. History infrastructure accepts only internal development fixtures. There is no live music search, audio playback or AI inference.**

## Quick start

The seven approved screens are implemented as reusable React components. See [Phase 2 verification](docs/testing/PHASE_2_TEST_REPORT.md), [database design](docs/architecture/DATABASE_SCHEMA.md), [authentication](docs/architecture/AUTHENTICATION.md) and the [screen gallery](docs/design/screenshots/phase2/index.html).

For local account API setup, configure MongoDB in `server/.env`, then run `node scripts/configure-auth.js` to generate a private signing secret without displaying it. MongoDB must support transactions (replica set or sharded deployment). Never paste secrets into client configuration.

Use Node.js 24 LTS and npm. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

```sh
npm install
npm run dev
```

Open http://localhost:5173. The API runs on http://localhost:5000.
For reproducible installation after checkout, use `npm ci`.

Copy `server/.env.example` to `server/.env` and `client/.env.example` to `client/.env` when overriding defaults. Set your MongoDB URI only in the server environment. With no URI, the API runs and readiness returns 503. No credentials are required for visual development. Never put API secrets in a `VITE_` variable.

## Commands

| Command                  | Purpose                                                                          |
| ------------------------ | -------------------------------------------------------------------------------- |
| `npm install` / `npm ci` | Install both workspaces                                                          |
| `npm run dev`            | Run frontend and backend                                                         |
| `npm run dev:client`     | Run Vite independently                                                           |
| `npm run dev:server`     | Run Express with Node watch mode                                                 |
| `npm run lint`           | Check application and tooling JavaScript                                         |
| `npm run test`           | Run frontend and API behavior tests                                              |
| `npm run build`          | Build client into client/dist                                                    |
| `npm run format:check`   | Check formatting                                                                 |
| `npm run test:visual`    | Chromium responsive checks and screenshots                                       |
| `npm run test:e2e`       | Real account/persistence flows and seven responsive pages using isolated MongoDB |

Before browser checks: `npx playwright install chromium`.

## Implemented

- Responsive Home/Vibe Session plus Login, Registration, Profile, Library, Playlist, History and Settings. Only Search and Queue remain future-integration placeholders.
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
research/        Future research workspace (documentation only)
scripts/         Optional selected-artwork import utility
tests/visual/    Browser checks
```

## Research direction

Future recommendation work will evaluate emotional compatibility, acoustic similarity, atmosphere, transition quality and session context across genre and language. Stay in the Vibe preserves atmosphere; Go Deeper increases immersion without necessarily making the music sadder. The future Python engine is independent of this application.

## Limitations

- No real YouTube playback, API search, personalization, recommendation engine or production deployment.
- Guest exploration stays in memory; saving private resources requires sign-in. Persisted sessions restore their seed, name, mood and mode; simulated playback position/queue progress is not recorded.
- Stateless access tokens can remain valid for up to 15 minutes after refresh-session revocation. Multi-tab concurrent refresh fails closed and may require sign-in again.
- The approved image shows the top portion of A1/A2. Lower sections follow the original A exports; responsive layouts are checked at five viewport sizes.
- Imported artwork is design-reference material, not verified official album artwork or a distribution license.
- This is a visual/architecture prototype, not a pixel-perfect claim or comprehensive accessibility certification.

See [development](docs/DEVELOPMENT.md), [design](docs/design/DESIGN.md), [architecture](docs/architecture/ARCHITECTURE.md), [API](docs/api/API.md), and [verification report](docs/PHASE1_REPORT.md).
