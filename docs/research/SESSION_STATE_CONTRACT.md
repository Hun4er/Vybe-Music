# Session State & Event Advancement Contract

**Modules:** [mode_contracts.py](../../research/src/recommendation/mode_contracts.py), [session_state.py](../../research/src/recommendation/context/session_state.py), [state_validation.py](../../research/src/recommendation/context/state_validation.py)

## 1. Non-Mutating Queries vs Once-Per-Playback-Occurrence Advancement

- **Read-Only Queries (`VibeModeEngine.query`):** NEVER mutates `accepted_recording_history`, `queued_recording_ids`, `played_recording_ids`, `progression_step_count`, or `current_progression_target`.
- **Optimistic Revision Concurrency & Event Idempotency:** `SessionManager.advance_session(state, event)` validates `expected_state_revision == state.state_revision` (`StateRevisionError` on concurrent/stale callers) and ignores duplicate `event_id` deliveries via bounded `processed_event_ids` (`max = 200`).
- **Once-Per-Playback-Occurrence Policy (`progression_advancement_policy: "once_per_playback_occurrence"`):** Event-ID deduplication alone is insufficient if `accept_recommendation` (`event_id="a"`) and `simulated_playback_completed` (`event_id="b"`) occur for the same listening step. `SessionManager` resolves a `playback_occurrence_id` (explicit `event.playback_occurrence_id`, explicit replay token when `is_explicit_replay=True`, or active same-recording occurrence key) and advances `progression_step_count` and `current_progression_target` **at most once per `playback_occurrence_id`**. Subsequent events sharing that occurrence update playback telemetry without double-stepping Go Deeper or duplicating `accepted_recording_history`.

## 2. Bounded History Caps

- `accepted_recording_history <= 50`, `queued_recording_ids <= 30`, `played_recording_ids <= 50`, `skipped_recording_ids <= 30`, `recent_artists <= 20`, `processed_event_ids <= 200`, `advanced_occurrence_ids <= 200`.

## 3. Lifecycle Stages & Event Mapping (`SessionEventModel`)

| Lifecycle Action / Event Type                        | Mutates Queue/History?                                                | Advances Progression Target?                                                   | Phase 8 MERN Trigger                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| _Recommendation generation_ (`VibeModeEngine.query`) | No (strictly read-only)                                               | Never                                                                          | Panel load / refresh                                                       |
| `queue_recommendation`                               | Appends `queued_recording_ids` only                                   | Never                                                                          | "Add to queue" / "Play next"                                               |
| `accept_recommendation`                              | Appends `accepted_recording_history`, sets active occurrence          | **At most once** per `playback_occurrence_id`                                  | Listener clicks recommended track                                          |
| `simulated_playback_started`                         | Appends `played_recording_ids`, binds `active_playback_occurrence_id` | Never                                                                          | Player `play` event starts                                                 |
| `simulated_playback_completed`                       | Appends `played_recording_ids` (and accepted if new occurrence)       | **Only if occurrence not already advanced** (unless `is_explicit_replay=True`) | Qualifying observed `complete` (`>= min(20s, 0.5*dur)` or `ratio >= 0.70`) |
| `skip`                                               | Appends `skipped_recording_ids` + `excluded_recording_ids`            | Never                                                                          | Early skip (`Next` / remove active track)                                  |
| `explicit_reseed`                                    | Resets `original_anchor` & `advanced_occurrence_ids`                  | Resets `progression_step_count = 0`                                            | `POST /api/v1/vibe-sessions/:id/reseed`                                    |
| `change_mode` / `change_direction`                   | Updates mode/direction & recalculates bounded target                  | Never bumps `progression_step_count`                                           | `POST /api/v1/vibe-sessions/:id/mode`                                      |

## 4. Phase 8 MERN Enforcement (`SessionEventReceipt`)

Express enforces `once_per_playback_occurrence` durably in MongoDB via `SessionEventReceipt` unique index `(sessionId, eventId)` plus partial unique index `(sessionId, playbackOccurrenceId)` where `progressionAdvanced: true`. Transport-only lifecycle events (`pause`, `resume`, `fail`) and non-qualifying completions (`< min(20s, 0.5*dur)` and `< 0.70`) log telemetry without advancing `progression_step_count`.
