# Development

## Phase 2 development

All seven approved pages are integrated with the backend. Guest discovery stays public; private library/profile/history and persisted sessions require sign-in. Playback and recommendations remain simulated and labeled.

After setting MongoDB in ignored `server/.env`, run `node scripts/configure-auth.js`. It creates a strong local secret without printing it or overwriting existing credentials. Use `localhost` consistently for API and browser so SameSite cookies work; match CLIENT_URL exactly. Restart the API after environment changes.

`npm.cmd run test` now starts a temporary local MongoDB replica set through mongodb-memory-server, independently of `.env`. The first run downloads a MongoDB binary; subsequent runs reuse the cache. No destructive test points at your development database. The configured development MongoDB supports transactions, required for playlist mutations and session deletion.

Repository repair preserved original client Git history at `.git/phase2-client-backup/client.git` and the original root index beside it. Only the old client Git-link removal is staged; source remains unstaged. Do not restore or delete that backup casually. Proposed branch: `feat/phase2-auth-library`; commits remain subject to owner approval.

## Requirements

Node 24 LTS, npm and Git. MongoDB is optional for UI work but required for a successful readiness response. Do not replace MongoDB with a different database.

## Local setup

1. Run `npm install` in the repository root (or `npm ci` for the existing lockfile).
2. Copy the environment examples to untracked .env files if needed.
3. Set MONGODB_URI on the server to your authorized MongoDB instance; restart the API after changing it.
4. Run `npm run dev`. Use `npm.cmd` on PowerShell if script execution is blocked.
5. Open http://localhost:5173.

The shared development command uses concurrently with `-k` so stopping one process stops its sibling. Node's built-in watch mode replaces the need for nodemon.

## Environment

| Variable                             | Location | Behavior                                                                                        |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------------------------- |
| NODE_ENV                             | server   | development, test or production                                                                 |
| PORT                                 | server   | Integer 1–65535; default 5000                                                                   |
| MONGODB_URI                          | server   | Empty in development means unavailable; required in production                                  |
| CLIENT_URL                           | server   | Allowed browser origin; default http://localhost:5173                                           |
| YOUTUBE_API_KEY                      | server   | Server-only YouTube Data API v3 key; missing key returns explicit 503 `PROVIDER_NOT_CONFIGURED` |
| YOUTUBE_API_BASE_URL                 | server   | Allowlisted `https://www.googleapis.com/youtube/v3`                                             |
| YOUTUBE_SEARCH_CACHE_TTL_SECONDS     | server   | Integer 30–3600; default 600                                                                    |
| YOUTUBE_REQUEST_TIMEOUT_MS           | server   | Integer 1000–30000; default 10000                                                               |
| YOUTUBE_SEARCH_MAX_RESULTS           | server   | Integer 1–20; default 20                                                                        |
| JWT_ACCESS_SECRET                    | server   | At least 64 hexadecimal characters; generate with scripts/configure-auth.js                     |
| `JWT_ISSUER / JWT_AUDIENCE`          | server   | Defaults vybe-api / vybe-client; explicitly verified                                            |
| `ACCESS_TOKEN_TTL`                   | server   | 5m, 10m or 15m; default 15m                                                                     |
| `REFRESH_TOKEN_TTL_DAYS`             | server   | Absolute family lifetime, 1–7 days; default 7                                                   |
| `RECOMMENDATION_SERVICE_URL`         | server   | Internal Python FastAPI URL (default `http://127.0.0.1:8001`)                                   |
| `RECOMMENDATION_INTERNAL_TOKEN`      | server   | Shared secret header for `X-VYBE-Internal-Token` (`32+` chars required in production)           |
| `RECOMMENDATION_CONNECT_TIMEOUT_MS`  | server   | Connect/health deadline (`200–10000` ms; default `1000`)                                        |
| `RECOMMENDATION_QUERY_TIMEOUT_MS`    | server   | Single-step query / mutation timeout (`500–30000` ms; default `3000`)                           |
| `RECOMMENDATION_SEQUENCE_TIMEOUT_MS` | server   | Sequence lookahead timeout (`500–30000` ms; default `5000`)                                     |
| `RECOMMENDATION_RESEARCH_ROOT`       | server   | Optional override pointing to `research/` for audio & catalog verification                      |
| `VITE_API_BASE_URL`                  | client   | Public API URL, not a secret                                                                    |

