from __future__ import annotations

from typing import Iterable

import numpy as np

from src.recommendation.feature_repository import FeatureRepository

MAX_ACCEPTED_HISTORY = 50
MAX_RECOMMENDED_CACHE = 50
MAX_QUEUED_CACHE = 30
MAX_PLAYED_HISTORY = 50
MAX_SKIPPED_HISTORY = 30
MAX_RECENT_ARTISTS = 20
MAX_PROCESSED_EVENTS = 200

DEFAULT_UNKNOWN_ARTIST_TOKENS = frozenset(
    {"", "unknown", "unknown artist", "various", "various artists", "n/a", "none", "null"}
)


def append_bounded(items: list[str], value: str, max_len: int) -> list[str]:
    updated = [*items, value]
    return updated[-max_len:] if len(updated) > max_len else updated


def normalize_artist_tokens(
    artists: Iterable[str] | None,
    unknown_tokens: frozenset[str] = DEFAULT_UNKNOWN_ARTIST_TOKENS,
) -> list[str]:
    """Return lowercase artist names excluding unknown/placeholder tokens."""
    out: list[str] = []
    for raw in artists or []:
        cleaned = str(raw).strip().lower()
        if cleaned and cleaned not in unknown_tokens:
            out.append(cleaned)
    return out


def compute_recent_centroids(
    *,
    repo: FeatureRepository,
    recent_ids: list[str],
    window: int = 5,
    emotion_source: str = "predicted",
) -> tuple[list[float] | None, dict[str, float] | None]:
    """
    Compute bounded recent-context acoustic PCA-32 and emotional centroids over the last
    `window` recordings with valid representations. Never imputes 0.0 for missing emotions.
    """
    valid_idxs = [repo.id_to_idx[tid] for tid in recent_ids[-window:] if tid in repo.id_to_idx]
    if not valid_idxs:
        return None, None

    pca_vec = np.mean(repo.pca_matrix[valid_idxs], axis=0)
    pca_list = [round(float(x), 5) for x in pca_vec]

    val_vals: list[float] = []
    aro_vals: list[float] = []
    for idx in valid_idxs:
        if emotion_source == "oracle_human":
            if repo.has_human_emotion[idx]:
                val_vals.append(float(repo.human_valence[idx]))
                aro_vals.append(float(repo.human_arousal[idx]))
        else:
            if repo.has_pred_emotion[idx]:
                val_vals.append(float(repo.pred_valence[idx]))
                aro_vals.append(float(repo.pred_arousal[idx]))

    emo_centroid: dict[str, float] | None = None
    if val_vals and aro_vals:
        emo_centroid = {
            "valence": round(float(np.mean(val_vals)), 5),
            "arousal": round(float(np.mean(aro_vals)), 5),
        }

    return pca_list, emo_centroid
