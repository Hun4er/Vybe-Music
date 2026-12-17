from __future__ import annotations

from src.recommendation.contracts import RecommendationCandidate


def rank_candidates_deterministically(
    candidates: list[RecommendationCandidate],
    *,
    top_k: int,
) -> list[RecommendationCandidate]:
    """
    Sort deterministically by descending overall_compatibility_score, then ascending
    candidate_recording_id so ties never depend on hash order or platform quirks.
    """
    ordered = sorted(
        candidates,
        key=lambda c: (-float(c.overall_compatibility_score), c.candidate_recording_id),
    )[:top_k]
    for rank_idx, item in enumerate(ordered, start=1):
        item.candidate_rank = rank_idx
    return ordered
