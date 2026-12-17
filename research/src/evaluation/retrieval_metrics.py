from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.acoustic_similarity import vectorized_acoustic_screen
from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.engine import RecommendationEngine


def evaluate_retrieval_diagnostics(
    *,
    engine: RecommendationEngine,
    query_seed_ids: list[str],
    top_k: int = 10,
    seed: int = 42,
) -> dict[str, Any]:
    """
    Evaluate exact vs pooled recall@K, full-212 vs PCA-32 overlap, duplicate exclusion,
    and held-out DEAM annotation proxy emotional distance across Random, Acoustic-Only,
    Predicted-Hybrid, and Oracle-Human modes (kept strictly separated).
    """
    repo = engine.repo
    rng = np.random.default_rng(seed)

    pooled_recalls: list[float] = []
    pca_overlaps: list[float] = []
    dup_leaks = 0
    cross_genre_rates: list[float] = []
    cross_dataset_rates: list[float] = []

    va_dist_random: list[float] = []
    va_dist_acoustic: list[float] = []
    va_dist_pred_hybrid: list[float] = []
    va_dist_oracle_hybrid: list[float] = []

    all_indices = np.arange(len(repo.track_ids))

    for sid in query_seed_ids:
        s_idx = repo.id_to_idx[sid]
        resp_exact = engine.query(
            RecommendationRequest(seed_recording_id=sid, top_k=top_k, use_pooled_retrieval=False, emotion_source="predicted")
        )
        resp_pool = engine.query(
            RecommendationRequest(seed_recording_id=sid, top_k=top_k, use_pooled_retrieval=True, emotion_source="predicted")
        )
        resp_ac = engine.query(
            RecommendationRequest(seed_recording_id=sid, top_k=top_k, ablation_mode="acoustic_only")
        )
        if not isinstance(resp_exact, RecommendationResponse) or not isinstance(resp_pool, RecommendationResponse) or not isinstance(resp_ac, RecommendationResponse):
            continue

        exact_ids = [c.candidate_recording_id for c in resp_exact.recommendations]
        pool_ids = [c.candidate_recording_id for c in resp_pool.recommendations]
        ac_ids = [c.candidate_recording_id for c in resp_ac.recommendations]

        if exact_ids:
            pooled_recalls.append(len(set(exact_ids) & set(pool_ids)) / len(exact_ids))

        # Full-212 cosine top-K vs PCA-32 Euclidean top-K overlap
        cos_212 = vectorized_acoustic_screen(repo.norm_matrix[s_idx], repo.norm_matrix, metric="cosine")
        cos_212[s_idx] = -1.0
        top_212 = set(np.argpartition(-cos_212, top_k)[:top_k].tolist())
        euc_pca = vectorized_acoustic_screen(repo.pca_matrix[s_idx], repo.pca_matrix, metric="euclidean")
        euc_pca[s_idx] = -1.0
        top_pca = set(np.argpartition(-euc_pca, top_k)[:top_k].tolist())
        pca_overlaps.append(len(top_212 & top_pca) / float(top_k))

        seed_grp = repo.recording_group_ids[s_idx]
        seed_genres = set((repo.metadata_by_id.get(sid) or {}).get("genres") or [])
        seed_ds = repo.dataset_ids[s_idx]

        cg = 0
        cd = 0
        for cid in exact_ids:
            c_idx = repo.id_to_idx[cid]
            if cid == sid or repo.recording_group_ids[c_idx] == seed_grp:
                dup_leaks += 1
            cand_genres = set((repo.metadata_by_id.get(cid) or {}).get("genres") or [])
            if seed_genres and cand_genres and not (seed_genres & cand_genres):
                cg += 1
            if repo.dataset_ids[c_idx] != seed_ds:
                cd += 1
        if exact_ids:
            cross_genre_rates.append(cg / len(exact_ids))
            cross_dataset_rates.append(cd / len(exact_ids))

        # Held-out human V/A proxy distance (evaluated ONLY where candidate also has human DEAM targets)
        if repo.has_human_emotion[s_idx]:
            sv, sa = repo.human_valence[s_idx], repo.human_arousal[s_idx]

            def _mean_va_dist(cids: list[str]) -> float | None:
                ds = []
                for cid in cids:
                    ci = repo.id_to_idx[cid]
                    if repo.has_human_emotion[ci]:
                        ds.append(float(np.hypot(sv - repo.human_valence[ci], sa - repo.human_arousal[ci])))
                return float(np.mean(ds)) if ds else None

            d_ac = _mean_va_dist(ac_ids)
            d_ph = _mean_va_dist(exact_ids)
            if d_ac is not None:
                va_dist_acoustic.append(d_ac)
            if d_ph is not None:
                va_dist_pred_hybrid.append(d_ph)

            resp_oracle = engine.query(
                RecommendationRequest(
                    seed_recording_id=sid,
                    top_k=top_k,
                    use_pooled_retrieval=False,
                    emotion_source="oracle_human",
                    dataset_filter=["deam"],
                )
            )
            if isinstance(resp_oracle, RecommendationResponse):
                d_oh = _mean_va_dist([c.candidate_recording_id for c in resp_oracle.recommendations])
                if d_oh is not None:
                    va_dist_oracle_hybrid.append(d_oh)

            # Random DEAM baseline
            rand_picks = rng.choice(all_indices[repo.has_human_emotion], size=min(top_k, int(repo.has_human_emotion.sum())), replace=False)
            d_rnd = _mean_va_dist([repo.track_ids[i] for i in rand_picks if i != s_idx])
            if d_rnd is not None:
                va_dist_random.append(d_rnd)

    return {
        "evaluated_queries": len(query_seed_ids),
        "top_k": top_k,
        "pooled_vs_exact_recall_at_k": round(float(np.mean(pooled_recalls)), 5) if pooled_recalls else None,
        "full_212_vs_pca32_overlap_at_k": round(float(np.mean(pca_overlaps)), 5) if pca_overlaps else None,
        "duplicate_or_seed_leaks": dup_leaks,
        "mean_cross_genre_rate_at_k": round(float(np.mean(cross_genre_rates)), 5) if cross_genre_rates else None,
        "mean_cross_dataset_rate_at_k": round(float(np.mean(cross_dataset_rates)), 5) if cross_dataset_rates else None,
        "deam_annotation_proxy_va_distance_at_k": {
            "note": "Annotation-based proxy on DEAM candidates only; NOT validated human listener preference accuracy.",
            "random_deam_mean_dist": round(float(np.mean(va_dist_random)), 5) if va_dist_random else None,
            "acoustic_only_mean_dist": round(float(np.mean(va_dist_acoustic)), 5) if va_dist_acoustic else None,
            "predicted_hybrid_mean_dist": round(float(np.mean(va_dist_pred_hybrid)), 5) if va_dist_pred_hybrid else None,
            "oracle_human_hybrid_mean_dist": round(float(np.mean(va_dist_oracle_hybrid)), 5) if va_dist_oracle_hybrid else None,
        },
    }
