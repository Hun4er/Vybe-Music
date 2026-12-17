from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.decomposition import PCA


def fit_and_export_baseline_embeddings(
    normalized_df: pd.DataFrame,
    *,
    feature_order: list[str],
    emb_cfg: dict[str, Any],
    parquet_out_path: Path,
    params_out_path: Path,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Approach A — Lightweight engineered-feature PCA baseline fit strictly on training rows.
    Explicitly marked non-neural (`is_pretrained_neural = false`); neural models remain deferred.
    """
    base_cfg = emb_cfg.get("engineered_baseline") or {}
    fit_split = str(base_cfg.get("fit_split", "train"))
    exclude_ds = set(base_cfg.get("exclude_datasets_from_fit") or ["local_cc0_audio"])
    requested_dim = int(base_cfg.get("n_components", 32))
    seed = int(base_cfg.get("random_state", 42))
    whiten = bool(base_cfg.get("whiten", False))

    train_mask = (normalized_df["dataset_split"] == fit_split) & (
        ~normalized_df["dataset_id"].isin(exclude_ds)
    )
    if int(train_mask.sum()) == 0:
        train_mask = normalized_df["dataset_split"] == fit_split

    X_train = normalized_df.loc[train_mask, feature_order].to_numpy(dtype=np.float64)
    X_all = normalized_df[feature_order].to_numpy(dtype=np.float64)

    n_components = max(1, min(requested_dim, X_train.shape[0], X_train.shape[1]))
    pca = PCA(n_components=n_components, whiten=whiten, random_state=seed)
    pca.fit(X_train)
    coords = pca.transform(X_all)

    if not np.all(np.isfinite(coords)):
        raise ValueError("Non-finite coordinates produced by baseline PCA transform.")

    emb_cols = [f"emb_pca_{i + 1}" for i in range(n_components)]
    meta_df = normalized_df[
        ["research_track_id", "recording_group_id", "dataset_id", "dataset_split"]
    ].copy()
    meta_df["embedding_model_version"] = str(base_cfg.get("id", "engineered_pca_v1"))
    meta_df["is_pretrained_neural"] = False
    emb_block = pd.DataFrame(coords.astype(np.float32), columns=emb_cols, index=normalized_df.index)
    out_df = pd.concat([meta_df, emb_block], axis=1)

    parquet_out_path.parent.mkdir(parents=True, exist_ok=True)
    out_df.to_parquet(parquet_out_path, index=False)

    meta = {
        "embedding_model_version": str(base_cfg.get("id", "engineered_pca_v1")),
        "is_pretrained_neural": False,
        "requested_dimensions": requested_dim,
        "actual_dimensions": n_components,
        "train_row_count": int(train_mask.sum()),
        "total_transformed_rows": int(out_df.shape[0]),
        "explained_variance_ratio_sum": round(float(np.sum(pca.explained_variance_ratio_)), 6),
        "explained_variance_ratio": [round(float(v), 6) for v in pca.explained_variance_ratio_],
        "random_state": seed,
        "fitted_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    params_out_path.parent.mkdir(parents=True, exist_ok=True)
    params_out_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return out_df, meta
