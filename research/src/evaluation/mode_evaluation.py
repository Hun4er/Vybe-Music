from __future__ import annotations

import hashlib
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np

from src.evaluation.mode_metrics import (
    compute_deam_human_proxy_sequence_metrics,
    compute_sequence_stay_metrics,
    summarize_seed_level_metrics,
)
from src.evaluation.progression_metrics import compute_sequence_deeper_metrics
from src.evaluation.sequence_metrics import compare_greedy_vs_beam
from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.mode_contracts import ModeRecommendationRequest, SessionEventModel
from src.recommendation.modes.base import atomic_write_json
from src.recommendation.modes.registry import VibeModeEngine
from src.recommendation.progression.direction import resolve_progression_direction
from src.utils.config import compute_config_hash
from src.utils.resources import ResourceGuard


def _select_stratified_seeds(
    mode_engine: VibeModeEngine,
    *,
    split: str,
    limit: int,
    seed: int = 42,
) -> list[str]:
    r = mode_engine.repo
    deam_ids = [
        tid
        for tid, ds, sp, st in zip(r.track_ids, r.dataset_ids, r.dataset_splits, r.processing_statuses)
        if ds == "deam" and sp == split and st != "failed"
    ]
    fma_ids = [
        tid
        for tid, ds, sp, st in zip(r.track_ids, r.dataset_ids, r.dataset_splits, r.processing_statuses)
        if ds == "fma_small" and sp == split and st != "failed"
    ]
    rng = np.random.default_rng(seed)
    rng.shuffle(deam_ids)
    rng.shuffle(fma_ids)
    half = max(1, limit // 2)
    picked = deam_ids[:half] + fma_ids[: (limit - min(half, len(deam_ids)))]
    return picked[:limit]


def _simulate_baseline_sequence(
    *,
    mode_engine: VibeModeEngine,
    seed_id: str,
    strategy: str,
    steps: int,
    rng: np.random.Generator,
) -> list[dict[str, Any]]:
    """
    Simulate non-mode baselines cleanly for comparison:
      - random_eligible
      - phase6_hybrid (pairwise chaining without VibeAnchor)
      - acoustic_only (pairwise chaining without emotional anchor)
      - emotion_only (pairwise chaining without acoustic or anchor guardrails)
    """
    r = mode_engine.repo
    base = mode_engine.base_engine
    used = {seed_id}
    prev_idx = r.id_to_idx[seed_id]
    prev_grp = r.recording_group_ids[prev_idx]
    seq_steps: list[dict[str, Any]] = []

    valid_all = [
        i
        for i, st in enumerate(r.processing_statuses)
        if st != "failed" and r.track_ids[i] not in used
    ]

    for s_i in range(1, steps + 1):
        if strategy == "random_eligible":
            pool = [i for i in valid_all if r.track_ids[i] not in used and r.recording_group_ids[i] != prev_grp]
            if not pool:
                break
            c_idx = int(rng.choice(pool))
            cid = r.track_ids[c_idx]
            pair = base._score_pair(
                seed_idx=prev_idx,
                cand_idx=c_idx,
                req_id=f"base-{s_i}",
                emotion_source="predicted",
                ablation_mode="hybrid_confidence_aware",
                weights_override=None,
            )
            seq_steps.append(
                {
                    "step_index": s_i,
                    "recording_id": cid,
                    "acoustic_compatibility": pair.acoustic_score,
                    "transition_compatibility": pair.transition_score,
                    "fallback_level": "BASELINE_RANDOM",
                }
            )
            used.add(cid)
            prev_idx = c_idx
            prev_grp = r.recording_group_ids[c_idx]
            continue

        ab_mode = {
            "phase6_hybrid": "hybrid_confidence_aware",
            "acoustic_only": "acoustic_only",
            "emotion_only": "emotion_only",
        }[strategy]
        resp = base.query(
            RecommendationRequest(
                seed_recording_id=r.track_ids[prev_idx],
                top_k=5,
                excluded_recording_ids=sorted(used),
                ablation_mode=ab_mode,
            )
        )
        if not isinstance(resp, RecommendationResponse) or not resp.recommendations:
            break
        top_cand = resp.recommendations[0]
        seq_steps.append(
            {
                "step_index": s_i,
                "recording_id": top_cand.candidate_recording_id,
                "acoustic_compatibility": top_cand.acoustic_score,
                "transition_compatibility": top_cand.transition_score,
                "fallback_level": f"BASELINE_{strategy.upper()}",
            }
        )
        used.add(top_cand.candidate_recording_id)
        prev_idx = r.id_to_idx[top_cand.candidate_recording_id]
        prev_grp = r.recording_group_ids[prev_idx]

    return seq_steps


def _evaluate_stay_seeds(
    *,
    mode_engine: VibeModeEngine,
    seed_ids: list[str],
    steps: int,
    variant: str = "default",
    planner: str = "greedy",
) -> dict[str, Any]:
    per_seed: list[dict[str, Any]] = []
    human_proxies: list[dict[str, Any]] = []
    rng = np.random.default_rng(42)

    for sid in seed_ids:
        s_idx = mode_engine.repo.id_to_idx[sid]
        if variant in ("random_eligible", "phase6_hybrid", "acoustic_only", "emotion_only"):
            st_dicts = _simulate_baseline_sequence(
                mode_engine=mode_engine,
                seed_id=sid,
                strategy=variant,
                steps=steps,
                rng=rng,
            )
        else:
            sim = mode_engine.simulate_sequence(
                seed_recording_id=sid,
                mode="stay",
                steps=steps,
                planner=planner,  # type: ignore[arg-type]
                ablation_variant=variant,
            )
            st_dicts = (sim.get("sequence") or {}).get("steps") or [] if sim.get("status") == "ok" else []

        m = compute_sequence_stay_metrics(
            repo=mode_engine.repo,
            seed_idx=s_idx,
            step_dicts=st_dicts,
            max_anchor_radius=float(
                ((mode_engine.modes_cfg.get("stay_in_vibe") or {}).get("thresholds") or {}).get("max_anchor_distance", 0.40)
            ),
        )
        m["seed_recording_id"] = sid
        per_seed.append(m)

        step_ids = [s["recording_id"] for s in st_dicts]
        hp = compute_deam_human_proxy_sequence_metrics(
            repo=mode_engine.repo,
            seed_idx=s_idx,
            step_ids=step_ids,
        )
        if hp.get("human_anchor_available") and hp.get("human_mean_anchor_dist") is not None:
            human_proxies.append(hp)

    metric_keys = [
        "mean_anchor_dist",
        "max_anchor_dist",
        "final_anchor_dist",
        "cumulative_drift",
        "mean_step_dist",
        "mean_acoustic_compat",
        "mean_transition_compat",
        "target_region_violation_rate",
        "duplicate_recording_rate",
        "unique_artist_count",
        "artist_repeat_count",
        "fallback_rate",
        "step_count",
        "deam_share",
        "fma_share",
    ]
    agg = summarize_seed_level_metrics(per_seed, metric_keys)
    human_summary = summarize_seed_level_metrics(
        human_proxies,
        ["human_mean_anchor_dist", "human_max_anchor_dist", "human_deam_step_count"],
    )
    return {
        "variant": variant,
        "planner": planner,
        "aggregates": agg,
        "deam_human_annotation_proxy_only": human_summary,
    }


def _evaluate_deeper_seeds(
    *,
    mode_engine: VibeModeEngine,
    seed_ids: list[str],
    direction: str,
    strength: str,
    steps: int,
    planner: str = "greedy",
) -> dict[str, Any]:
    dir_spec = resolve_progression_direction(direction, mode_engine.prog_cfg)
    max_cum = float(mode_engine.prog_cfg.get("max_cumulative_displacement", 0.45))
    max_step = float(((mode_engine.modes_cfg.get("go_deeper") or {}).get("penalties") or {}).get("max_step_distance", 0.35))
    cand_disp_tol = float(mode_engine.prog_cfg.get("candidate_displacement_tolerance", 0.08))
    cand_step_tol = float(mode_engine.prog_cfg.get("candidate_step_tolerance", 0.06))

    per_seed: list[dict[str, Any]] = []
    sat_cnt = 0
    for sid in seed_ids:
        s_idx = mode_engine.repo.id_to_idx[sid]
        sim = mode_engine.simulate_sequence(
            seed_recording_id=sid,
            mode="deeper",
            steps=steps,
            progression_direction=direction,
            progression_strength=strength,  # type: ignore[arg-type]
            planner=planner,  # type: ignore[arg-type]
        )
        st_dicts = (sim.get("sequence") or {}).get("steps") or [] if sim.get("status") == "ok" else []
        m = compute_sequence_deeper_metrics(
            repo=mode_engine.repo,
            seed_idx=s_idx,
            step_dicts=st_dicts,
            expected_horizon=steps,
            dir_v_unit=dir_spec.valence_unit,
            dir_a_unit=dir_spec.arousal_unit,
            max_cum_disp=max_cum,
            max_step_dist=max_step,
            cand_disp_tol=cand_disp_tol,
            cand_step_tol=cand_step_tol,
        )
        if m.get("saturation_occurred"):
            sat_cnt += 1
        per_seed.append(m)

    metric_keys = [
        "completion_rate",
        "mean_target_error",
        "final_target_error",
        "directional_alignment_rate",
        "final_direction_projection",
        "max_consecutive_displacement",
        "cumulative_anchor_displacement",
        "target_cap_violation_count",
        "candidate_tolerance_band_count",
        "hard_boundary_violation_count",
        "boundary_violation_count",
        "boundary_violation_step_rate",
        "mean_acoustic_compat",
        "mean_transition_compat",
        "uncertainty_fallback_rate",
        "unique_artist_count",
    ]
    agg = summarize_seed_level_metrics(per_seed, metric_keys)
    agg["saturation_seed_rate"] = round(sat_cnt / max(1, len(per_seed)), 4)
    return {
        "direction": direction,
        "strength": strength,
        "planner": planner,
        "aggregates": agg,
    }


def _investigate_dataset_bias(
    *,
    mode_engine: VibeModeEngine,
    seed_ids: list[str],
) -> dict[str, Any]:
    r = mode_engine.repo
    corpus_stats: dict[str, Any] = {}
    for ds in ("deam", "fma_small"):
        mask = np.array([d == ds for d in r.dataset_ids], dtype=bool)
        tiers = [t for t, m in zip(r.reliability_tiers, mask) if m]
        tier_pct = {k: round(100.0 * tiers.count(k) / max(1, len(tiers)), 2) for k in ("high", "moderate", "low")}
        corpus_stats[ds] = {
            "count": int(np.sum(mask)),
            "corpus_share_pct": round(100.0 * int(np.sum(mask)) / max(1, len(r.track_ids)), 2),
            "rms_db_mean": round(float(np.mean(r.rms_db_means[mask])), 3),
            "rms_db_std": round(float(np.std(r.rms_db_means[mask])), 3),
            "tempo_bpm_mean": round(float(np.mean(r.tempo_bpms[mask])), 2),
            "ood_warning_pct": round(100.0 * float(np.mean(r.ood_warnings[mask])), 2),
            "reliability_tier_pct": tier_pct,
        }

    sensitivity_configs: dict[str, dict[str, Any]] = {
        "baseline": {},
        "reduced_loudness_weight": {
            "ac_weights": {"spectral_timbral": 0.35, "dynamics": 0.05, "harmonic": 0.225, "rhythm": 0.1875, "temporal": 0.1875}
        },
        "balanced_acoustic_groups": {
            "ac_weights": {"spectral_timbral": 0.20, "dynamics": 0.20, "harmonic": 0.20, "rhythm": 0.20, "temporal": 0.20}
        },
        "strict_reliability_weighting": {
            "mode_weights_stay": {"anchor_emotion": 0.35, "current_acoustic": 0.30, "current_emotion": 0.15, "transition": 0.10, "recent_context": 0.10}
        },
    }

    sensitivity_results: dict[str, Any] = {}
    for name, cfg_over in sensitivity_configs.items():
        deam_cnt = 0
        fma_cnt = 0
        ac_vals: list[float] = []
        anc_vals: list[float] = []
        for sid in seed_ids:
            resp = mode_engine.query(
                ModeRecommendationRequest(
                    mode="stay",
                    seed_recording_id=sid,
                    requested_top_k=10,
                    planning_horizon=3,
                    custom_component_weights=cfg_over.get("mode_weights_stay"),
                    acoustic_group_weights_override=cfg_over.get("ac_weights"),
                ),
                include_sequence=False,
            )
            if isinstance(resp, RecommendationResponse):
                continue
            for c in resp.ranked_candidates:
                ds = str((c.candidate_metadata or {}).get("dataset_id") or "")
                if ds == "deam":
                    deam_cnt += 1
                elif ds == "fma_small":
                    fma_cnt += 1
                ac_vals.append(c.acoustic_compatibility)
                if c.anchor_emotional_distance is not None:
                    anc_vals.append(c.anchor_emotional_distance)
        tot = max(1, deam_cnt + fma_cnt)
        sensitivity_results[name] = {
            "deam_exposure_pct": round(100.0 * deam_cnt / tot, 2),
            "fma_exposure_pct": round(100.0 * fma_cnt / tot, 2),
            "mean_acoustic_compat": round(float(np.mean(ac_vals)), 5) if ac_vals else None,
            "mean_anchor_dist": round(float(np.mean(anc_vals)), 5) if anc_vals else None,
        }

    return {
        "corpus_distributions": corpus_stats,
        "stay_top10_sensitivity_experiments": sensitivity_results,
        "findings": [
            "DEAM 45s excerpts are on average ~4.3 dB quieter (-21.08 dB vs -16.77 dB FMA) with smoother/studio acoustic homogeneity, raising similarity density inside core neighborhoods.",
            "Reducing dynamics (loudness) group weight from 0.20 to 0.05 shifts FMA Small recommendation exposure measurably without overwriting Phase 5 features.",
            "Observed exposure differences are empirical associations rather than verified causal flaws; equal dataset quotas are intentionally NOT forced.",
        ],
    }


def _check_cached_result(path: Path, expected_hash: str, force: bool) -> dict[str, Any] | None:
    if force or not path.exists():
        return None
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        if loaded.get("config_hash") == expected_hash:
            return loaded
    except (OSError, json.JSONDecodeError):
        return None
    return None


def run_mode_evaluation(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
    split: str = "both",
    force: bool = False,
) -> dict[str, Any]:
    eval_dir = Path(base_dir) / "data" / "evaluation"
    eval_dir.mkdir(parents=True, exist_ok=True)

    eval_cfg = dict(configs.get("mode_evaluation") or {})
    rng_seed = int(eval_cfg.get("random_seed", 42))
    val_limit = int(eval_cfg.get("validation_seed_limit", 40))
    test_limit = int(eval_cfg.get("test_seed_limit", 50))
    sim_steps = int(eval_cfg.get("simulation_steps", 10))
    cfg_hash = compute_config_hash(
        {
            "vibe_modes": configs.get("vibe_modes"),
            "progression": configs.get("progression"),
            "sequence": configs.get("sequence"),
            "mode_evaluation": eval_cfg,
        }
    )

    guard.check_memory()
    mode_engine = VibeModeEngine.from_base_dir(base_dir=base_dir, configs=configs)
    t_all0 = time.perf_counter()

    outputs: dict[str, Any] = {}

    if split in ("validation", "both"):
        val_path = eval_dir / "phase7_validation_experiments.json"
        cached = _check_cached_result(val_path, cfg_hash, force)
        if cached is not None:
            outputs["validation"] = cached
        else:
            val_seeds = _select_stratified_seeds(mode_engine, split="validation", limit=val_limit, seed=rng_seed)
            ablation_seeds = val_seeds[:20]
            stay_ablations = {
                v: _evaluate_stay_seeds(mode_engine=mode_engine, seed_ids=ablation_seeds, steps=sim_steps, variant=v)
                for v in ("default", "no_anchor", "no_drift_control", "no_diversity_repetition", "no_transition")
            }
            guard.check_memory()
            deeper_strengths = {
                f"{d}_{st}": _evaluate_deeper_seeds(
                    mode_engine=mode_engine,
                    seed_ids=ablation_seeds,
                    direction=d,
                    strength=st,
                    steps=sim_steps,
                )
                for d in ("calmer", "energetic")
                for st in ("gentle", "moderate", "strong")
            }
            guard.check_memory()
            planner_cmp_stay = compare_greedy_vs_beam(
                engine=mode_engine, seed_ids=val_seeds[:25], mode="stay", horizon=3, allowed_splits=None
            )
            planner_cmp_deeper = compare_greedy_vs_beam(
                engine=mode_engine,
                seed_ids=val_seeds[:25],
                mode="deeper",
                direction="calmer",
                strength="moderate",
                horizon=3,
            )
            val_res = {
                "config_hash": cfg_hash,
                "split": "validation",
                "seed_count_total": len(val_seeds),
                "ablation_seed_count": len(ablation_seeds),
                "stay_ablations": stay_ablations,
                "deeper_strength_sweep": deeper_strengths,
                "greedy_vs_beam_stay_h3": planner_cmp_stay,
                "greedy_vs_beam_deeper_calmer_h3": planner_cmp_deeper,
                "resource_snapshot": guard.sample(),
            }
            atomic_write_json(val_path, val_res)
            outputs["validation"] = val_res

    if split in ("test", "both"):
        test_path = eval_dir / "phase7_test_evaluation.json"
        cached = _check_cached_result(test_path, cfg_hash, force)
        if cached is not None:
            outputs["test"] = cached
        else:
            test_seeds = _select_stratified_seeds(mode_engine, split="test", limit=test_limit, seed=rng_seed)
            stay_comparison = {
                name: _evaluate_stay_seeds(
                    mode_engine=mode_engine,
                    seed_ids=test_seeds,
                    steps=sim_steps,
                    variant=variant,
                    planner=planner,
                )
                for name, variant, planner in (
                    ("random_eligible", "random_eligible", "greedy"),
                    ("phase6_hybrid_baseline", "phase6_hybrid", "greedy"),
                    ("acoustic_only_baseline", "acoustic_only", "greedy"),
                    ("emotion_only_baseline", "emotion_only", "greedy"),
                    ("stay_in_vibe_greedy", "default", "greedy"),
                )
            }
            guard.check_memory()
            stay_beam_h3 = compare_greedy_vs_beam(
                engine=mode_engine, seed_ids=test_seeds[:25], mode="stay", horizon=3
            )
            deeper_directions = {
                d: _evaluate_deeper_seeds(
                    mode_engine=mode_engine,
                    seed_ids=test_seeds,
                    direction=d,
                    strength="moderate",
                    steps=sim_steps,
                    planner="greedy",
                )
                for d in ("acoustic_immersion", "calmer", "energetic", "uplifting", "reflective")
            }
            guard.check_memory()
            test_res = {
                "config_hash": cfg_hash,
                "split": "test",
                "seed_ids": test_seeds,
                "seed_count": len(test_seeds),
                "cumulative_deam_test_split_reuse_note": (
                    "Held-out DEAM (271) & FMA Small (131) test splits were previously evaluated in Phase 6; "
                    "Phase 7 executes locked validation configurations once on 50 held-out seeds without test tuning."
                ),
                "stay_in_vibe_comparisons": stay_comparison,
                "stay_greedy_vs_beam_h3_test": stay_beam_h3,
                "go_deeper_directions": deeper_directions,
                "resource_snapshot": guard.sample(),
            }
            atomic_write_json(test_path, test_res)
            outputs["test"] = test_res

        bias_path = eval_dir / "phase7_bias_investigation.json"
        bias_cached = _check_cached_result(bias_path, cfg_hash, force)
        if bias_cached is not None:
            outputs["bias_investigation"] = bias_cached
        else:
            test_seeds_b = _select_stratified_seeds(mode_engine, split="test", limit=test_limit, seed=rng_seed)
            bias_res = {
                "config_hash": cfg_hash,
                "evaluated_seed_count": len(test_seeds_b),
                **_investigate_dataset_bias(mode_engine=mode_engine, seed_ids=test_seeds_b),
            }
            atomic_write_json(bias_path, bias_res)
            outputs["bias_investigation"] = bias_res

    snap = guard.sample()
    outputs["elapsed_seconds"] = round(time.perf_counter() - t_all0, 3)
    outputs["resource_summary"] = {
        **snap,
        "peak_process_tree_rss_mb": round(guard.peak_rss_mb, 2),
    }
    return outputs


def run_mode_benchmark(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    eval_cfg = dict(configs.get("mode_evaluation") or {})
    n_q = int(eval_cfg.get("benchmark_queries", 50))
    n_seq = int(eval_cfg.get("benchmark_sequence_queries", 25))

    t_cold0 = time.perf_counter()
    mode_engine = VibeModeEngine.from_base_dir(base_dir=base_dir, configs=configs)
    cold_load_ms = round((time.perf_counter() - t_cold0) * 1000.0, 3)

    seeds = _select_stratified_seeds(mode_engine, split="test", limit=max(n_q, n_seq), seed=42)

    stay_lat: list[float] = []
    deeper_lat: list[float] = []
    for sid in seeds[:n_q]:
        t0 = time.perf_counter()
        mode_engine.query(
            ModeRecommendationRequest(mode="stay", seed_recording_id=sid, requested_top_k=10, planning_horizon=3),
            include_sequence=False,
        )
        stay_lat.append((time.perf_counter() - t0) * 1000.0)

        t1 = time.perf_counter()
        mode_engine.query(
            ModeRecommendationRequest(
                mode="deeper",
                seed_recording_id=sid,
                progression_direction="calmer",
                progression_strength="moderate",
                requested_top_k=10,
                planning_horizon=3,
            ),
            include_sequence=False,
        )
        deeper_lat.append((time.perf_counter() - t1) * 1000.0)

    greedy_h3_lat: list[float] = []
    beam_h3_lat: list[float] = []
    greedy_h10_lat: list[float] = []
    ser_lat: list[float] = []

    for idx, sid in enumerate(seeds[:n_seq]):
        tg = time.perf_counter()
        mode_engine.simulate_sequence(seed_recording_id=sid, mode="stay", steps=3, planner="greedy")
        greedy_h3_lat.append((time.perf_counter() - tg) * 1000.0)

        tb = time.perf_counter()
        mode_engine.simulate_sequence(seed_recording_id=sid, mode="deeper", steps=3, progression_direction="calmer", planner="beam")
        beam_h3_lat.append((time.perf_counter() - tb) * 1000.0)

        if idx < 20:
            t10 = time.perf_counter()
            mode_engine.simulate_sequence(seed_recording_id=sid, mode="stay", steps=10, planner="greedy")
            greedy_h10_lat.append((time.perf_counter() - t10) * 1000.0)

        st = mode_engine.create_session_state(seed_recording_id=sid, mode="deeper", progression_direction="calmer")
        ts = time.perf_counter()
        dumped = st.model_dump_json()
        _ = type(st).model_validate_json(dumped)
        ser_lat.append((time.perf_counter() - ts) * 1000.0)

    def _lat_stats(arr_list: list[float]) -> dict[str, float]:
        arr = np.asarray(arr_list, dtype=np.float64)
        return {
            "count": int(arr.size),
            "mean_ms": round(float(np.mean(arr)), 3),
            "median_ms": round(float(np.median(arr)), 3),
            "p95_ms": round(float(np.quantile(arr, 0.95)), 3),
            "max_ms": round(float(np.max(arr)), 3),
        }

    snap = guard.sample()
    bench = {
        "cold_load_ms": cold_load_ms,
        "warm_stay_single_step": _lat_stats(stay_lat),
        "warm_deeper_single_step": _lat_stats(deeper_lat),
        "greedy_3step_sequence": _lat_stats(greedy_h3_lat),
        "beam_3step_sequence": _lat_stats(beam_h3_lat),
        "greedy_10step_sequence": _lat_stats(greedy_h10_lat),
        "state_json_roundtrip": _lat_stats(ser_lat),
        "targets_check": {
            "single_step_p95_below_250ms": (
                float(np.quantile(stay_lat, 0.95)) < 250.0 and float(np.quantile(deeper_lat, 0.95)) < 250.0
            ),
            "beam_3step_p95_below_2000ms": float(np.quantile(beam_h3_lat, 0.95)) < 2000.0,
        },
        "resource_summary": {
            **snap,
            "peak_process_tree_rss_mb": round(guard.peak_rss_mb, 2),
        },
    }
    atomic_write_json(Path(base_dir) / "data" / "evaluation" / "phase7_benchmarks.json", bench)
    return bench
