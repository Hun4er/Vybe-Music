from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.feature_repository import FeatureRepository


def compute_diversity_contributions(
    *,
    repo: FeatureRepository,
    current_idx: int,
    eligible_indices: np.ndarray,
    acoustic_scores: np.ndarray,
    div_cfg: dict[str, Any],
) -> dict[str, np.ndarray]:
    """
    Encourage controlled musical variation without imposing genre/language quotas:
      - soft penalty if acoustic similarity exceeds `near_duplicate_acoustic_threshold`
      - diversity_contribution scalar capturing healthy acoustic contrast + cross-genre openness
    """
    n = eligible_indices.size
    if n == 0:
        empty_f = np.empty(0, dtype=np.float64)
        empty_b = np.empty(0, dtype=bool)
        return {
            "redundancy_penalty": empty_f,
            "diversity_contribution": empty_f,
            "is_cross_genre": empty_b,
        }

    thresh = float(div_cfg.get("near_duplicate_acoustic_threshold", 0.96))
    pen_max = float(div_cfg.get("near_duplicate_acoustic_penalty", 0.15))

    excess = np.maximum(0.0, acoustic_scores - thresh)
    denom = max(1e-6, 1.0 - thresh)
    redundancy_pen = np.where(acoustic_scores >= thresh, pen_max * np.minimum(1.0, excess / denom), 0.0)

    # Healthy variation score: peaks in moderate-to-high similarity band [0.65, 0.90]
    variation = 1.0 - np.minimum(1.0, np.maximum(0.0, acoustic_scores - 0.90) / 0.10) * 0.50

    cur_id = repo.track_ids[current_idx]
    cur_genres = {str(g).strip().lower() for g in ((repo.metadata_by_id.get(cur_id) or {}).get("genres") or []) if g}
    cross_genre = np.zeros(n, dtype=bool)
    if cur_genres:
        for i, c_idx in enumerate(eligible_indices):
            cid = repo.track_ids[int(c_idx)]
            c_genres = {str(g).strip().lower() for g in ((repo.metadata_by_id.get(cid) or {}).get("genres") or []) if g}
            if c_genres and cur_genres.isdisjoint(c_genres):
                cross_genre[i] = True

    div_contrib = np.clip(0.85 * variation + np.where(cross_genre, 0.15, 0.0), 0.0, 1.0)
    return {
        "redundancy_penalty": redundancy_pen,
        "diversity_contribution": div_contrib,
        "is_cross_genre": cross_genre,
    }
