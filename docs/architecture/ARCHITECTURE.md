# Architecture

## Phase 8 Live Recommendation Serving & Intelligent Queue (`research/src/serving/`, `server/src/services/`, `client/src/store/`)

Phase 8 connects the offline Phase 6/7 `VibeModeEngine` cleanly to the live MERN application without altering YouTube visibility compliance or audio-first playback continuity:

- **Internal Python Microservice (`research/src/serving/`):** Single-worker FastAPI + Uvicorn service bound to `127.0.0.1:8001`, protected by `X-VYBE-Internal-Token` (`hmac.compare_digest`), payload-size caps (`413`), and preloaded lifespan `VibeModeEngine` (`3215.85 ms` cold start, `247.20 MB` peak RSS). See [RECOMMENDATION_SERVICE.md](RECOMMENDATION_SERVICE.md).
- **Authoritative Node Orchestration (`server/src/services/`):** MongoDB (`VibeSession`, `Track`, `RecordingMapping`, `SessionEventReceipt`) remains the source of truth for ownership and state revisions (`stateRevision`). `sessionOrchestrator.service.js`, `recordingIdentity.service.js`, and `playbackEligibility.service.js` distinguish verified `research-audio` (`2,797` playable CC works) from `5` `Sampling Plus` restricted tracks (`403 PLAYBACK_RESTRICTED`) and unmapped YouTube/fixture tracks (`supported: false`), enforce HTTP `Range`/`206` streaming (`Cross-Origin-Resource-Policy: cross-origin`), and apply Phase 7's `once_per_playback_occurrence` progression rule strictly on qualifying playback completions. See [NODE_PYTHON_INTEGRATION.md](NODE_PYTHON_INTEGRATION.md) and [SESSION_ORCHESTRATION.md](SESSION_ORCHESTRATION.md).
- **Frontend Intelligent Queue & Race Safety (`client/src/`):** `playerStore` cleanly separates `manualQueue` from `recommendationQueue` (playing manual items first and preserving them across Stay <-> Deeper mode switches) with stable `playbackOccurrenceId` tracking and low-water refill (`<= 3`). `sessionStore` connects **Stay in the Vibe** and **Go Deeper** (with Acoustic Immersion default + `Calmer` / `Energetic` / `Uplifting` / `Reflective` directions) via `recommendationApi.js` using `AbortController` race cancellation and graceful 503 degradation. See [INTELLIGENT_QUEUE.md](INTELLIGENT_QUEUE.md) and [PLAYBACK_EVENT_LIFECYCLE.md](PLAYBACK_EVENT_LIFECYCLE.md).

## Phase 7 Stay in the Vibe & Go Deeper sequence intelligence (`research/src/recommendation/{context,progression,sequencing,modes}/`)

Phase 7 transforms VYBE's offline pairwise recommendation scorer into a stateful, sequence-aware research engine (`mode_algorithm_version: 0.7.0`) still strictly decoupled from MERN and YouTube playback:

- **Vibe Anchor & Session Context (`src/recommendation/context/`):** `VibeAnchorModel` anchors initial emotional coordinates and SHA-256 PCA identity (`ANCHOR_VERSION = 1.0.0`). `SessionManager` provides immutable copy-on-write state advancement (`SessionEventModel` with `state_revision` concurrency and bounded idempotent `processed_event_ids`), keeping `VibeModeEngine.query()` completely non-mutating.
- **Drift Control & Bounded Progression (`src/recommendation/progression/`):** `assess_drift_and_adjust_weights` monitors anchor drift (`0.22` soft / `0.32` hard restoration triggers). `GoDeeper` supports conservative acoustic exploration (`acoustic_immersion` default) alongside bounded directional progression (`calmer`, `energetic`, `uplifting`, `reflective`, `custom_target`), projection caps (`<= 0.45` cumulative displacement), saturation freezing, confidence-aware fallback, and strict exclusion of experimental dynamic valence.
- **Sequencing, Fallbacks & Phase 8 Contract (`src/recommendation/sequencing/`, `modes/`):** `SequencePlanner` supports deterministic greedy planning (`default`, `~78.9 ms` 3-step mean) and opt-in bounded beam search (`~338.7 ms` 3-step mean), a 4-level fallback hierarchy (`LEVEL_1_PREFERRED` through `LEVEL_4_LIMITED_CANDIDATES`), and exports `phase8_mode_contract.json` (`PHASE_8_READINESS.md`).

## Phase 6 core recommendation & emotion intelligence (`research/src/{models,recommendation,evaluation}/`)

Phase 6 builds VYBE's offline, provider-independent research intelligence layer strictly decoupled from MongoDB and live YouTube streams:

