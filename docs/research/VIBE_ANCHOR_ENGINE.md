# Vibe Anchor Engine (`VibeAnchor`)

**Module:** [vibe_anchor.py](../../research/src/recommendation/context/vibe_anchor.py) | **Contract:** `VibeAnchorModel` in [mode_contracts.py](../../research/src/recommendation/mode_contracts.py)

## 1. Purpose

Pairwise music recommendation chains experience **cumulative emotional drift**: Track B fits Track A, Track C fits Track B, yet Track C may sit far outside Track A's initial mood or energy. The `VibeAnchorModel` locks the listener's initial musical & emotional context across an entire session until an explicit reseed or opt-in mode re-anchor occurs.

## 2. Persisted Fields (`ANCHOR_VERSION = "1.0.0"`)

- **Identity & Acoustic Reference:** `seed_recording_id`, `recording_group_id`, `acoustic_pca_ref_sha256` (SHA-256 of the rounded 32-dim PCA embedding vector).
- **Emotional Position & Uncertainty:** `predicted_valence`, `predicted_arousal`, `emotional_uncertainty_valence`, `emotional_uncertainty_arousal`, `reliability_tier` (`high` / `moderate` / `low` / `unavailable`), `ood_warning`. Missing emotions remain `null` (never imputed to `0.0`).
- **Energy & Provenance:** `rms_db_mean`, `tempo_bpm`, `feature_quality_flags`, `selected_mode` (`stay` / `deeper`), `selected_mood`, `progression_direction`, `created_at`.

## 3. Anchor Preservation & Validation

1. **Immutability:** `SessionManager.advance_session` preserves `original_anchor` across `accept_recommendation`, `simulated_playback_started`, `simulated_playback_completed`, `skip`, and `change_direction`.
2. **Compatibility Verification:** `validate_anchor_compatibility` verifies `anchor_version`, repository membership, non-failed status, and exact `acoustic_pca_ref_sha256` match.
3. **Explicit Reseed:** Only `explicit_reseed` (or `change_mode` with `anchor_policy="reanchor_current"`) constructs a new `VibeAnchorModel`.
