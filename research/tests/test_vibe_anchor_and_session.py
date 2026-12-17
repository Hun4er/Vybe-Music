from __future__ import annotations

import numpy as np
import pytest

from src.recommendation.context.recent_history import MAX_ACCEPTED_HISTORY
from src.recommendation.context.session_state import SessionManager
from src.recommendation.context.state_validation import StateRevisionError, validate_session_state
from src.recommendation.context.vibe_anchor import (
    ANCHOR_VERSION,
    create_vibe_anchor,
    validate_anchor_compatibility,
)
from src.recommendation.engine import RecommendationEngine
from src.recommendation.feature_repository import FeatureRepository, classify_acoustic_feature_group
from src.recommendation.mode_contracts import ModeRecommendationRequest, SessionEventModel
from src.recommendation.modes.registry import VibeModeEngine
from src.utils.config import load_pipeline_configs


def make_synthetic_repo(num_tracks: int = 16) -> FeatureRepository:
    feature_order = [
        "rms_db_mean",
        "rms_db_std",
        "tempo_bpm",
        "onset_density_per_sec",
        "rhythmic_regularity",
        "tempo_stability",
        "spectral_centroid_mean",
        "mfcc_1_mean",
        "chroma_mean_1",
        "estimated_key_index",
        "temporal_rms_slope",
    ]
    buckets: dict[str, list[int]] = {g: [] for g in ("spectral_timbral", "dynamics", "harmonic", "rhythm", "temporal")}
    for i, c in enumerate(feature_order):
        g = classify_acoustic_feature_group(c)
        if g in buckets:
            buckets[g].append(i)
    group_indices = {k: np.array(v, dtype=np.int64) for k, v in buckets.items()}

    rng = np.random.default_rng(7)
    track_ids = [f"synth:{i}" for i in range(num_tracks)]
    id_to_idx = {tid: i for i, tid in enumerate(track_ids)}
    norm_matrix = rng.normal(0.0, 0.35, size=(num_tracks, len(feature_order))).astype(np.float64)
    # Keep track 0 & 1 close acoustically; make track 2 far
    norm_matrix[1] = norm_matrix[0] + 0.05
    pca_matrix = rng.normal(0.0, 0.4, size=(num_tracks, 32)).astype(np.float64)
    pca_matrix[1] = pca_matrix[0] + 0.04

    # Valence & arousal grid across [-0.6, 0.6]
    valences = np.linspace(-0.30, 0.30, num_tracks, dtype=np.float64)
    arousals = np.linspace(0.45, -0.45, num_tracks, dtype=np.float64)
    # Track 0: neutral-warm (0.05, 0.40)
    valences[0], arousals[0] = 0.05, 0.40
    # Tracks 1..5 inside anchor region & progressively calmer
    valences[1], arousals[1] = 0.06, 0.32
    valences[2], arousals[2] = 0.04, 0.22
    valences[3], arousals[3] = 0.05, 0.12
    valences[4], arousals[4] = 0.06, 0.02
    valences[5], arousals[5] = 0.03, -0.08
    # Track 6 outside max stay radius (> 0.55 away from 0), drifted high
    valences[6], arousals[6] = -0.55, -0.40
    # Track 7 has missing emotion (NaN) -> tests missing emotion fallback
    valences[7], arousals[7] = np.nan, np.nan
    # Track 8 has low reliability tier
    valences[8], arousals[8] = 0.05, 0.28

    has_pred = np.isfinite(valences) & np.isfinite(arousals)
    tiers = ["high"] * num_tracks
    tiers[8] = "low"
    tiers[7] = "unavailable"
    ood = np.zeros(num_tracks, dtype=bool)
    ood[8] = True

    meta = {}
    for i, tid in enumerate(track_ids):
        art = "Unknown Artist" if i in (9, 10) else f"Artist_{i % 6}"
        meta[tid] = {
            "title": f"Synth Track {i}",
            "artists": [art],
            "genres": ["Electronic" if i % 2 == 0 else "Ambient"],
            "language": None,
            "duration_seconds": 30.0,
        }

    closing_vec = rng.normal(0.0, 0.25, size=(num_tracks, 25)).astype(np.float64)
    opening_vec = closing_vec.copy() + 0.03

    return FeatureRepository(
        track_ids=track_ids,
        id_to_idx=id_to_idx,
        recording_group_ids=[f"grp_{i}" if i != 11 else "grp_0" for i in range(num_tracks)],
        dataset_ids=["deam" if i < 10 else "fma_small" for i in range(num_tracks)],
        dataset_splits=["train" if i < 10 else "validation" for i in range(num_tracks)],
        processing_statuses=["valid"] * num_tracks,
        quality_flags=["clean"] * num_tracks,
        boundary_statuses=["true_boundary" if i % 2 == 0 else "dataset_excerpt" for i in range(num_tracks)],
        boundary_confidences=np.full(num_tracks, 0.70, dtype=np.float64),
        feature_schema_version="1.0.0",
        feature_order=feature_order,
        group_indices=group_indices,
        norm_matrix=norm_matrix,
        pca_matrix=pca_matrix,
        chroma_matrix=np.full((num_tracks, 12), 0.25, dtype=np.float64),
        tonnetz_matrix=np.full((num_tracks, 6), 0.10, dtype=np.float64),
        estimated_key_indices=np.zeros(num_tracks, dtype=np.int64),
        estimated_modes=np.ones(num_tracks, dtype=np.int64),
        estimated_key_confs=np.full(num_tracks, 0.75, dtype=np.float64),
        tempo_bpms=np.full(num_tracks, 100.0, dtype=np.float64),
        rhythmic_regularities=np.full(num_tracks, 0.80, dtype=np.float64),
        onset_densities=np.full(num_tracks, 3.0, dtype=np.float64),
        tempo_stabilities=np.full(num_tracks, 0.85, dtype=np.float64),
        rms_db_means=np.full(num_tracks, -19.0, dtype=np.float64),
        closing_vectors=closing_vec,
        opening_vectors=opening_vec,
        closing_silence=np.full(num_tracks, 0.02, dtype=np.float64),
        opening_silence=np.full(num_tracks, 0.02, dtype=np.float64),
        closing_tempo=np.full(num_tracks, 100.0, dtype=np.float64),
        opening_tempo=np.full(num_tracks, 100.0, dtype=np.float64),
        closing_emo=np.full((num_tracks, 2), np.nan, dtype=np.float64),
        opening_emo=np.full((num_tracks, 2), np.nan, dtype=np.float64),
        pred_valence=valences,
        pred_arousal=arousals,
        has_pred_emotion=has_pred,
        ood_warnings=ood,
        reliability_tiers=tiers,
        uncertainty_val_margins=np.full(num_tracks, 0.15, dtype=np.float64),
        uncertainty_aro_margins=np.full(num_tracks, 0.15, dtype=np.float64),
        emotion_model_version="0.6.0-synth",
        human_valence=np.where(np.arange(num_tracks) < 10, 0.90, np.nan),
        human_arousal=np.where(np.arange(num_tracks) < 10, -0.90, np.nan),
        has_human_emotion=(np.arange(num_tracks) < 10),
        metadata_by_id=meta,
        provider_status_by_id={tid: "research_only:test" for tid in track_ids},
        ambiguous_track_ids={"synth:ambig"},
        all_canonical_ids=set(track_ids) | {"synth:deferred"},
    )


