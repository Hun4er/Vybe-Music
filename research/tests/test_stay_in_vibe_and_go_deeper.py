from __future__ import annotations

import copy
import numpy as np
import pytest

from src.recommendation.contracts import UnsupportedSeedResponse
from src.recommendation.engine import RecommendationEngine
from src.recommendation.mode_contracts import ModeRecommendationRequest, SessionEventModel
from src.recommendation.modes.registry import VibeModeEngine
from src.utils.config import load_pipeline_configs
from tests.test_vibe_anchor_and_session import make_synthetic_repo


def test_stay_in_vibe_region_drift_control_fallbacks_and_diversity() -> None:
    repo = make_synthetic_repo(num_tracks=18)
    configs = load_pipeline_configs()
    engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=configs), configs=configs)

    # 1. Anchor region & consecutive group exclusion (synth:11 shares grp_0 with synth:0)
    resp = engine.query(
        ModeRecommendationRequest(mode="stay", seed_recording_id="synth:0", requested_top_k=10, planning_horizon=2),
        include_sequence=False,
    )
    assert resp.status == "ok"
    rec_ids = [c.recording_id for c in resp.ranked_candidates]
    assert "synth:11" not in rec_ids
    # Extreme corner outlier synth:6 (-0.55, -0.40) exceeds hard anchor limit 0.40 -> excluded
    assert "synth:6" not in rec_ids
    assert all(
        (c.anchor_emotional_distance is None or c.anchor_emotional_distance <= 0.45)
        for c in resp.ranked_candidates
    )

    # 2. Drift restoration activates when current track drifted beyond hard trigger (0.32)
    drifted_state = engine.create_session_state(seed_recording_id="synth:0", mode="stay")
    drifted_state = drifted_state.model_copy(update={"current_recording_id": "synth:6"})
    drift_resp = engine.query(
        ModeRecommendationRequest(mode="stay", seed_recording_id="synth:0", requested_top_k=5),
        session_state=drifted_state,
        include_sequence=False,
    )
    assert drift_resp.drift_diagnostics["drift_restoration_active"] is True
    assert drift_resp.drift_diagnostics["effective_anchor_weight"] > 0.30

    # 3. Missing-emotion anchor falls back to acoustic continuity (never invents 0.0 neutral)
    miss_resp = engine.query(
        ModeRecommendationRequest(mode="stay", seed_recording_id="synth:7", requested_top_k=5),
        include_sequence=False,
    )
    assert miss_resp.fallback_status == "LEVEL_3_ACOUSTIC_CONTINUITY"
    assert miss_resp.anchor_state.predicted_valence is None

    # 4. Candidate exhaustion when no tracks fit hard radius -> explicit limited result (no random fill)
    isolated_repo = make_synthetic_repo(num_tracks=12)
    # Put all non-seed tracks far outside anchor distance > 0.85
    isolated_repo.pred_valence[1:] = -0.70
    isolated_repo.pred_arousal[1:] = -0.70
    isolated_repo.pred_valence[0] = 0.60
    isolated_repo.pred_arousal[0] = 0.55
    isolated_repo.has_pred_emotion[:] = True
    isolated_repo.reliability_tiers[:] = ["high"] * len(isolated_repo.reliability_tiers)
    iso_engine = VibeModeEngine(base_engine=RecommendationEngine(repo=isolated_repo, configs=configs), configs=configs)
    ex_resp = iso_engine.query(
        ModeRecommendationRequest(mode="stay", seed_recording_id="synth:0", requested_top_k=5),
        include_sequence=False,
    )
    assert len(ex_resp.ranked_candidates) == 0
    assert ex_resp.fallback_status == "LEVEL_4_LIMITED_CANDIDATES"

    # 5. Unknown artists ("Unknown Artist" on synth:9 & synth:10) are NOT conflated as same artist
    st_art = engine.create_session_state(seed_recording_id="synth:9", mode="stay")
    assert st_art.recent_artists == []

    # 6. Human oracle values (all 0.90/-0.90 in synthetic fixture) NEVER leak into predicted mode
    assert all(c.candidate_metadata["predicted_valence"] != 0.90 for c in resp.ranked_candidates)


