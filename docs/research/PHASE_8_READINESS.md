# Phase 8 Integration Readiness — Mode Serving & MERN Connection

**Exported Contract Artifact:** [phase8_mode_contract.json](../../research/data/recommendations/phase8_mode_contract.json) (`contract_version: 2.0.0`, `corpus_size: 2,802`, `4` verified sample DEAM/FMA responses)  
**Pydantic Contracts:** [mode_contracts.py](../../research/src/recommendation/mode_contracts.py) | **Lifecycle Spec:** [SESSION_STATE_CONTRACT.md](SESSION_STATE_CONTRACT.md)

## 1. Service Boundary Architecture

Phase 7 keeps `VibeModeEngine` cleanly decoupled from Node.js and MongoDB:

```text
React VibeSession UI -> Express API (/api/v1/sessions/:id/recommendations) -> Python Service (VibeModeEngine)
```

Node.js handles JWT authentication, MongoDB persistence, audio-first/YouTube playback resolution, and timeout-guarded proxy calls (`2,000 ms` budget).

## 2. Clean 6-Stage Phase 8 Event & State Distinction

Phase 8 MERN integration MUST separate these six distinct actions:

1. **Recommendation generation (`VibeModeEngine.query`):** Read-only; supplies top-k + lookahead without touching session history or targets.
2. **Queue insertion (`queue_recommendation`):** Tracks queued IDs only (`queued_recording_ids`); never advances progression.
3. **Recommendation acceptance (`accept_recommendation`):** Records user acceptance tied to a `playback_occurrence_id`.
4. **Actual playback start (`simulated_playback_started`):** Binds `active_playback_occurrence_id` and records `played_recording_ids`; never advances progression.
5. **Playback completion (`simulated_playback_completed`):** Advances Go Deeper target **only** if that `playback_occurrence_id` has not already advanced (or `is_explicit_replay=True` is set for an intentional replay).
6. **Progression target advancement:** Explicitly gated by `progression_advancement_policy: "once_per_playback_occurrence"`, emotional reliability `>= 0.50`, and optimistic `expected_state_revision` concurrency (`StateRevisionError` on concurrent writes).

## 3. Honest Availability & Latency Guarantees

- Warm single-step P95 `<= 40.95 ms < 250 ms`; greedy 3-step P95 `99.39 ms`; peak RSS `< 500 MB`.
- `UnsupportedSeedResponse` (`UNSUPPORTED_SEED_UNKNOWN_ID`, `UNSUPPORTED_MISSING_FEATURES`, `AMBIGUOUS_RECORDING_IDENTITY`) and `playback_mapping_status` keep research eligibility explicitly separate from streamable playback availability. Unsupported YouTube catalog searches never fabricate acoustic/emotional scores.

> [!NOTE]
> **Phase 8 Integration Completed:** This contract has been live-integrated in Phase 8 via `research/src/serving/` (`127.0.0.1:8001`), `server/src/services/sessionOrchestrator.service.js`, `server/src/routes/recommendation.routes.js`, and `client/src/store/{sessionStore,playerStore}.js`. See [../architecture/RECOMMENDATION_SERVICE.md](../architecture/RECOMMENDATION_SERVICE.md) and [PHASE_9_READINESS.md](PHASE_9_READINESS.md).
