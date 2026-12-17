# Playback Eligibility & License Filtering (`server/src/services/playbackEligibility.service.js`)

## Legal License Gate & Local vs Public Policy

All `2,802` extracted real-music recordings (`1,802` DEAM + `1,000` FMA Small) were audited per recording across `canonical_tracks.parquet` and `research/configs/datasets.yaml` using deterministic allowlist + fail-closed rules (`classify_license_permissions()` in `research/src/serving/engine_loader.py` and `classifyLicensePermissions()` in `server/src/services/playbackEligibility.service.js`):

| Policy Bucket                                         | Count   | Local Non-Commercial Research | Public Commercial Streaming | Public Non-Commercial Only | Restrictions / Notes                                                        |
| ----------------------------------------------------- | ------- | ----------------------------- | --------------------------- | -------------------------- | --------------------------------------------------------------------------- |
| `local_research_only` (`DEAM`)                        | `1,802` | Eligible (`playable`)         | **Blocked**                 | **Blocked**                | Inherited DEAM `CC BY-NC` works; academic/research use only with citation   |
| `public_commercial_open` (`Public Domain Mark 1.0`)   | `13`    | Eligible (`playable`)         | Eligible                    | Eligible                   | FMA Small Public Domain Mark 1.0                                            |
| `public_commercial_with_attribution` (`CC BY/SA/ND`)  | `176`   | Eligible (`playable`)         | Eligible (with attribution) | Eligible                   | `120` CC BY + `43` CC BY-SA + `13` CC BY-ND (verbatim / no derivatives)     |
| `public_noncommercial_with_attribution` (`CC BY-NC*`) | `806`   | Eligible (`playable`)         | **Blocked**                 | Eligible (non-commercial)  | `76` CC BY-NC + `412` CC BY-NC-SA + `318` CC BY-NC-ND (verbatim)            |
| `restricted` (`Sampling Plus` variants)               | `5`     | **Blocked**                   | **Blocked**                 | **Blocked**                | `3` Sampling Plus + `2` Noncommercial Sampling Plus (`playback_restricted`) |
| `unknown` / missing / unverified                      | `0`     | **Blocked** (fail-closed)     | **Blocked**                 | **Blocked**                | Any empty, ambiguous, or `"All Rights Reserved"` license is denied playback |

- **Total Local Research Playable:** `2,797` (`1,802` DEAM + `995` FMA Small).
- **Total Public Commercial-Compatible (with attribution, verbatim for ND):** `189` FMA Small tracks.
- **Total Public Non-Commercial-Only (with attribution):** `806` FMA Small tracks.
- **Attribution Display:** Structured `licenseInfo.attributionText` is generated for every recording (`0` empty artist fields, `0` missing `source_url` fields in the `2,802` cohort) and displayed in `Session.jsx` and `GlobalPlayerShell.jsx` during active `research-audio` playback.

## Audio Streaming Security (`GET /api/v1/recommendations/audio/:recordingId`)

- **Param Validation:** Strict Zod schema regex `/^[a-z0-9_]+:[A-Za-z0-9_-]+$/` (`3..64` chars) blocks `.` / `/` traversal and malformed IDs (`400`).
- **Symlink-Safe Containment:** `resolveAuthorizedAudioFile()` resolves `fs.realpathSync()` on both `<researchRoot>/data/raw` and the target file, preventing symlink or junction escapes outside the research audio root.
- **Production Fail-Closed Guard:** Returns `403 LOCAL_RESEARCH_AUDIO_DISABLED` whenever `NODE_ENV === 'production'` unless `ALLOW_LOCAL_RESEARCH_AUDIO_STREAMING=true` is explicitly enabled; even then, `local_research_only` (`DEAM`) tracks remain denied in production (`403 PLAYBACK_RESTRICTED`).
- **Deployment Scope:** Intentionally unauthenticated **only** for local localhost non-commercial research streaming (`Access-Control-Allow-Origin` pinned strictly to `config.CLIENT_URL`, `Vary: Origin`, `Cross-Origin-Resource-Policy: cross-origin`, `X-Content-Type-Options: nosniff`). Authenticated session/recommendation routes continue to require valid JWT Bearer credentials (`401`).
- **RFC 9110 Byte Ranges:** Supports `bytes=start-end`, `bytes=start-`, and suffix `bytes=-suffixLength` (`206 Partial Content`), rejecting malformed/empty/multi-range/out-of-bounds headers cleanly with `416 Range Not Satisfiable` (`Content-Range: bytes */<size>`) and destroying streams on socket close or error.