def test_go_deeper_directions_strengths_saturation_confidence_and_guards() -> None:
    repo = make_synthetic_repo(num_tracks=18)
    configs = load_pipeline_configs()
    engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=configs), configs=configs)

    # 1. Conservative default `acoustic_immersion` preserves emotional region (never shifts negative valence)
    def_resp = engine.query(
        ModeRecommendationRequest(mode="deeper", seed_recording_id="synth:0", requested_top_k=5),
        include_sequence=False,
    )
    assert def_resp.proposed_progression_target.direction == "acoustic_immersion"
    assert def_resp.proposed_progression_target.direction_valence_unit == 0.0
    assert def_resp.progression_status == "acoustic_exploration"

    # 2. Gentle vs Strong progression steps & saturation cap (<= 0.45 cumulative displacement)
    st_gentle = engine.create_session_state(
        seed_recording_id="synth:0", mode="deeper", progression_direction="calmer", progression_strength="gentle"
    )
    st_strong = engine.create_session_state(
        seed_recording_id="synth:0", mode="deeper", progression_direction="calmer", progression_strength="strong"
    )
    assert st_gentle.current_progression_target.step_size == 0.05
    assert st_strong.current_progression_target.step_size == 0.15
    assert (
        st_gentle.current_progression_target.target_arousal
        > st_strong.current_progression_target.target_arousal
    )

    cur = st_strong
    for step in range(1, 7):
        cur = engine.advance_state(
            cur,
            SessionEventModel(
                event_id=f"deeper-cap-{step}",
                session_id=cur.session_id,
                expected_state_revision=cur.state_revision,
                event_type="accept_recommendation",
                recording_id=f"synth:{step}",
            ),
        )
    assert cur.current_progression_target.cumulative_displacement <= 0.45 + 1e-6
    assert cur.current_progression_target.is_saturated is True
    frozen_arousal = cur.current_progression_target.target_arousal

    # Next step after saturation stops advancing target further
    cur_next = engine.advance_state(
        cur,
        SessionEventModel(
            event_id="deeper-after-sat",
            session_id=cur.session_id,
            expected_state_revision=cur.state_revision,
            event_type="accept_recommendation",
            recording_id="synth:12",
        ),
    )
    assert cur_next.current_progression_target.target_arousal == frozen_arousal

    # 3. Low-reliability candidate does NOT auto-advance progression target
    st_pre = engine.create_session_state(
        seed_recording_id="synth:0", mode="deeper", progression_direction="calmer", progression_strength="moderate"
    )
    before_arousal = st_pre.current_progression_target.target_arousal
    st_low = engine.advance_state(
        st_pre,
        SessionEventModel(
            event_id="accept-low-tier",
            session_id=st_pre.session_id,
            expected_state_revision=st_pre.state_revision,
            event_type="accept_recommendation",
            recording_id="synth:8",  # reliability_tier == "low" & ood == True
        ),
    )
    assert st_low.fallback_status == "low_emotion_reliability_target_held"
    assert st_low.current_progression_target.target_arousal == before_arousal

    # 4. Unsupported seeds stay honest
    unk = engine.query(ModeRecommendationRequest(mode="stay", seed_recording_id="unknown:track"))
    assert isinstance(unk, UnsupportedSeedResponse)
    assert unk.reason_code == "UNSUPPORTED_SEED_UNKNOWN_ID"

    def_seed = engine.query(ModeRecommendationRequest(mode="deeper", seed_recording_id="synth:deferred"))
    assert isinstance(def_seed, UnsupportedSeedResponse)
    assert def_seed.reason_code == "UNSUPPORTED_MISSING_FEATURES"

    # 5. Dynamic valence guard strictly enforced
    bad_cfg = copy.deepcopy(configs)
    bad_cfg["progression"]["confidence_guards"]["allow_dynamic_valence"] = True
    bad_engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=bad_cfg), configs=bad_cfg)
    with pytest.raises(RuntimeError, match="dynamic valence"):
        bad_engine.query(ModeRecommendationRequest(mode="deeper", seed_recording_id="synth:0"))


