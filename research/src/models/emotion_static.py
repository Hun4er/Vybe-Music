from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import ElasticNet, Ridge
from sklearn.multioutput import MultiOutputRegressor

from src.evaluation.emotion_metrics import (
    compute_regression_metrics,
    recording_bootstrap_confidence_intervals,
)
from src.features.normalization import get_ordered_feature_columns
from src.models.baselines import MeanEmotionBaseline
from src.models.model_registry import save_model_artifact
from src.models.uncertainty import FeatureDistributionMonitor
from src.utils.resources import ResourceGuard

UNRELIABLE_EXCLUDED_SUBSET = {
    "estimated_key_index",
    "estimated_mode_major",
    "estimated_key_confidence",
    "tempo_bpm",
    "beat_count",
    "beat_interval_mean",
    "beat_interval_std",
    "rhythmic_regularity",
    "tempo_stability",
}


def _fit_deam_scaler_and_transform(
    ac_df: pd.DataFrame,
    feature_cols: list[str],
    train_mask: np.ndarray,
    norm_cfg: dict[str, Any],
) -> tuple[np.ndarray, dict[str, Any]]:
    skewed_prefixes = tuple(norm_cfg.get("skewed_feature_prefixes") or ())
    do_log = bool(norm_cfg.get("log_transform_skewed", True))
    log_cols = [
        c for c in feature_cols if do_log and skewed_prefixes and c.startswith(skewed_prefixes) and float(ac_df[c].min()) >= 0.0
    ]
    work = ac_df[feature_cols].astype(np.float64).copy()
    for col in log_cols:
        work[col] = np.log1p(np.maximum(0.0, work[col]))
    mat = work.to_numpy(dtype=np.float64)
    train_mat = mat[train_mask]
    means = np.mean(train_mat, axis=0)
    stds = np.std(train_mat, axis=0)
    safe_stds = np.where(stds < 1e-9, 1.0, stds)
    scaled = (mat - means) / safe_stds
    scaler_info = {
        "feature_order": feature_cols,
        "log1p_columns": log_cols,
        "means": {c: float(means[i]) for i, c in enumerate(feature_cols)},
        "stds": {c: float(safe_stds[i]) for i, c in enumerate(feature_cols)},
    }
    return scaled, scaler_info