Use http://localhost:5173 consistently for the browser and http://localhost:5000 for the API. Development Vite binds localhost; changing to 127.0.0.1 would also require matching CLIENT_URL and cookie-site changes. The API uses credentialed CORS and HTTP-only cookies and does not trust proxy headers.

## Checks

```sh
npm run lint
npm run test
npm run build
npm run format:check
npx playwright install chromium
npm run test:visual
npm run test:e2e
npm run test:phase3
npm run test:phase8
```

To run the full live recommendation experience locally in development:

1. Terminal 1: `npm.cmd run dev:rec` (starts `research/.venv/Scripts/python.exe -m src.serving` on `127.0.0.1:8001`)
2. Terminal 2: `npm.cmd run dev` (starts Express API `localhost:5000` and Vite client `localhost:5173`)

Playwright captures Home/Session at 1440×900, 1280×800, 768×1024, 390×844 and 360×800. Screenshots are in docs/design/screenshots. It checks image loads, console errors, horizontal overflow, mobile navigation and session interactions. These checks supplement visual inspection, not replace it.

The Phase 2 E2E command starts its own API on localhost:5011 and Vite on localhost:5178, with a temporary MongoDB replica set. It never loads server/.env. It seeds a fictional visual-test account and history only into that isolated database. The app-wide test API limit is raised to 2000/min to allow repeated captures; authentication limits are unchanged and standard limits are verified separately. All seven pages are captured at the same five sizes in docs/design/screenshots/phase2. Ports must be free; tests refuse to reuse an existing API.

Fixture tracks are materialized on an explicit save/add/session action through the allowlisted POST /tracks/fixtures API. No arbitrary provider metadata is accepted, no YouTube quota is consumed, and development history is not seeded into your real account. The internal fixture event service is exercised only by isolated tests.

## Troubleshooting

- Readiness 503: provide a valid MongoDB URI, confirm network access and MongoDB availability. Health 200 alone does not prove database connectivity.
- Port conflict (`EADDRINUSE`): `npm.cmd run dev` at the repository root already starts both API and frontend. Do not also run the server workspace separately. Stop the duplicate watcher with Ctrl+C in its terminal; retain the existing healthy instance. If using separate terminals instead, run `npm.cmd run dev:server` and `npm.cmd run dev:client` once each. Vite uses strict port 5173.
- PowerShell npm error: use npm.cmd; do not weaken global execution policy.
- Git ownership warning in a sandbox: use `git -c safe.directory='C:/Project/Vybe Music' status` for this workspace. Do not change global identity.
- Downloading Chromium needs network access. If unavailable, use the same viewport checklist manually in browser devtools and record the limitation.
- Asset import: `node scripts/import-artwork.js` optionally re-fetches the selected A exports' existing image URLs. Runtime rendering uses bundled local copies and does not need those hosts.

## Git workflow

Origin: https://github.com/Hun4er/Vybe-Music.git. Main branch; one repository. Review `git status`, `git diff`, ignored environment files and checks before staging. Do not commit or push without project owner approval. No history rewriting or force push. If origin already contains history, reconcile it explicitly before any initial push.

## Manual visual checks

Compare the approved reference to screenshots: compact sans-serif hero, purple accent, narrow sidebar, pill search/CTA, hero artwork, 16:9 player and right-hand queue. Check keyboard focus, Escape in dialogs, scroll to the last row above the persistent player and mobile drawer navigation.
