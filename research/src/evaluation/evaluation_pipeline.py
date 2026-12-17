from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import numpy as np

from src.evaluation.ablation import run_ablation_suite
from src.evaluation.retrieval_metrics import evaluate_retrieval_diagnostics
from src.evaluation.transition_metrics import evaluate_transition_diagnostics
from src.evaluation.robustness import evaluate_robustness_and_fairness
from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.engine import RecommendationEngine
from src.utils.resources import ResourceGuard


def run_recommendation_evaluation_and_benchmark(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
    run_eval: bool = True,
    run_benchmark: bool = True,
) -> dict[str, Any]:
    root = Path(base_dir)
    eval_cfg = configs.get("evaluation") or {}
    seed = int(eval_cfg.get("random_seed", 42))
    ret_cfg = eval_cfg.get("retrieval_eval") or {}
    bnc_cfg = eval_cfg.get("benchmark") or {}
    top_k = int(ret_cfg.get("top_k", 10))
    ablation_variants = list(eval_cfg.get("ablation_variants") or ["acoustic_only", "hybrid_confidence_aware"])

    t_load0 = time.perf_counter()
    engine = RecommendationEngine.from_base_dir(root, configs)
    cold_load_sec = time.perf_counter() - t_load0

    repo = engine.repo
    deam_test_ids = [
        tid for tid, ds, sp in zip(repo.track_ids, repo.dataset_ids, repo.dataset_splits)
        if ds == "deam" and sp == "test"
    ]
    fma_test_ids = [
        tid for tid, ds, sp in zip(repo.track_ids, repo.dataset_ids, repo.dataset_splits)
        if ds == "fma_small" and sp == "test"
    ]
    # Use held-out test IDs for reporting + mixed robustness sample (100 DEAM test + 60 FMA test)
    eval_deam_sample = deam_test_ids[: min(100, len(deam_test_ids))]
    mixed_sample = eval_deam_sample + fma_test_ids[: min(60, len(fma_test_ids))]

    output: dict[str, Any] = {
        "feature_load_seconds": round(cold_load_sec, 4),
    }

    if run_eval:
        guard.check_memory()
        retrieval = evaluate_retrieval_diagnostics(
            engine=engine,
            query_seed_ids=eval_deam_sample,
            top_k=top_k,
            seed=seed,
        )
        ablation = run_ablation_suite(
            engine=engine,
            query_seed_ids=eval_deam_sample[:50],
            ablation_variants=ablation_variants,
            top_k=top_k,
        )
        transition = evaluate_transition_diagnostics(
            engine=engine,
            sample_seed_ids=mixed_sample[:30],
            top_k=top_k,
        )
        robustness = evaluate_robustness_and_fairness(
            engine=engine,
            base_dir=root,
            sample_seeds=mixed_sample[:80],
            top_k=top_k,
        )

        # Verify unknown & deferred seed handling explicitly
        unknown_res = engine.query(RecommendationRequest(seed_recording_id="youtube:dQw4w9WgXcQ", top_k=5))
        deferred_id = next(iter(sorted(repo.all_canonical_ids - set(repo.track_ids))), "fma_small:99999999")
        deferred_res = engine.query(RecommendationRequest(seed_recording_id=deferred_id, top_k=5))

        eval_payload = {
            "evaluated_at_seed": seed,
            "deam_test_query_count": len(eval_deam_sample),
            "mixed_robustness_query_count": len(mixed_sample[:80]),
            "retrieval_diagnostics": retrieval,
            "ablation_comparison": ablation,
            "transition_diagnostics": transition,
            "robustness_and_fairness": robustness,
            "unknown_seed_check": {
                "status": unknown_res.status,
                "reason_code": getattr(unknown_res, "reason_code", None),
            },
            "missing_or_deferred_check": {
                "status": deferred_res.status,
                "reason_code": getattr(deferred_res, "reason_code", None),
            },
            "resource_summary": guard.summary(),
        }
        eval_dir = root / "data" / "evaluation"
        eval_dir.mkdir(parents=True, exist_ok=True)
        out_p = eval_dir / "phase6_evaluation_summary.json"
        tmp = out_p.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(eval_payload, indent=2), encoding="utf-8")
        os.replace(tmp, out_p)
        eval_payload["summary_path"] = str(out_p)
        output["evaluation"] = eval_payload

    if run_benchmark:
        guard.check_memory()
        warm_n = int(bnc_cfg.get("warm_queries", 100))
        bench_ids = (deam_test_ids + fma_test_ids)[:warm_n]
        # Measure cold start as repository load + first query
        t_cold0 = time.perf_counter()
        first_resp = engine.query(RecommendationRequest(seed_recording_id=bench_ids[0], top_k=top_k))
        first_query_ms = (time.perf_counter() - t_cold0) * 1000.0
        cold_total_ms = cold_load_sec * 1000.0 + first_query_ms

        lat_exact: list[float] = []
        lat_pooled: list[float] = []
        for sid in bench_ids:
            r_ex = engine.query(RecommendationRequest(seed_recording_id=sid, top_k=top_k, use_pooled_retrieval=False))
            if isinstance(r_ex, RecommendationResponse):
                lat_exact.append(r_ex.total_execution_latency_ms)
            r_pl = engine.query(RecommendationRequest(seed_recording_id=sid, top_k=top_k, use_pooled_retrieval=True))
            if isinstance(r_pl, RecommendationResponse):
                lat_pooled.append(r_pl.total_execution_latency_ms)

        bench_payload = {
            "corpus_size": len(repo.track_ids),
            "top_k": top_k,
            "cold_feature_load_ms": round(cold_load_sec * 1000.0, 3),
            "cold_first_query_total_ms": round(cold_total_ms, 3),
            "warm_queries_count": len(lat_exact),
            "warm_exact_full_corpus_ms": {
                "mean": round(float(np.mean(lat_exact)), 3) if lat_exact else None,
                "median": round(float(np.median(lat_exact)), 3) if lat_exact else None,
                "p95": round(float(np.percentile(lat_exact, 95)), 3) if lat_exact else None,
                "max": round(float(np.max(lat_exact)), 3) if lat_exact else None,
            },
            "warm_pooled_retrieval_ms": {
                "mean": round(float(np.mean(lat_pooled)), 3) if lat_pooled else None,
                "median": round(float(np.median(lat_pooled)), 3) if lat_pooled else None,
                "p95": round(float(np.percentile(lat_pooled, 95)), 3) if lat_pooled else None,
                "max": round(float(np.max(lat_pooled)), 3) if lat_pooled else None,
            },
            "warm_target_ms": float(bnc_cfg.get("warm_target_ms", 250.0)),
            "resource_summary": guard.summary(),
        }
        rep_dir = root / "reports"
        rep_dir.mkdir(parents=True, exist_ok=True)
        b_out = rep_dir / "phase6_benchmarks.json"
        b_out.write_text(json.dumps(bench_payload, indent=2), encoding="utf-8")
        bench_payload["report_path"] = str(b_out)
        output["benchmark"] = bench_payload

    return output
