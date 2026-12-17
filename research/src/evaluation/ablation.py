from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.engine import RecommendationEngine


def run_ablation_suite(
    *,
    engine: RecommendationEngine,
    query_seed_ids: list[str],
    ablation_variants: list[str],
    top_k: int = 10,
) -> dict[str, Any]:
    """
    Compare all 7 configured scoring ablations cleanly without synthetic relevance labels,
    reporting top-K Jaccard rank shift vs full confidence-aware hybrid and DEAM V/A proxy distance.
    """
    repo = engine.repo
    results: dict[str, Any] = {}

    baseline_rankings: dict[str, set[str]] = {}
    for sid in query_seed_ids:
        r = engine.query(RecommendationRequest(seed_recording_id=sid, top_k=top_k, ablation_mode="hybrid_confidence_aware"))
        if isinstance(r, RecommendationResponse):
            baseline_rankings[sid] = {c.candidate_recording_id for c in r.recommendations}

    for mode in ablation_variants:
        overall_scores: list[float] = []
        coverages: list[float] = []
        jaccards: list[float] = []
        deam_dists: list[float] = []
        fma_shares: list[float] = []

        for sid in query_seed_ids:
            resp = engine.query(
                RecommendationRequest(
                    seed_recording_id=sid,
                    top_k=top_k,
                    ablation_mode=mode,
                )
            )
            if not isinstance(resp, RecommendationResponse) or not resp.recommendations:
                continue

            cids = [c.candidate_recording_id for c in resp.recommendations]
            overall_scores.extend(c.overall_compatibility_score for c in resp.recommendations)
            coverages.extend(c.reliable_feature_coverage for c in resp.recommendations)
            fma_shares.append(
                sum(1 for c in resp.recommendations if (c.candidate_metadata or {}).get("dataset_id") == "fma_small")
                / len(resp.recommendations)
            )

            base_set = baseline_rankings.get(sid)
            if base_set:
                cur_set = set(cids)
                jaccards.append(len(base_set & cur_set) / max(1, len(base_set | cur_set)))

            s_idx = repo.id_to_idx[sid]
            if repo.has_human_emotion[s_idx]:
                sv, sa = repo.human_valence[s_idx], repo.human_arousal[s_idx]
                ds = []
                for cid in cids:
                    ci = repo.id_to_idx[cid]
                    if repo.has_human_emotion[ci]:
                        ds.append(float(np.hypot(sv - repo.human_valence[ci], sa - repo.human_arousal[ci])))
                if ds:
                    deam_dists.append(float(np.mean(ds)))

        results[mode] = {
            "mean_overall_score": round(float(np.mean(overall_scores)), 5) if overall_scores else None,
            "mean_reliable_coverage": round(float(np.mean(coverages)), 5) if coverages else None,
            "jaccard_overlap_vs_hybrid": round(float(np.mean(jaccards)), 5) if jaccards else None,
            "mean_fma_share_at_k": round(float(np.mean(fma_shares)), 5) if fma_shares else None,
            "deam_proxy_va_dist_at_k": round(float(np.mean(deam_dists)), 5) if deam_dists else None,
        }

    return results
