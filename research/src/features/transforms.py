from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import pandas as pd
import sklearn
import yaml
from sklearn.decomposition import PCA


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp.{os.getpid()}")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _atomic_write_npz(path: Path, **arrays: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp.{os.getpid()}.npz")
    np.savez(tmp, **arrays)
    os.replace(tmp, path)


def verify_frozen_normalization(
    base_dir: Path,
    *,
    tolerance: float = 1e-9,
    write_audit: bool = True,
) -> dict[str, Any]:
    """
    Audits the original train-fitted normalization parameters and verifies full numerical
    parity across all 2,802 existing normalized feature rows without mutating baseline tables.
    """
    root = Path(base_dir)
    froot = root / "data" / "features"
    norm_params_path = froot / "manifests" / "normalization_params.json"
    ac_path = froot / "acoustic" / "acoustic_features.parquet"
    nm_path = froot / "acoustic" / "normalized_features.parquet"

    for p in (norm_params_path, ac_path, nm_path):
        if not p.exists():
            raise FileNotFoundError(f"Required normalization audit artifact missing: {p}")

    params = json.loads(norm_params_path.read_text(encoding="utf-8"))
    feature_order: list[str] = list(params["feature_order"])
    if len(feature_order) != int(params.get("feature_count", len(feature_order))):
        raise ValueError("Normalization feature_count does not match feature_order length.")

    fitted_splits = list(params.get("fitted_on_splits") or [])
    excluded_ds = list(params.get("excluded_datasets_from_fit") or [])
    if fitted_splits != ["train"]:
        raise ValueError(f"Unexpected normalization fit splits: {fitted_splits}")
    if "local_cc0_audio" not in excluded_ds:
        raise ValueError("Synthetic dataset local_cc0_audio must be excluded from normalization fit.")

    log1p_cols = list(params.get("log1p_columns") or [])
    means_dict: dict[str, float] = params["means"]
    stds_dict: dict[str, float] = params["stds"]
    means_vec = np.array([float(means_dict[c]) for c in feature_order], dtype=np.float64)
    stds_vec = np.array([float(stds_dict[c]) for c in feature_order], dtype=np.float64)
    if not np.all(np.isfinite(means_vec)) or not np.all(np.isfinite(stds_vec)):
        raise ValueError("Non-finite mean or std found in normalization_params.json.")
    if np.any(stds_vec <= 0.0):
        raise ValueError("Zero or negative std found in normalization_params.json.")

    ac_df = pd.read_parquet(ac_path)
    nm_df = pd.read_parquet(nm_path)
    ac_aligned = ac_df.set_index("research_track_id").loc[nm_df["research_track_id"]].reset_index()

    train_count = int(
        ((ac_aligned["dataset_split"] == "train") & (~ac_aligned["dataset_id"].isin(excluded_ds))).sum()
    )
    if train_count != int(params["train_row_count"]):
        raise ValueError(
            f"Training row count mismatch: expected {params['train_row_count']}, observed {train_count}."
        )

    work = ac_aligned[feature_order].astype(np.float64).copy()
    for col in log1p_cols:
        work[col] = np.log1p(np.maximum(0.0, work[col]))

    recomputed = (work.to_numpy(dtype=np.float64) - means_vec) / stds_vec
    stored = nm_df[feature_order].to_numpy(dtype=np.float64)
    diff = np.abs(recomputed - stored)
    max_abs = float(np.max(diff))
    mae = float(np.mean(diff))
    rmse = float(np.sqrt(np.mean(np.square(diff))))

    if max_abs > tolerance:
        raise ValueError(
            f"Frozen normalization parity check failed: max_abs_error={max_abs:.3e} > tolerance={tolerance:.3e}"
        )

    audit = {
        "normalization_version": str(params.get("normalization_version", "1.0.0")),
        "method": str(params.get("method", "standard")),
        "params_path": "data/features/manifests/normalization_params.json",
        "params_sha256": _sha256_file(norm_params_path),
        "feature_count": len(feature_order),
        "compared_rows": int(stored.shape[0]),
        "compared_dims": int(stored.shape[1]),
        "train_row_count": train_count,
        "fitted_on_splits": fitted_splits,
        "excluded_datasets_from_fit": excluded_ds,
        "log1p_column_count": len(log1p_cols),
        "constant_columns": list(params.get("constant_columns") or []),
        "max_abs_error": max_abs,
        "mae": mae,
        "rmse": rmse,
        "tolerance": tolerance,
        "parity_passed": True,
        "audited_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    if write_audit:
        _atomic_write_json(froot / "manifests" / "normalization_audit_v1.json", audit)
    return audit


def reconstruct_and_persist_frozen_pca(
    base_dir: Path,
    *,
    tolerance: float = 1e-6,
) -> dict[str, Any]:
    """
    Reconstructs the exact frozen PCA-32 model from the immutable 2,052 training rows
    of normalized_features.parquet, verifies numerical parity across ALL 2,802 embeddings,
    and persists parameters + SHA-256 provenance atomically.
    """
    root = Path(base_dir)
    froot = root / "data" / "features"
    nm_path = froot / "acoustic" / "normalized_features.parquet"
    norm_params_path = froot / "manifests" / "normalization_params.json"
    emb_path = froot / "embeddings" / "baseline_pca_v1.parquet"
    pca_params_path = froot / "manifests" / "pca_params.json"
    emb_cfg_path = root / "configs" / "embeddings.yaml"

    for p in (nm_path, norm_params_path, emb_path, pca_params_path):
        if not p.exists():
            raise FileNotFoundError(f"Required PCA reconstruction artifact missing: {p}")

    norm_params = json.loads(norm_params_path.read_text(encoding="utf-8"))
    pca_params = json.loads(pca_params_path.read_text(encoding="utf-8"))
    emb_cfg = (
        yaml.safe_load(emb_cfg_path.read_text(encoding="utf-8")) if emb_cfg_path.exists() else {}
    ) or {}
    base_cfg = emb_cfg.get("engineered_baseline") or {}

    feature_order: list[str] = list(norm_params["feature_order"])
    n_components = int(pca_params.get("actual_dimensions", base_cfg.get("n_components", 32)))
    random_state = int(pca_params.get("random_state", base_cfg.get("random_state", 42)))
    whiten = bool(base_cfg.get("whiten", False))
    fit_split = str(base_cfg.get("fit_split", "train"))
    exclude_ds = set(base_cfg.get("exclude_datasets_from_fit") or ["local_cc0_audio"])
    emb_version = str(pca_params.get("embedding_model_version", base_cfg.get("id", "engineered_pca_v1")))

    nm_df = pd.read_parquet(nm_path)
    emb_df = pd.read_parquet(emb_path)
    emb_aligned = emb_df.set_index("research_track_id").loc[nm_df["research_track_id"]].reset_index()

    train_mask = (nm_df["dataset_split"] == fit_split) & (~nm_df["dataset_id"].isin(exclude_ds))
    train_count = int(train_mask.sum())
    if train_count != int(pca_params.get("train_row_count", train_count)):
        raise ValueError(
            f"PCA training row count mismatch: expected {pca_params.get('train_row_count')}, found {train_count}."
        )

    X_train = nm_df.loc[train_mask, feature_order].to_numpy(dtype=np.float64)
    X_all = nm_df[feature_order].to_numpy(dtype=np.float64)

    pca = PCA(n_components=n_components, whiten=whiten, random_state=random_state)
    pca.fit(X_train)
    reconstructed = pca.transform(X_all).astype(np.float32)

    emb_cols = [f"emb_pca_{i + 1}" for i in range(n_components)]
    stored = emb_aligned[emb_cols].to_numpy(dtype=np.float32)
    diff = np.abs(reconstructed.astype(np.float64) - stored.astype(np.float64))
    max_abs = float(np.max(diff))
    mae = float(np.mean(diff))
    rmse = float(np.sqrt(np.mean(np.square(diff))))

    if max_abs >= tolerance:
        raise ValueError(
            f"Frozen PCA-32 reconstruction failed parity check: max_abs_error={max_abs:.3e} >= {tolerance:.3e}"
        )

    npz_path = froot / "manifests" / "pca_v1_frozen_model.npz"
    meta_path = froot / "manifests" / "pca_v1_frozen_model.json"
    _atomic_write_npz(
        npz_path,
        components=np.asarray(pca.components_, dtype=np.float64),
        mean=np.asarray(pca.mean_, dtype=np.float64),
        explained_variance=np.asarray(pca.explained_variance_, dtype=np.float64),
        explained_variance_ratio=np.asarray(pca.explained_variance_ratio_, dtype=np.float64),
        singular_values=np.asarray(pca.singular_values_, dtype=np.float64),
    )
    npz_sha = _sha256_file(npz_path)

    feature_schema_version = str(
        nm_df["feature_schema_version"].iloc[0] if "feature_schema_version" in nm_df.columns else "1.0.0"
    )
    meta = {
        "embedding_model_version": emb_version,
        "transformation_version": "1.0.0",
        "feature_schema_version": feature_schema_version,
        "normalization_version": str(norm_params.get("normalization_version", "1.0.0")),
        "n_components": n_components,
        "feature_count": len(feature_order),
        "feature_order": feature_order,
        "fit_split": fit_split,
        "excluded_datasets_from_fit": sorted(exclude_ds),
        "training_row_count": train_count,
        "compared_rows": int(stored.shape[0]),
        "compared_dims": int(stored.shape[1]),
        "svd_solver": str(getattr(pca, "svd_solver_", pca.svd_solver)),
        "whiten": whiten,
        "random_state": random_state,
        "explained_variance_ratio_sum": round(float(np.sum(pca.explained_variance_ratio_)), 6),
        "parity_verification": {
            "max_abs_error": max_abs,
            "mae": mae,
            "rmse": rmse,
            "tolerance": tolerance,
            "passed": True,
        },
        "weights_path": "data/features/manifests/pca_v1_frozen_model.npz",
        "weights_sha256": npz_sha,
        "normalization_params_sha256": _sha256_file(norm_params_path),
        "baseline_embeddings_sha256": _sha256_file(emb_path),
        "dependency_versions": {
            "numpy": str(np.__version__),
            "pandas": str(pd.__version__),
            "scikit_learn": str(sklearn.__version__),
            "librosa": str(librosa.__version__),
        },
        "persisted_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    _atomic_write_json(meta_path, meta)
    return meta


@dataclass
class FrozenFeatureTransformer:
    """
    Immutable train-fitted 212-dim normalization + PCA-32 transformation loaded from
    checksum-verified frozen artifacts. Rejects schema mismatches and non-finite inputs.
    """

    feature_order: list[str]
    log1p_columns: set[str]
    norm_means: np.ndarray
    norm_stds: np.ndarray
    pca_mean: np.ndarray
    pca_components: np.ndarray
    pca_whiten: bool
    pca_explained_variance: np.ndarray
    normalization_version: str
    embedding_model_version: str
    feature_schema_version: str
    weights_sha256: str

    @classmethod
    def load(cls, base_dir: Path) -> "FrozenFeatureTransformer":
        root = Path(base_dir)
        manifests = root / "data" / "features" / "manifests"
        norm_path = manifests / "normalization_params.json"
        pca_meta_path = manifests / "pca_v1_frozen_model.json"
        pca_npz_path = manifests / "pca_v1_frozen_model.npz"

        for p in (norm_path, pca_meta_path, pca_npz_path):
            if not p.exists():
                raise FileNotFoundError(f"Frozen feature transformation artifact missing: {p}")

        norm_params = json.loads(norm_path.read_text(encoding="utf-8"))
        pca_meta = json.loads(pca_meta_path.read_text(encoding="utf-8"))

        actual_sha = _sha256_file(pca_npz_path)
        expected_sha = str(pca_meta.get("weights_sha256") or "")
        if not expected_sha or actual_sha != expected_sha:
            raise ValueError(
                f"Frozen PCA weights checksum mismatch: expected {expected_sha}, got {actual_sha}."
            )

        norm_order = list(norm_params["feature_order"])
        pca_order = list(pca_meta["feature_order"])
        if norm_order != pca_order:
            raise ValueError("Frozen normalization feature_order does not match frozen PCA feature_order.")

        with np.load(pca_npz_path) as data:
            components = np.asarray(data["components"], dtype=np.float64)
            pca_mean = np.asarray(data["mean"], dtype=np.float64)
            explained_variance = np.asarray(data["explained_variance"], dtype=np.float64)

        means_vec = np.array([float(norm_params["means"][c]) for c in norm_order], dtype=np.float64)
        stds_vec = np.array([float(norm_params["stds"][c]) for c in norm_order], dtype=np.float64)
        if components.shape[1] != len(norm_order) or pca_mean.shape != (len(norm_order),):
            raise ValueError("Frozen PCA weight dimensions do not match 212-dim schema.")

        return cls(
            feature_order=norm_order,
            log1p_columns=set(norm_params.get("log1p_columns") or []),
            norm_means=means_vec,
            norm_stds=stds_vec,
            pca_mean=pca_mean,
            pca_components=components,
            pca_whiten=bool(pca_meta.get("whiten", False)),
            pca_explained_variance=explained_variance,
            normalization_version=str(norm_params.get("normalization_version", "1.0.0")),
            embedding_model_version=str(pca_meta.get("embedding_model_version", "engineered_pca_v1")),
            feature_schema_version=str(pca_meta.get("feature_schema_version", "1.0.0")),
            weights_sha256=actual_sha,
        )

    def transform_raw_features(self, raw_features: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
        missing = [c for c in self.feature_order if c not in raw_features]
        if missing:
            raise ValueError(f"Missing required acoustic feature columns: {missing[:5]} (count={len(missing)})")

        raw_vals = np.empty(len(self.feature_order), dtype=np.float64)
        for i, col in enumerate(self.feature_order):
            val = float(raw_features[col])
            if not np.isfinite(val):
                raise ValueError(f"Non-finite acoustic feature value at '{col}': {val}")
            if col in self.log1p_columns:
                val = float(np.log1p(max(0.0, val)))
            raw_vals[i] = val

        norm_vec = (raw_vals - self.norm_means) / self.norm_stds
        if not np.all(np.isfinite(norm_vec)):
            raise ValueError("Non-finite normalized feature values produced.")

        centered = norm_vec - self.pca_mean
        pca_raw = centered @ self.pca_components.T
        if self.pca_whiten:
            pca_raw = pca_raw / np.sqrt(np.maximum(self.pca_explained_variance, 1e-12))
        pca_vec = pca_raw.astype(np.float32)
        if not np.all(np.isfinite(pca_vec)):
            raise ValueError("Non-finite PCA coordinates produced.")
        return norm_vec, pca_vec


if __name__ == "__main__":
    research_root = Path(__file__).resolve().parents[2]
    norm_audit = verify_frozen_normalization(research_root)
    pca_audit = reconstruct_and_persist_frozen_pca(research_root)
    print(json.dumps({"normalization_audit": norm_audit, "pca_persistence": pca_audit}, indent=2))