def _prepare_representation_matrices(
    *,
    deam_ac: pd.DataFrame,
    deam_nm: pd.DataFrame,
    deam_emb: pd.DataFrame,
    feature_cols: list[str],
    norm_cfg: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """
    Prepare Representations A/B/C strictly aligned on DEAM recordings without touching FMA or targets:
      - full_212_mixed: Phase 5 standardized features (mixed train fit)
      - full_212_deam_scaled: Standardized strictly on 1,261 DEAM training rows
      - pca_32: Existing Phase 5 train-fitted PCA-32 engineered representation
      - reliable_subset: Subset removing low-confidence key/tempo scalars sensitive to partial flags
    """
    train_mask = (deam_ac["dataset_split"] == "train").to_numpy()
    deam_scaled_mat, deam_scaler = _fit_deam_scaler_and_transform(
        deam_ac, feature_cols, train_mask, norm_cfg
    )
    mixed_mat = deam_nm[feature_cols].to_numpy(dtype=np.float64)
    pca_cols = sorted([c for c in deam_emb.columns if c.startswith("emb_pca_")], key=lambda s: int(s.split("_")[-1]))
    pca_mat = deam_emb[pca_cols].to_numpy(dtype=np.float64)
    reliable_cols = [c for c in feature_cols if c not in UNRELIABLE_EXCLUDED_SUBSET]
    reliable_idx = [feature_cols.index(c) for c in reliable_cols]
    reliable_mat = deam_scaled_mat[:, reliable_idx]

    return {
        "full_212_mixed": {
            "matrix": mixed_mat,
            "columns": list(feature_cols),
            "scaler_type": "mixed_corpus_phase5",
            "deam_scaler": None,
        },
        "full_212_deam_scaled": {
            "matrix": deam_scaled_mat,
            "columns": list(feature_cols),
            "scaler_type": "deam_train_only",
            "deam_scaler": deam_scaler,
        },
        "pca_32": {
            "matrix": pca_mat,
            "columns": pca_cols,
            "scaler_type": "phase5_engineered_pca_v1",
            "deam_scaler": None,
        },
        "reliable_subset": {
            "matrix": reliable_mat,
            "columns": reliable_cols,
            "scaler_type": "deam_train_only_reliable_subset",
            "deam_scaler": deam_scaler,
        },
    }


def _candidate_specs(cfg: dict[str, Any], seed: int) -> list[tuple[str, str, dict[str, Any], Any]]:
    sb = cfg.get("static_baselines") or {}
    specs: list[tuple[str, str, dict[str, Any], Any]] = []
    specs.append(("mean_baseline", "MeanEmotionBaseline", {}, lambda: MeanEmotionBaseline()))

    for alpha in (sb.get("ridge") or {}).get("alphas", [1.0, 10.0, 100.0]):
        specs.append(
            (
                f"ridge_alpha_{alpha}",
                "Ridge",
                {"alpha": float(alpha)},
                lambda a=float(alpha): Ridge(alpha=a, random_state=seed),
            )
        )

    en_cfg = sb.get("elastic_net") or {}
    for alpha in en_cfg.get("alphas", [0.01, 0.05]):
        for l1 in en_cfg.get("l1_ratios", [0.5]):
            specs.append(
                (
                    f"elasticnet_a{alpha}_l1_{l1}",
                    "ElasticNet",
                    {"alpha": float(alpha), "l1_ratio": float(l1), "max_iter": int(en_cfg.get("max_iter", 3000))},
                    lambda a=float(alpha), r=float(l1), mi=int(en_cfg.get("max_iter", 3000)): ElasticNet(
                        alpha=a, l1_ratio=r, max_iter=mi, random_state=seed
                    ),
                )
            )

    rf_cfg = sb.get("random_forest") or {}
    for depth in rf_cfg.get("max_depths", [8, 14]):
        n_est = int(rf_cfg.get("n_estimators", 120))
        msl = int(rf_cfg.get("min_samples_leaf", 5))
        specs.append(
            (
                f"rf_d{depth}_n{n_est}",
                "RandomForestRegressor",
                {"n_estimators": n_est, "max_depth": int(depth), "min_samples_leaf": msl, "n_jobs": 1},
                lambda d=int(depth), ne=n_est, ml=msl: RandomForestRegressor(
                    n_estimators=ne, max_depth=d, min_samples_leaf=ml, n_jobs=1, random_state=seed
                ),
            )
        )

    hgb_cfg = sb.get("hist_gradient_boosting") or {}
    for depth in hgb_cfg.get("max_depths", [4, 6]):
        mi = int(hgb_cfg.get("max_iter", 120))
        lr = float(hgb_cfg.get("learning_rate", 0.05))
        l2 = float(hgb_cfg.get("l2_regularization", 1.0))
        specs.append(
            (
                f"hgb_d{depth}_iter{mi}",
                "HistGradientBoostingRegressor",
                {"max_iter": mi, "max_depth": int(depth), "learning_rate": lr, "l2_regularization": l2},
                lambda d=int(depth), m=mi, l=lr, reg=l2: HistGradientBoostingRegressor(
                    max_iter=m, max_depth=d, learning_rate=l, l2_regularization=reg, random_state=seed
                ),
            )
        )
    return specs


def train_and_select_static_emotion_models(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    """
    Train, compare, select (validation-only), evaluate once (held-out DEAM test), and persist
    static valence & arousal models with bootstrap uncertainty and OOD monitor.
    """
    t_start = time.perf_counter()
    em_cfg = configs.get("emotion_models") or {}
    feat_cfg = configs.get("features") or {}
    norm_cfg = feat_cfg.get("normalization") or {}
    seed = int(em_cfg.get("random_seed", 42))
    model_ver = str(em_cfg.get("model_suite_version", "0.6.0"))
    unc_cfg = em_cfg.get("uncertainty") or {}

    froot = Path(base_dir) / "data" / "features"
    ac_df = pd.read_parquet(froot / "acoustic" / "acoustic_features.parquet")
    nm_df = pd.read_parquet(froot / "acoustic" / "normalized_features.parquet")
    em_df = pd.read_parquet(froot / "emotional" / "emotional_trajectories.parquet")
    emb_df = pd.read_parquet(froot / "embeddings" / "baseline_pca_v1.parquet")

    # Join strictly DEAM tracks aligned by research_track_id
    deam_em = em_df[
        (em_df["dataset_id"] == "deam")
        & em_df["static_valence"].notna()
        & em_df["static_arousal"].notna()
    ].sort_values("research_track_id")
    deam_ids = deam_em["research_track_id"].tolist()

    deam_ac = ac_df.set_index("research_track_id").loc[deam_ids].reset_index()
    deam_nm = nm_df.set_index("research_track_id").loc[deam_ids].reset_index()
    deam_emb = emb_df.set_index("research_track_id").loc[deam_ids].reset_index()

    feature_cols = get_ordered_feature_columns(ac_df)
    reps = _prepare_representation_matrices(
        deam_ac=deam_ac,
        deam_nm=deam_nm,
        deam_emb=deam_emb,
        feature_cols=feature_cols,
        norm_cfg=norm_cfg,
    )

    splits = deam_em["dataset_split"].to_numpy()
    idx_train = splits == "train"
    idx_val = splits == "validation"
    idx_test = splits == "test"

    y_targets = {
        "valence": deam_em["static_valence"].to_numpy(dtype=np.float64),
        "arousal": deam_em["static_arousal"].to_numpy(dtype=np.float64),
    }

    specs = _candidate_specs(em_cfg, seed)
    allowed_reps = list(em_cfg.get("representations") or reps.keys())

    experiments: list[dict[str, Any]] = []
    best_by_target: dict[str, dict[str, Any]] = {}

    for target_name, y_all in y_targets.items():
        y_tr, y_va = y_all[idx_train], y_all[idx_val]
        best_choice: dict[str, Any] | None = None

        for rep_name in allowed_reps:
            rep = reps[rep_name]
            X_all = rep["matrix"]
            X_tr, X_va = X_all[idx_train], X_all[idx_val]

            for model_id, model_type, hyperparams, builder in specs:
                guard.check_memory()
                t0 = time.perf_counter()
                est = builder()
                est.fit(X_tr, y_tr)
                fit_sec = time.perf_counter() - t0

                pred_tr = np.clip(est.predict(X_tr), -1.0, 1.0)
                pred_va = np.clip(est.predict(X_va), -1.0, 1.0)

                m_tr = compute_regression_metrics(y_tr, pred_tr)
                m_va = compute_regression_metrics(y_va, pred_va)

                record = {
                    "target": target_name,
                    "representation": rep_name,
                    "feature_dim": X_all.shape[1],
                    "model_id": model_id,
                    "model_type": model_type,
                    "hyperparams": hyperparams,
                    "fit_seconds": round(fit_sec, 4),
                    "train_metrics": m_tr,
                    "validation_metrics": m_va,
                }
                experiments.append(record)

                # Validation-only model selection by CCC (tie-break by lower RMSE)
                key_score = (float(m_va["ccc"] or -1.0), -float(m_va["rmse"] or 999.0))
                if best_choice is None or key_score > best_choice["score"]:
                    best_choice = {
                        "score": key_score,
                        "record": record,
                        "estimator": est,
                        "representation": rep_name,
                    }

        assert best_choice is not None
        best_by_target[target_name] = best_choice

    # Multi-output Ridge diagnostic on full_212_deam_scaled for completeness
    X_deam_scaled = reps["full_212_deam_scaled"]["matrix"]
    Y_multi = np.column_stack([y_targets["valence"], y_targets["arousal"]])
    multi_ridge = MultiOutputRegressor(Ridge(alpha=50.0, random_state=seed))
    multi_ridge.fit(X_deam_scaled[idx_train], Y_multi[idx_train])
    multi_val = np.clip(multi_ridge.predict(X_deam_scaled[idx_val]), -1.0, 1.0)
    multi_val_metrics = {
        "valence": compute_regression_metrics(Y_multi[idx_val, 0], multi_val[:, 0]),
        "arousal": compute_regression_metrics(Y_multi[idx_val, 1], multi_val[:, 1]),
    }

    # Final ONE-TIME held-out test evaluation + artifact persistence for winning models
    final_results: dict[str, Any] = {}
    mean_baselines_test: dict[str, Any] = {}

    for target_name, y_all in y_targets.items():
        y_tr, y_va, y_te = y_all[idx_train], y_all[idx_val], y_all[idx_test]
        chosen = best_by_target[target_name]
        rep_name = chosen["representation"]
        rep = reps[rep_name]
        X_all = rep["matrix"]
        est = chosen["estimator"]

        # Fit mean baseline test reference on the exact same held-out test set
        mean_est = MeanEmotionBaseline().fit(X_all[idx_train], y_tr)
        mean_test_pred = mean_est.predict(X_all[idx_test])
        mean_baselines_test[target_name] = compute_regression_metrics(y_te, mean_test_pred)

        # Raw & clipped predictions on validation & held-out test
        raw_test_pred = est.predict(X_all[idx_test])
        out_of_range_raw = int(np.sum((raw_test_pred < -1.0) | (raw_test_pred > 1.0)))
        pred_te = np.clip(raw_test_pred, -1.0, 1.0)
        m_te = compute_regression_metrics(y_te, pred_te)
        m_te["raw_out_of_range_before_clip"] = out_of_range_raw
        bs_ci = recording_bootstrap_confidence_intervals(
            y_te,
            pred_te,
            n_resamples=int(unc_cfg.get("bootstrap_resamples", 500)),
            seed=seed,
        )

        # Fit OOD monitor exclusively on training rows of the winning representation
        monitor = FeatureDistributionMonitor.fit(
            X_all[idx_train],
            rep["columns"],
            ood_percentile=float(unc_cfg.get("ood_distance_percentile", 95.0)),
        )

        art_path, man_path = save_model_artifact(
            base_dir=Path(base_dir),
            model_id="static_emotion_best",
            model_version=model_ver,
            target_name=target_name,
            model_type=chosen["record"]["model_type"],
            bundle={
                "estimator": est,
                "ood_monitor": monitor,
                "deam_scaler": rep["deam_scaler"],
                "representation": rep_name,
                "feature_columns": rep["columns"],
            },
            manifest_fields={
                "feature_schema_version": str(feat_cfg.get("feature_schema_version", "1.0.0")),
                "transformation_version": rep["scaler_type"],
                "representation": rep_name,
                "feature_column_order": rep["columns"],
                "training_dataset": "deam",
                "training_split_counts": {
                    "train": int(idx_train.sum()),
                    "validation": int(idx_val.sum()),
                    "test": int(idx_test.sum()),
                },
                "hyperparameters": chosen["record"]["hyperparams"],
                "random_seed": seed,
                "training_metrics": chosen["record"]["train_metrics"],
                "validation_metrics": chosen["record"]["validation_metrics"],
                "test_metrics": m_te,
                "test_bootstrap_95ci": bs_ci,
                "mean_baseline_test": mean_baselines_test[target_name],
                "ood_threshold": monitor.ood_threshold,
                "known_limitations": [
                    "Trained solely on 1,261 DEAM predominantly Western recordings; cross-cultural/Bollywood transfer unvalidated.",
                    "Static clip predictions average across musical sections rather than modeling phrase-level dynamics.",
                ],
            },
        )

        final_results[target_name] = {
            "selected_model_id": chosen["record"]["model_id"],
            "selected_model_type": chosen["record"]["model_type"],
            "selected_representation": rep_name,
            "hyperparams": chosen["record"]["hyperparams"],
            "train_metrics": chosen["record"]["train_metrics"],
            "validation_metrics": chosen["record"]["validation_metrics"],
            "test_metrics": m_te,
            "test_bootstrap_95ci": bs_ci,
            "mean_baseline_test": mean_baselines_test[target_name],
            "ood_threshold": monitor.ood_threshold,
            "artifact_path": str(art_path),
            "manifest_path": str(man_path),
        }

    eval_dir = Path(base_dir) / "data" / "evaluation"
    eval_dir.mkdir(parents=True, exist_ok=True)
    summary = {
        "model_suite_version": model_ver,
        "random_seed": seed,
        "dataset_id": "deam",
        "split_counts": {
            "train": int(idx_train.sum()),
            "validation": int(idx_val.sum()),
            "test": int(idx_test.sum()),
        },
        "total_experiments": len(experiments),
        "experiments": experiments,
        "multioutput_ridge_validation": multi_val_metrics,
        "selected_models": final_results,
        "elapsed_seconds": round(time.perf_counter() - t_start, 3),
        "resource_summary": guard.summary(),
    }
    summary_path = eval_dir / "static_emotion_evaluation.json"
    tmp_s = summary_path.with_suffix(".json.tmp")
    tmp_s.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    os.replace(tmp_s, summary_path)
    summary["summary_path"] = str(summary_path)
    return summary
