from __future__ import annotations

from typing import Any

from src.recommendation.feature_repository import FeatureRepository


def filter_eligible_candidates(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    candidate_indices: list[int] | None = None,
    excluded_recording_ids: list[str] | None = None,
    recently_played_ids: list[str] | None = None,
    allowed_splits: list[str] | None = None,
    dataset_filter: list[str] | None = None,
    allowed_recording_ids: list[str] | None = None,
    exclude_same_recording_group: bool = True,
) -> tuple[list[int], int]:
    """
    Filter candidates without excluding songs by genre, language, artist, or incomplete descriptive metadata.
    Returns (eligible_indices, excluded_count).
    """
    seed_id = repo.track_ids[seed_idx]
    seed_group = repo.recording_group_ids[seed_idx]

    blocked_ids = set(excluded_recording_ids or []) | set(recently_played_ids or []) | {seed_id}
    split_set = set(allowed_splits) if allowed_splits else None
    ds_set = set(dataset_filter) if dataset_filter else None
    allowed_set = set(allowed_recording_ids) if allowed_recording_ids is not None else None

    pool = candidate_indices if candidate_indices is not None else list(range(len(repo.track_ids)))
    eligible: list[int] = []
    excluded = 0

    for idx in pool:
        tid = repo.track_ids[idx]
        if allowed_set is not None and tid not in allowed_set:
            excluded += 1
            continue
        if tid in blocked_ids:
            excluded += 1
            continue
        if exclude_same_recording_group and repo.recording_group_ids[idx] == seed_group:
            excluded += 1
            continue
        if repo.processing_statuses[idx] == "failed":
            excluded += 1
            continue
        if split_set is not None and repo.dataset_splits[idx] not in split_set:
            excluded += 1
            continue
        if ds_set is not None and repo.dataset_ids[idx] not in ds_set:
            excluded += 1
            continue
        eligible.append(idx)

    return eligible, excluded
