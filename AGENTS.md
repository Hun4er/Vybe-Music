# VYBE Music

- Phase 2 builds on Phase 1: MERN, JavaScript ES modules and JSX only. No TypeScript, Next.js, alternate databases or paid services.
- The owner approved all seven Phase 2 layouts. Authentication, profile, library, playlist, history and settings pages are integrated; preserve their shared design tokens and truthful fixture labels. Verification is recorded in docs/testing/PHASE_2_TEST_REPORT.md.
- Account/resource APIs require JWT configuration. Isolated MongoDB tests must never read the development .env. Playlist mutations and session deletion require replica-set transactions.
- Approved reference: docs/design/references/approved/vybe-approved-design.png. Use Concept A layout and Plus Jakarta Sans. Other concepts are archives.
- Preserve reference assets; no unauthorized design changes or destructive changes.
- npm workspaces: client and server. Do not create nested repositories.
- Keep UI, state, data and API concerns separate; add modules only with defined responsibilities.
- Mock recommendations and simulated playback must be explicitly labeled. Never fabricate AI scores or API connectivity.
- YouTube secrets belong on the server; never expose credentials, extract audio or hide a playing video.
- Environment examples contain placeholders only. No real .env files in Git.
- Run npm run lint, npm run test, npm run build; use npm.cmd in Windows PowerShell if needed.
- Run npm run test:visual and npm run test:e2e for UI/persistence changes. The latter starts an isolated temporary replica set and API; never point it at server/.env. Development uses localhost consistently for cookies and CORS.
- Add meaningful behavioral tests and verify responsive screens when changing UI.
- Avoid unnecessary dependencies; future Python engine remains a separately deployed service.
- Never commit, push, rewrite history, force-push or alter global Git identity without authorization.
