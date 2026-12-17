from __future__ import annotations

from typing import Any, Literal

import numpy as np

from src.recommendation.context.recent_history import normalize_artist_tokens
from src.recommendation.modes.registry import VibeModeEngine


def compare_greedy_vs_beam(
    *,
    engine: VibeModeEngine,
    seed_ids: list[str],
    mode: Literal["stay", "deeper"],
    direction: str | None = None,
    strength: Literal["gentle", "moderate", "strong"] = "moderate",
    horizon: int = 3,
    allowed_splits: list[str] | None = None,
) -> dict[str, Any]:
    """Compare deterministic greedy planning vs bounded beam search across identical seeds."""
    results_by_planner: dict[str, list[dict[str, Any]]] = {"greedy": [], "beam": []}
    step1_diffs = 0
    full_diffs = 0

    for sid in seed_ids:
        g_sim = engine.simulate_sequence(
            seed_recording_id=sid,
            mode=mode,
            steps=horizon,
            progression_direction=direction,
            progression_strength=strength,
            planner="greedy",
            allowed_splits=allowed_splits,
        )
        b_sim = engine.simulate_sequence(
            seed_recording_id=sid,
            mode=mode,
            steps=horizon,
            progression_direction=direction,
            progression_strength=strength,
            planner="beam",
            allowed_splits=allowed_splits,
        )
        if g_sim.get("status") != "ok" or b_sim.get("status") != "ok":
            continue

        g_seq = g_sim["sequence"]
        b_seq = b_sim["sequence"]
        g_ids = [s["recording_id"] for s in g_seq["steps"]]
        b_ids = [s["recording_id"] for s in b_seq["steps"]]
        if g_ids and b_ids and g_ids[0] != b_ids[0]:
            step1_diffs += 1
        if g_ids != b_ids:
            full_diffs += 1

        for planner_name, seq_obj in (("greedy", g_seq), ("beam", b_seq)):
            steps = seq_obj["steps"]
            arts: set[str] = set()
            for st in steps:
                arts.update(
                    normalize_artist_tokens((engine.repo.metadata_by_id.get(st["recording_id"]) or {}).get("artists"))
                )
            results_by_planner[planner_name].append(
                {
                    "discounted_sequence_score": float(seq_obj["discounted_sequence_score"]),
                    "min_step_score": float(seq_obj["min_step_score"]),
                    "min_transition_score": float(seq_obj["min_transition_score"]),
                    "node_expansions": int(seq_obj["node_expansions"]),
                    "runtime_budget_exceeded": bool(seq_obj["runtime_budget_exceeded"]),
                    "latency_ms": float(seq_obj["planning_latency_ms"]),
                    "unique_artists": len(arts),
                    "mean_anchor_dist": (
                        float(np.mean([s["anchor_emotional_distance"] for s in steps if s["anchor_emotional_distance"] is not None]))
                        if any(s["anchor_emotional_distance"] is not None for s in steps)
                        else None
                    ),
                }
            )

    def _agg(rows: list[dict[str, Any]]) -> dict[str, Any]:
        if not rows:
            return {"count": 0}
        lats = [r["latency_ms"] for r in rows]
        ad = [r["mean_anchor_dist"] for r in rows if r["mean_anchor_dist"] is not None]
        return {
            "count": len(rows),
            "mean_discounted_sequence_score": round(float(np.mean([r["discounted_sequence_score"] for r in rows])), 5),
            "mean_min_step_score": round(float(np.mean([r["min_step_score"] for r in rows])), 5),
            "mean_min_transition_score": round(float(np.mean([r["min_transition_score"] for r in rows])), 5),
            "mean_anchor_dist": round(float(np.mean(ad)), 5) if ad else None,
            "mean_unique_artists": round(float(np.mean([r["unique_artists"] for r in rows])), 3),
            "mean_node_expansions": round(float(np.mean([r["node_expansions"] for r in rows])), 2),
            "budget_exceeded_rate": round(sum(1 for r in rows if r["runtime_budget_exceeded"]) / len(rows), 4),
            "mean_latency_ms": round(float(np.mean(lats)), 3),
            "p95_latency_ms": round(float(np.quantile(lats, 0.95)), 3),
        }

    n_cmp = len(results_by_planner["greedy"])
    return {
        "mode": mode,
        "direction": direction,
        "horizon": horizon,
        "compared_seed_count": n_cmp,
        "step1_selection_diff_rate": round(step1_diffs / max(1, n_cmp), 4),
        "full_sequence_diff_rate": round(full_diffs / max(1, n_cmp), 4),
        "greedy": _agg(results_by_planner["greedy"]),
        "beam": _agg(results_by_planner["beam"]),
    }