def test_vibe_anchor_immutability_compatibility_and_reseed() -> None:
    repo = make_synthetic_repo()
    configs = load_pipeline_configs()
    anchor = create_vibe_anchor(repo=repo, seed_idx=0, selected_mode="stay")
    assert anchor.anchor_version == ANCHOR_VERSION
    assert anchor.seed_recording_id == "synth:0"
    ok, _ = validate_anchor_compatibility(anchor, repo)
    assert ok

    bad_ver = anchor.model_copy(update={"anchor_version": "0.1.0"})
    ok_v, msg_v = validate_anchor_compatibility(bad_ver, repo)
    assert not ok_v and "version" in msg_v.lower()

    bad_hash = anchor.model_copy(update={"acoustic_pca_ref_sha256": "deadbeef"})
    ok_h, msg_h = validate_anchor_compatibility(bad_hash, repo)
    assert not ok_h and "checksum" in msg_h.lower()

    # Missing emotion anchor keeps None (never 0.0 neutral)
    missing_anchor = create_vibe_anchor(repo=repo, seed_idx=7, selected_mode="stay")
    assert missing_anchor.predicted_valence is None
    assert missing_anchor.predicted_arousal is None
    assert missing_anchor.reliability_tier == "unavailable"

    mgr = SessionManager(repo=repo, configs=configs)
    s0 = mgr.create_session(seed_recording_id="synth:0", mode="stay")
    s1 = mgr.advance_session(
        s0,
        SessionEventModel(
            event_id="ev-1",
            session_id=s0.session_id,
            expected_state_revision=0,
            event_type="accept_recommendation",
            recording_id="synth:2",
        ),
    )
    assert s1.state_revision == 1
    assert s1.current_recording_id == "synth:2"
    assert s1.original_anchor.seed_recording_id == "synth:0"  # Original anchor preserved!

    # Explicit reseed replaces original anchor cleanly
    s2 = mgr.advance_session(
        s1,
        SessionEventModel(
            event_id="ev-2",
            session_id=s1.session_id,
            expected_state_revision=1,
            event_type="explicit_reseed",
            recording_id="synth:3",
        ),
    )
    assert s2.state_revision == 2
    assert s2.original_anchor.seed_recording_id == "synth:3"
    assert s2.accepted_recording_history == ["synth:3"]