def test_go_deeper_hard_euclidean_boundary_extreme_seeds_direction_change_and_metrics() -> None:
    from src.evaluation.progression_metrics import compute_sequence_deeper_metrics
    from src.recommendation.progression.direction import resolve_progression_direction

    repo = make_synthetic_repo(num_tracks=16)
    # Seed 0 at extreme edge near corpus_effective_bounds; synth:9 is low-reliability & far (>0.55 Euclidean hypot);
    # synth:10 sits inside permitted tolerance band (0.45 < hypot <= 0.53); synth:12 sits well inside (hypot=0.25)
    repo.pred_valence[0], repo.pred_arousal[0] = -0.68, 0.52
    repo.pred_valence[9], repo.pred_arousal[9] = -0.18, 0.12  # hypot=0.6403 (would have slipped weighted 0.5* -> 0.4527!)
    repo.reliability_tiers[9] = "low"
    repo.ood_warnings[9] = True
    repo.pred_valence[10], repo.pred_arousal[10] = -0.40, 0.12  # hypot=0.4883 (in [0.45, 0.53] tolerance band)
    repo.pred_valence[12], repo.pred_arousal[12] = -0.60, 0.30  # hypot=0.2341 (inside step+cap)

    configs = load_pipeline_configs()
    engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=configs), configs=configs)

    resp = engine.query(
        ModeRecommendationRequest(
            mode="deeper",
            seed_recording_id="synth:0",
            progression_direction="calmer",
            progression_strength="strong",
            requested_top_k=10,
        ),
        include_sequence=False,
    )
    cand_ids = [c.recording_id for c in resp.ranked_candidates]
    # Low-reliability track 9 with hypot=0.6403 MUST be rejected despite low reliability!
    assert "synth:9" not in cand_ids
    for c in resp.ranked_candidates:
        if c.anchor_emotional_distance is not None:
            assert c.anchor_emotional_distance <= 0.45 + 0.08 + 1e-6
        if "MOVES_TOWARD_PROGRESSION_TARGET" in c.explanation_codes:
            assert "uncertainty" in c.human_readable_explanation.lower()

    # Verify target projection invariant & saturation across direction change on extreme seed
    s0 = engine.create_session_state(
        seed_recording_id="synth:0",
        mode="deeper",
        progression_direction="energetic",
        progression_strength="strong",
    )
    # Seed arousal 0.52 moving +0.15 -> clipped cleanly at corpus_effective_bounds 0.60
    assert s0.current_progression_target.target_arousal <= 0.60 + 1e-6
    assert s0.current_progression_target.cumulative_displacement <= 0.45 + 1e-6

    s1 = engine.advance_state(
        s0,
        SessionEventModel(
            event_id="extreme-dir-switch",
            session_id=s0.session_id,
            expected_state_revision=0,
            event_type="change_direction",
            new_direction="calmer",
        ),
    )
    assert s1.progression_direction == "calmer"
    assert s1.progression_step_count == 0
    assert s1.current_progression_target.cumulative_displacement <= 0.45 + 1e-6

    # Verify metrics explicitly separate tolerance band from hard boundary violations
    dspec = resolve_progression_direction("calmer", configs["progression"])
    m_tol = compute_sequence_deeper_metrics(
        repo=repo,
        seed_idx=0,
        step_dicts=[
            {
                "recording_id": "synth:12",
                "acoustic_compatibility": 0.75,
                "transition_compatibility": 0.70,
                "target_valence": -0.68,
                "target_arousal": 0.37,
                "fallback_level": "LEVEL_1_PREFERRED",
            },
            {
                "recording_id": "synth:10",
                "acoustic_compatibility": 0.72,
                "transition_compatibility": 0.68,
                "target_valence": -0.68,
                "target_arousal": 0.12,
                "fallback_level": "LEVEL_1_PREFERRED",
            },
        ],
        expected_horizon=2,
        dir_v_unit=dspec.valence_unit,
        dir_a_unit=dspec.arousal_unit,
    )
    assert m_tol["target_cap_violation_count"] == 0
    assert m_tol["candidate_tolerance_band_count"] == 1
    assert m_tol["hard_boundary_violation_count"] == 0

