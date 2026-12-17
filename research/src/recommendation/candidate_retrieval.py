from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.neighbors import NearestNeighbors

from src.models.model_registry import compute_file_sha256
from src.recommendation.feature_repository import FeatureRepository


def build_and_save_candidate_index(
    *,
    base_dir: Path,
    repo: FeatureRepository,
) -> dict[str, Any]:
    """
    Build exact cosine/Euclidean scikit-learn NearestNeighbors retrieval indexes over the
    212-dim acoustic space, PCA-32 space, and predicted 2-dim valence-arousal space.
    """
    t0 = time.perf_counter()
    idx_dir = Path(base_dir) / "data" / "indexes"
    idx_dir.mkdir(parents=True, exist_ok=True)

    nn_acoustic = NearestNeighbors(metric="cosine", algorithm="brute").fit(repo.norm_matrix)
    nn_pca = NearestNeighbors(metric="euclidean", algorithm="brute").fit(repo.pca_matrix)

    valid_emo_mask = repo.has_pred_emotion
    emo_indices = np.where(valid_emo_mask)[0]
    emo_coords = np.column_stack([repo.pred_valence[emo_indices], repo.pred_arousal[emo_indices]])
    nn_emotion = NearestNeighbors(metric="euclidean", algorithm="brute").fit(emo_coords)

    bundle = {
        "track_ids": repo.track_ids,
        "nn_acoustic": nn_acoustic,
        "nn_pca": nn_pca,
        "nn_emotion": nn_emotion,
        "emotion_track_indices": emo_indices,
    }
    art_path = idx_dir / "candidate_index.joblib"
    tmp = art_path.with_suffix(".joblib.tmp")
    joblib.dump(bundle, tmp, compress=2)
    os.replace(tmp, art_path)

    manifest = {
        "index_version": "1.0.0",
        "corpus_size": len(repo.track_ids),
        "acoustic_dim": int(repo.norm_matrix.shape[1]),
        "pca_dim": int(repo.pca_matrix.shape[1]),
        "emotion_indexed_tracks": int(len(emo_indices)),
        "artifact_path": str(art_path),
        "artifact_sha256": compute_file_sha256(art_path),
        "artifact_size_bytes": art_path.stat().st_size,
        "build_seconds": round(time.perf_counter() - t0, 4),
        "built_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    man_path = idx_dir / "candidate_index_manifest.json"
    man_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def retrieve_pooled_candidates(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    acoustic_pool_size: int = 100,
    emotional_pool_size: int = 100,
    emotion_source: str = "predicted",
) -> list[int]:
    """
    Fast vectorized union of top acoustic candidates and top emotional candidates
    so emotionally compatible tracks from distinct genres/timbres are not filtered out.
    """
    n = len(repo.track_ids)
    # 1) Acoustic cosine top pool
    seed_vec = repo.norm_matrix[seed_idx]
    s_norm = float(np.linalg.norm(seed_vec))
    c_norms = np.linalg.norm(repo.norm_matrix, axis=1)
    cos = (repo.norm_matrix @ seed_vec) / np.maximum(s_norm * c_norms, 1e-12)
    k_ac = min(n, max(1, acoustic_pool_size + 5))
    top_ac = np.argpartition(-cos, k_ac - 1)[:k_ac]

    pool_set = set(int(i) for i in top_ac)

    # 2) Emotional top pool when seed has emotion coordinates
    if emotion_source == "oracle_human" and repo.has_human_emotion[seed_idx]:
        sv, sa = repo.human_valence[seed_idx], repo.human_arousal[seed_idx]
        valid_mask = repo.has_human_emotion
        v_arr, a_arr = repo.human_valence, repo.human_arousal
    elif repo.has_pred_emotion[seed_idx]:
        sv, sa = repo.pred_valence[seed_idx], repo.pred_arousal[seed_idx]
        valid_mask = repo.has_pred_emotion
        v_arr, a_arr = repo.pred_valence, repo.pred_arousal
    else:
        valid_mask = None
        v_arr = a_arr = np.array([])
        sv = sa = 0.0

    if valid_mask is not None and np.any(valid_mask):
        cand_indices = np.where(valid_mask)[0]
        dists = (v_arr[cand_indices] - sv) ** 2 + (a_arr[cand_indices] - sa) ** 2
        k_em = min(len(cand_indices), max(1, emotional_pool_size + 5))
        top_em_rel = np.argpartition(dists, k_em - 1)[:k_em]
        for r in top_em_rel:
            pool_set.add(int(cand_indices[r]))

    return sorted(pool_set)
