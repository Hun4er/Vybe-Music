# Development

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

| Variable          | Location | Behavior                                                       |
| ----------------- | -------- | -------------------------------------------------------------- |
| NODE_ENV          | server   | development, test or production                                |
| PORT              | server   | Integer 1–65535; default 5000                                  |
| MONGODB_URI       | server   | Empty in development means unavailable; required in production |
| CLIENT_URL        | server   | Allowed browser origin; default http://localhost:5173          |
| YOUTUBE_API_KEY   | server   | Reserved, not consumed in Phase 1                              |
| VITE_API_BASE_URL | client   | Public API URL, not a secret                                   |

Use the localhost frontend URL when testing API CORS. Browser checks use 127.0.0.1 but do not call live APIs. If switching browser origins, update CLIENT_URL explicitly. The API currently has no credentials/cookies and does not trust proxy headers.

## Checks

```sh
npm run lint
npm run test
npm run build
npm run format:check
npx playwright install chromium
npm run test:visual
```

Playwright captures Home/Session at 1440×900, 1280×800, 768×1024, 390×844 and 360×800. Screenshots are in docs/design/screenshots. It checks image loads, console errors, horizontal overflow, mobile navigation and session interactions. These checks supplement visual inspection, not replace it.

## Troubleshooting

- Readiness 503: provide a valid MongoDB URI, confirm network access and MongoDB availability. Health 200 alone does not prove database connectivity.
- Port conflict: stop the process you own or choose another API port and update the public client URL. Vite uses strict port 5173.
- PowerShell npm error: use npm.cmd; do not weaken global execution policy.
- Git ownership warning in a sandbox: use `git -c safe.directory='C:/Project/Vybe Music' status` for this workspace. Do not change global identity.
- Downloading Chromium needs network access. If unavailable, use the same viewport checklist manually in browser devtools and record the limitation.
- Asset import: `node scripts/import-artwork.js` optionally re-fetches the selected A exports' existing image URLs. Runtime rendering uses bundled local copies and does not need those hosts.

## Git workflow

Origin: https://github.com/Hun4er/Vybe-Music.git. Main branch; one repository. Review `git status`, `git diff`, ignored environment files and checks before staging. Do not commit or push without project owner approval. No history rewriting or force push. If origin already contains history, reconcile it explicitly before any initial push.

## Manual visual checks

Compare the approved reference to screenshots: compact sans-serif hero, purple accent, narrow sidebar, pill search/CTA, hero artwork, 16:9 player and right-hand queue. Check keyboard focus, Escape in dialogs, scroll to the last row above the persistent player and mobile drawer navigation.
