from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.context.recent_history import DEFAULT_UNKNOWN_ARTIST_TOKENS, normalize_artist_tokens
from src.recommendation.feature_repository import FeatureRepository


def compute_repetition_penalties(
    *,
    repo: FeatureRepository,
    current_recording_id: str,
    eligible_indices: np.ndarray,
    accepted_history: list[str],
    div_cfg: dict[str, Any],
) -> dict[str, np.ndarray]:
    """
    Compute per-candidate repetition safeguards:
      - consecutive_same_group: True if candidate shares recording_group_id with current track
      - artist_repeat_counts: count of shared valid artist tokens within recent window
      - repetition_penalties: bounded penalty applied for repeated artists within window
    Unknown artist tokens are never conflated into a single shared artist.
    """
    n = eligible_indices.size
    if n == 0:
        empty_f = np.empty(0, dtype=np.float64)
        empty_b = np.empty(0, dtype=bool)
        empty_i = np.empty(0, dtype=np.int64)
        return {
            "consecutive_same_group": empty_b,
            "artist_repeat_counts": empty_i,
            "repetition_penalties": empty_f,
        }

    artist_window = int(div_cfg.get("artist_repeat_window", 5))
    artist_pen_unit = float(div_cfg.get("artist_repeat_penalty", 0.14))
    unknown_tokens = frozenset(
        str(t).strip().lower() for t in (div_cfg.get("unknown_artist_tokens") or DEFAULT_UNKNOWN_ARTIST_TOKENS)
    )

    # Recent valid artists from accepted history
    recent_artists: set[str] = set()
    for tid in accepted_history[-artist_window:]:
        meta = repo.metadata_by_id.get(tid) or {}
        recent_artists.update(normalize_artist_tokens(meta.get("artists"), unknown_tokens=unknown_tokens))

    cur_idx = repo.id_to_idx.get(current_recording_id)
    cur_group = repo.recording_group_ids[cur_idx] if cur_idx is not None else ""

    same_grp = np.zeros(n, dtype=bool)
    artist_cnt = np.zeros(n, dtype=np.int64)
    penalties = np.zeros(n, dtype=np.float64)

    for i, c_idx in enumerate(eligible_indices):
        idx = int(c_idx)
        if cur_group and repo.recording_group_ids[idx] == cur_group:
            same_grp[i] = True
        cid = repo.track_ids[idx]
        c_artists = normalize_artist_tokens((repo.metadata_by_id.get(cid) or {}).get("artists"), unknown_tokens=unknown_tokens)
        overlap = sum(1 for a in c_artists if a in recent_artists)
        artist_cnt[i] = overlap
        if overlap > 0:
            penalties[i] = min(0.30, artist_pen_unit * overlap)

    return {
        "consecutive_same_group": same_grp,
        "artist_repeat_counts": artist_cnt,
        "repetition_penalties": penalties,
    }
