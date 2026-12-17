# Node.js to Python Integration (`server/src/services/recommendationEngine.client.js`)

## Communication Model

The Express backend acts as the authoritative public API gateway, owning JWT auth, user/session ownership, MongoDB persistence, and safe client error shaping. The Node.js client communicates exclusively with the internal Python FastAPI service over localhost HTTP.

## Client Policies & Fault Bounds

- **Configuration (`server/src/config/env.js`):**
  - `RECOMMENDATION_SERVICE_URL` (default `http://127.0.0.1:8001`)
  - `RECOMMENDATION_INTERNAL_TOKEN` (dev default placeholder; minimum `32` chars required in `NODE_ENV=production`)
  - `RECOMMENDATION_CONNECT_TIMEOUT_MS` (`1000` ms)
  - `RECOMMENDATION_QUERY_TIMEOUT_MS` (`3000` ms)
  - `RECOMMENDATION_SEQUENCE_TIMEOUT_MS` (`5000` ms)
- **Correlation:** Attaches `X-Correlation-Id` and `X-VYBE-Internal-Token` to every internal call.
- **Retry Safety:** Only read-only methods (`healthReady`, `getEngineInfo`, `getCatalog`, `validateRecordings`, `queryRecommendations`, `planSequence`) retry at most once on transient `503`/`504` failures. Mutating state-transition calls (`initializeSession`, `advanceSession`, `changeMode`, `reseedSession`) never retry blindly.
- **Typed Error Mapping:** Internal FastAPI errors map cleanly to public `ApiError` responses without leaking internal traces or tokens (`409 STATE_REVISION_CONFLICT`, `422 UNSUPPORTED_SEED_RECORDING`, `503 RECOMMENDATION_ENGINE_UNAVAILABLE`, `504 RECOMMENDATION_ENGINE_TIMEOUT`).