def test_session_non_mutating_query_idempotency_revision_and_bounded_history() -> None:
    repo = make_synthetic_repo(num_tracks=65)
    configs = load_pipeline_configs()
    mode_engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=configs), configs=configs)

    state = mode_engine.create_session_state(
        seed_recording_id="synth:0",
        mode="deeper",
        progression_direction="calmer",
        progression_strength="moderate",
    )
    snap_json = state.model_dump_json()

    # Querying recommendations must NEVER mutate SessionState
    _ = mode_engine.query(
        ModeRecommendationRequest(
            mode="deeper",
            seed_recording_id="synth:0",
            progression_direction="calmer",
            requested_top_k=5,
            planning_horizon=3,
        ),
        session_state=state,
    )
    assert state.model_dump_json() == snap_json

    # Explicit advancement + idempotent replay protection
    ev1 = SessionEventModel(
        event_id="unique-accept-1",
        session_id=state.session_id,
        expected_state_revision=0,
        event_type="accept_recommendation",
        recording_id="synth:1",
    )
    s1 = mode_engine.advance_state(state, ev1)
    assert s1.state_revision == 1
    assert s1.progression_step_count == 1
    target_after_s1 = s1.current_progression_target.target_arousal

    # Replaying identical event_id is a no-op (never double-advances target)
    s1_replay = mode_engine.advance_state(s1, ev1)
    assert s1_replay.state_revision == 1
    assert s1_replay.current_progression_target.target_arousal == target_after_s1

    # Stale revision raises StateRevisionError for new event_ids
    with pytest.raises(StateRevisionError):
        mode_engine.advance_state(
            s1,
            SessionEventModel(
                event_id="unique-accept-2-stale",
                session_id=state.session_id,
                expected_state_revision=0,
                event_type="accept_recommendation",
                recording_id="synth:2",
            ),
        )

    # Direction change preserves history & recalculates target without advancing progression_step_count
    s2 = mode_engine.advance_state(
        s1,
        SessionEventModel(
            event_id="ev-dir-change",
            session_id=s1.session_id,
            expected_state_revision=1,
            event_type="change_direction",
            new_direction="energetic",
        ),
    )
    assert s2.progression_step_count == 1
    assert s2.progression_direction == "energetic"
    assert s2.accepted_recording_history == ["synth:0", "synth:1"]

    # Mode switching deeper -> stay supports keep_original vs reanchor_current
    s_stay_keep = mode_engine.advance_state(
        s2,
        SessionEventModel(
            event_id="ev-mode-stay-keep",
            session_id=s2.session_id,
            expected_state_revision=2,
            event_type="change_mode",
            new_mode="stay",
            anchor_policy="keep_original",
        ),
    )
    assert s_stay_keep.original_anchor.seed_recording_id == "synth:0"
    assert s_stay_keep.current_progression_target is None

    s_stay_reanchor = mode_engine.advance_state(
        s2,
        SessionEventModel(
            event_id="ev-mode-stay-reanchor",
            session_id=s2.session_id,
            expected_state_revision=2,
            event_type="change_mode",
            new_mode="stay",
            anchor_policy="reanchor_current",
        ),
    )
    assert s_stay_reanchor.original_anchor.seed_recording_id == "synth:1"
    validate_session_state(s_stay_reanchor, repo)

    # Bounded history check across > 55 events
    cur = s1
    for step in range(2, 60):
        cur = mode_engine.advance_state(
            cur,
            SessionEventModel(
                event_id=f"ev-loop-{step}",
                session_id=cur.session_id,
                expected_state_revision=cur.state_revision,
                event_type="accept_recommendation",
                recording_id=f"synth:{step}",
            ),
        )
    assert len(cur.accepted_recording_history) == MAX_ACCEPTED_HISTORY


