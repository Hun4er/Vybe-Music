from __future__ import annotations

import copy
import json
from pathlib import Path

from src.cli import RESEARCH_ROOT, main as cli_main
from src.recommendation.engine import RecommendationEngine
from src.recommendation.mode_contracts import ModeRecommendationRequest
from src.recommendation.modes.base import atomic_write_json
from src.recommendation.modes.registry import VibeModeEngine
from src.utils.config import load_pipeline_configs
from tests.test_vibe_anchor_and_session import make_synthetic_repo


def test_greedy_and_bounded_beam_sequence_planning_budget_and_determinism(tmp_path: Path) -> None:
    repo = make_synthetic_repo(num_tracks=20)
    configs = load_pipeline_configs()
    engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=configs), configs=configs)

    # Greedy sequence: deterministic, unique tracks, transition/step scores above floor
    g1 = engine.simulate_sequence(seed_recording_id="synth:0", mode="stay", steps=3, planner="greedy")
    g2 = engine.simulate_sequence(seed_recording_id="synth:0", mode="stay", steps=3, planner="greedy")
    assert g1["status"] == "ok"
    g_ids = [s["recording_id"] for s in g1["sequence"]["steps"]]
    assert g_ids == [s["recording_id"] for s in g2["sequence"]["steps"]]
    assert len(g_ids) == len(set(g_ids)) == 3
    assert "synth:0" not in g_ids
    assert g1["sequence"]["min_step_score"] >= 0.35
    assert g1["sequence"]["min_transition_score"] >= 0.30

    # Bounded beam search finishes within budget and respects unique IDs & bounds
    b_res = engine.simulate_sequence(
        seed_recording_id="synth:0", mode="deeper", steps=3, progression_direction="calmer", planner="beam"
    )
    assert b_res["sequence"]["planner_used"] == "beam"
    assert len(b_res["sequence"]["steps"]) == 3
    assert 0.0 <= b_res["sequence"]["discounted_sequence_score"] <= 1.0

    # Tight budget triggers safe greedy fallback without raising or returning invalid sequences
    tight_cfg = copy.deepcopy(configs)
    tight_cfg["sequence"]["runtime_budget_ms"] = 0.0001
    tight_cfg["sequence"]["max_node_expansions"] = 1
    tight_engine = VibeModeEngine(base_engine=RecommendationEngine(repo=repo, configs=tight_cfg), configs=tight_cfg)
    fb_res = tight_engine.simulate_sequence(seed_recording_id="synth:0", mode="stay", steps=3, planner="beam")
    assert fb_res["sequence"]["runtime_budget_exceeded"] is True
    assert fb_res["sequence"]["planner_used"] == "greedy_budget_fallback"
    assert len(fb_res["sequence"]["steps"]) == 3

    # Atomic JSON write utility verification
    out_file = tmp_path / "atomic_test.json"
    atomic_write_json(out_file, {"ok": True})
    assert json.loads(out_file.read_text(encoding="utf-8")) == {"ok": True}
    assert not out_file.with_suffix(".json.tmp").exists()


def test_real_corpus_modes_cli_and_integration_if_available(capsys) -> None:
    pred_path = RESEARCH_ROOT / "data" / "predictions" / "static_emotion_predictions.parquet"
    if not pred_path.exists():
        return

    rc_ins = cli_main(["--base-dir", str(RESEARCH_ROOT), "modes", "inspect"])
    assert rc_ins == 0
    ins_out = json.loads(capsys.readouterr().out)
    assert ins_out["vibe_modes_config_loaded"] is True

    rc_q = cli_main(
        [
            "--base-dir",
            str(RESEARCH_ROOT),
            "modes",
            "query",
            "--mode",
            "deeper",
            "--seed",
            "deam:2005",
            "--direction",
            "calmer",
            "--strength",
            "moderate",
            "--top-k",
            "5",
            "--horizon",
            "3",
            "--format",
            "json",
        ]
    )
    assert rc_q == 0
    q_out = json.loads(capsys.readouterr().out)
    assert q_out["status"] == "ok"
    assert len(q_out["ranked_candidates"]) == 5
    assert len(q_out["proposed_sequence"]["steps"]) == 3

    # Unsupported seed returns nonzero exit code 2
    rc_unk = cli_main(
        [
            "--base-dir",
            str(RESEARCH_ROOT),
            "modes",
            "query",
            "--mode",
            "stay",
            "--seed",
            "unknown:xyz",
            "--format",
            "json",
        ]
    )
    assert rc_unk == 2
    unk_out = json.loads(capsys.readouterr().out)
    assert unk_out["reason_code"] == "UNSUPPORTED_SEED_UNKNOWN_ID"