- **Static & Causal Dynamic Emotion Modeling (`src/models/`):** Trains and compares `Mean`, `Ridge`, `ElasticNet`, `RandomForest`, and `HistGradientBoosting` regressors across DEAM (`1,261 / 270 / 271` splits) and `129,995` causal 2 Hz dynamic windows. Selected static `HistGradientBoostingRegressor` models predict valence/arousal with explicit OOD detection (`131` FMA OOD flags) and qualitative uncertainty tiers across all `2,802` tracks, keeping FMA human labels strictly `null`. Causal dynamic valence remains experimental (`mean_trajectory_pearson = 0.077`).
- **Hybrid Similarity & Explainability (`src/recommendation/`):** Computes 5-group confidence-weighted acoustic similarity (circular harmonic + half/double-time rhythmic awareness), weighted V/A emotional compatibility, directional closing-to-opening transition compatibility (`56` true vs `2,746` excerpt boundaries), deterministic tie-broken ranking (`~31.9 ms` warm exact query latency), explicit unsupported-seed codes, and deterministic rule-based explanations. Exports `phase7_recommendation_contract.json` without yet implementing Stay in the Vibe / Go Deeper UI policies. See [PHASE_7_READINESS.md](../research/PHASE_7_READINESS.md).

## Phase 5 acoustic & emotional feature extraction (`research/src/features/`)

Phase 5 extends the offline CPU-only Python `3.12.10` research pipeline with single-pass `soundfile` + `librosa 1.0.1` feature extraction (`22,050 Hz` mono, unnormalized amplitude dynamics preserved before energy extraction, `PipelineLock` + `ResourceGuard` active):

- **Shared STFT / Mel / HPSS core:** Extracts `212` deterministic physical/spectral/timbral/harmonic/rhythmic/temporal features per recording plus `5s / 2.5s` sliding temporal windows (`47,365` rows), opening/closing transition boundary descriptors (`true_boundary` vs `dataset_excerpt`), DEAM emotion trajectories, and causal `2s` audio-emotion alignment (`129,995` rows across `1,802` DEAM tracks).
- **Training-only normalization & Approach A embeddings:** Fits `log1p` + standard scaling and `PCA-32` (`engineered_pca_v1`, `74.9102%` explained variance) exclusively on the `2,052` training real-music rows (`1,261` DEAM + `791` FMA Small) with zero emotion target leakage (`0` NaN/Inf, `0` constant columns). Heavyweight pretrained neural models (`MERT-v1-95M`, `OpenL3`, `YAMNet`) remain explicitly deferred by owner approval.
- **Unified Phase 6 input contract:** Exports `research/data/features/unified/phase6_feature_inputs.parquet` (`2,802` rows × `492` columns) and `phase6_feature_input_contract.json` cleanly decoupled from MongoDB `Track` documents. See [PHASE_6_READINESS.md](../research/PHASE_6_READINESS.md).

## Phase 4 research data pipeline (`research/`)

Phase 4 establishes an offline, CPU-only Python 3.12 data engineering pipeline decoupled from the Node/React MERN application:

- **No runtime microservice yet:** Operates via reproducible CLI commands (`python -m src.cli ...`) under `research/` with no PyTorch/GPU dependencies and no automatic changes to Windows OS settings.
- **Registry-driven acquisition & safety guards:** `configs/datasets.yaml` and `configs/preprocessing.yaml` enforce a `4.0 GB` process-tree RSS cap (`psutil`), `2.0 GB` minimum available RAM floor, `5.0 GB` disk floor, numerical thread caps (`= 1`), max 2 workers (`1` default), `PipelineLock` mutual exclusion, Zip Slip protection, checksum verification (`sha256` / `sha1` / `md5`), HTTP `Range` `.part` resume (`resume_state.json`), and explicit approval before downloads > 50 MB.
- **Validated corpus & Phase 5 input contract:** Adapters (`mtg_jamendo`, `deam`, `fma`, `saraga`, `local_cc0_audio`, `curated_multilingual`) normalize records to `CanonicalTrack` + `EmotionAnnotationRecord`, producing `canonical_tracks.parquet` (`9,900` tracks), chunked `dynamic_annotations.parquet` (`129,995` 2 Hz DEAM rows), track-weighted leakage-checked splits (`7,703 / 1,087 / 1,110` across `train / validation / test`), `provider_mappings.json`, and `phase5_feature_inputs.parquet` (`9,796` real audio tracks + `4` CC0 WAVs). `saraga_hindustani` is preserved at `801,112,064 B` (`.part`) and deferred by owner approval until cross-cultural evaluation. See [PHASE_5_READINESS.md](../research/PHASE_5_READINESS.md).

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
