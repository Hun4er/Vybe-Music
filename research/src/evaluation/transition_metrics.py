from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.engine import RecommendationEngine


def evaluate_transition_diagnostics(
    *,
    engine: RecommendationEngine,
    sample_seed_ids: list[str],
    top_k: int = 10,
) -> dict[str, Any]:
    """
    Verify directional asymmetry (score(A->B) != score(B->A)), compare true_boundary
    pairs vs excerpt_boundary pairs, and report transition component distributions.
    """
    repo = engine.repo
    pair_deltas: list[float] = []
    asym_pairs = 0
    total_pairs = 0

    for sid in sample_seed_ids[:25]:
        resp = engine.query(RecommendationRequest(seed_recording_id=sid, top_k=top_k))
        if not isinstance(resp, RecommendationResponse):
            continue
        for cand in resp.recommendations[:5]:
            cmp_res = engine.compare_pair(seed_id=sid, candidate_id=cand.candidate_recording_id)
            if "transition_asymmetry_delta" in cmp_res:
                delta = float(cmp_res["transition_asymmetry_delta"])
                pair_deltas.append(delta)
                total_pairs += 1
                if delta > 1e-5:
                    asym_pairs += 1

    # Compare true_boundary vs dataset_excerpt distributions directly
    true_indices = [i for i, b in enumerate(repo.boundary_statuses) if b == "true_boundary"]
    excerpt_indices = [i for i, b in enumerate(repo.boundary_statuses) if b == "dataset_excerpt"][:56]

    true_scores: list[float] = []
    if len(true_indices) >= 2:
        for s_i in true_indices[:20]:
            resp = engine.query(
                RecommendationRequest(
                    seed_recording_id=repo.track_ids[s_i],
                    top_k=5,
                    ablation_mode="transition_only",
                )
            )
            if isinstance(resp, RecommendationResponse) and resp.recommendations:
                true_scores.extend(c.transition_score for c in resp.recommendations)

    excerpt_scores: list[float] = []
    for s_i in excerpt_indices[:20]:
        resp = engine.query(
            RecommendationRequest(
                seed_recording_id=repo.track_ids[s_i],
                top_k=5,
                ablation_mode="transition_only",
            )
        )
        if isinstance(resp, RecommendationResponse) and resp.recommendations:
            excerpt_scores.extend(c.transition_score for c in resp.recommendations)

    return {
        "directional_pairs_tested": total_pairs,
        "asymmetric_pair_count": asym_pairs,
        "mean_transition_asymmetry_delta": round(float(np.mean(pair_deltas)), 5) if pair_deltas else 0.0,
        "max_transition_asymmetry_delta": round(float(np.max(pair_deltas)), 5) if pair_deltas else 0.0,
        "true_boundary_tracks_count": len(true_indices),
        "true_boundary_top5_mean_score": round(float(np.mean(true_scores)), 5) if true_scores else None,
        "excerpt_boundary_top5_mean_score": round(float(np.mean(excerpt_scores)), 5) if excerpt_scores else None,
        "boundary_distribution_in_corpus": {
            "true_boundary": int(sum(1 for b in repo.boundary_statuses if b == "true_boundary")),
            "dataset_excerpt": int(sum(1 for b in repo.boundary_statuses if b == "dataset_excerpt")),
        },
    }