def test_once_per_playback_occurrence_lifecycle_and_concurrency() -> None:
    repo = make_synthetic_repo(num_tracks=16)
    configs = load_pipeline_configs()
    mgr = SessionManager(repo=repo, configs=configs)
    s0 = mgr.create_session(
        seed_recording_id="synth:0",
        mode="deeper",
        progression_direction="calmer",
        progression_strength="moderate",
    )
    assert s0.progression_advancement_policy == "once_per_playback_occurrence"
    init_arousal = s0.current_progression_target.target_arousal

    # 1. Queue insertion updates queued_recording_ids only; never advances progression
    s1 = mgr.advance_session(
        s0,
        SessionEventModel(
            event_id="q-1",
            session_id=s0.session_id,
            expected_state_revision=0,
            event_type="queue_recommendation",
            recording_id="synth:1",
        ),
    )
    assert s1.queued_recording_ids == ["synth:1"]
    assert s1.progression_step_count == 0
    assert s1.current_progression_target.target_arousal == init_arousal

    # 2. Accept followed by playback start and completion (same occurrence, different event_ids) advances ONCE
    s2 = mgr.advance_session(
        s1,
        SessionEventModel(
            event_id="acc-1",
            session_id=s1.session_id,
            expected_state_revision=1,
            event_type="accept_recommendation",
            recording_id="synth:1",
            playback_occurrence_id="play-occ-100",
        ),
    )
    assert s2.progression_step_count == 1
    assert s2.accepted_recording_history == ["synth:0", "synth:1"]
    after_accept_arousal = s2.current_progression_target.target_arousal
    assert after_accept_arousal < init_arousal

    s3 = mgr.advance_session(
        s2,
        SessionEventModel(
            event_id="start-1",
            session_id=s2.session_id,
            expected_state_revision=2,
            event_type="simulated_playback_started",
            recording_id="synth:1",
            playback_occurrence_id="play-occ-100",
        ),
    )
    assert s3.progression_step_count == 1
    assert s3.played_recording_ids == ["synth:1"]

    s4 = mgr.advance_session(
        s3,
        SessionEventModel(
            event_id="comp-1",
            session_id=s3.session_id,
            expected_state_revision=3,
            event_type="simulated_playback_completed",
            recording_id="synth:1",
            playback_occurrence_id="play-occ-100",
        ),
    )
    assert s4.progression_step_count == 1  # NOT double-advanced!
    assert s4.fallback_status == "progression_already_advanced_for_occurrence"
    assert s4.current_progression_target.target_arousal == after_accept_arousal
    assert s4.accepted_recording_history == ["synth:0", "synth:1"]  # Not duplicated!

    # 3. Duplicate completion with a different event_id for same occurrence does not advance
    s5 = mgr.advance_session(
        s4,
        SessionEventModel(
            event_id="comp-1-retry-new-id",
            session_id=s4.session_id,
            expected_state_revision=4,
            event_type="simulated_playback_completed",
            recording_id="synth:1",
            playback_occurrence_id="play-occ-100",
        ),
    )
    assert s5.progression_step_count == 1
    assert s5.current_progression_target.target_arousal == after_accept_arousal

    # 4. Implicit occurrence reuse (no playback_occurrence_id supplied) also advances at most once
    s6 = mgr.advance_session(
        s5,
        SessionEventModel(
            event_id="acc-implicit-2",
            session_id=s5.session_id,
            expected_state_revision=5,
            event_type="accept_recommendation",
            recording_id="synth:2",
        ),
    )
    s7 = mgr.advance_session(
        s6,
        SessionEventModel(
            event_id="comp-implicit-2",
            session_id=s6.session_id,
            expected_state_revision=6,
            event_type="simulated_playback_completed",
            recording_id="synth:2",
        ),
    )
    assert s7.progression_step_count == 2
    assert s7.accepted_recording_history == ["synth:0", "synth:1", "synth:2"]

    # 5. Skipped recording never advances progression & updates excluded_recording_ids
    s8 = mgr.advance_session(
        s7,
        SessionEventModel(
            event_id="skip-3",
            session_id=s7.session_id,
            expected_state_revision=7,
            event_type="skip",
            recording_id="synth:3",
        ),
    )
    assert s8.progression_step_count == 2
    assert "synth:3" in s8.skipped_recording_ids
    assert "synth:3" in s8.excluded_recording_ids

    # 6. Explicit replay of the same recording creates a new occurrence & advances once
    s9 = mgr.advance_session(
        s8,
        SessionEventModel(
            event_id="replay-2",
            session_id=s8.session_id,
            expected_state_revision=8,
            event_type="simulated_playback_completed",
            recording_id="synth:2",
            is_explicit_replay=True,
        ),
    )
    assert s9.progression_step_count == 3

    # 7. Simulated concurrent advancement at revision 9: caller A wins -> caller B fails closed
    s10 = mgr.advance_session(
        s9,
        SessionEventModel(
            event_id="concurrent-winner",
            session_id=s9.session_id,
            expected_state_revision=9,
            event_type="accept_recommendation",
            recording_id="synth:4",
            playback_occurrence_id="play-occ-4",
        ),
    )
    assert s10.state_revision == 10
    with pytest.raises(StateRevisionError):
        mgr.advance_session(
            s10,
            SessionEventModel(
                event_id="concurrent-loser",
                session_id=s9.session_id,
                expected_state_revision=9,
                event_type="accept_recommendation",
                recording_id="synth:5",
                playback_occurrence_id="play-occ-5",
            ),
        )

