from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

from src.evaluation.emotion_metrics import (
    compute_regression_metrics,
    concordance_correlation_coefficient,
    safe_pearsonr,
)
from src.models.baselines import MeanEmotionBaseline
from src.models.model_registry import save_model_artifact
from src.utils.resources import ResourceGuard

RAW_CAUSAL_COLS = [
    "window_rms_db_mean",
    "window_centroid_mean",
    "window_flatness_mean",
    "window_rolloff_mean",
    "window_mfcc_mean_1",
    "window_mfcc_mean_2",
    "window_mfcc_mean_3",
    "window_mfcc_mean_4",
    "window_mfcc_mean_5",
]


def build_causal_window_features(al_df: pd.DataFrame) -> tuple[pd.DataFrame, list[str], list[str]]:
    """
    Sort strictly by (research_track_id, time_offset_seconds) and compute causal within-track
    t-1 lag and delta features using ONLY past-or-current frames (zero future leakage).
    """
    ordered = al_df.sort_values(["research_track_id", "time_offset_seconds"]).reset_index(drop=True)
    lag_df = ordered.groupby("research_track_id", sort=False)[RAW_CAUSAL_COLS].shift(1)
    # First timestamp of each recording safely initializes lag to current causal frame -> delta = 0.
    lag_filled = lag_df.fillna(ordered[RAW_CAUSAL_COLS])
    diff_df = ordered[RAW_CAUSAL_COLS] - lag_filled

    lag_cols = [f"lag1_{c}" for c in RAW_CAUSAL_COLS]
    diff_cols = [f"diff1_{c}" for c in RAW_CAUSAL_COLS]
    lag_filled.columns = lag_cols
    diff_df.columns = diff_cols

    causal_df = pd.concat([ordered, lag_filled, diff_df], axis=1)
    all_causal_cols = RAW_CAUSAL_COLS + lag_cols + diff_cols
    return causal_df, list(RAW_CAUSAL_COLS), all_causal_cols


def _evaluate_dynamic_split(
    split_df: pd.DataFrame,
    y_true: np.ndarray,
    y_pred: np.ndarray,
    full_song_ids: set[str],
) -> dict[str, Any]:
    pooled = compute_regression_metrics(y_true, y_pred)

    tmp = pd.DataFrame(
        {
            "research_track_id": split_df["research_track_id"].to_numpy(),
            "time_offset_seconds": split_df["time_offset_seconds"].to_numpy(),
            "y_true": y_true,
            "y_pred": y_pred,
        }
    )

    rec_maes, rec_rmses, rec_pearsons, smoothness_vals = [], [], [], []
    excerpt_true, excerpt_pred, full_true, full_pred = [], [], [], []

    for tid, grp in tmp.groupby("research_track_id", sort=False):
        yt = grp["y_true"].to_numpy(dtype=np.float64)
        yp = grp["y_pred"].to_numpy(dtype=np.float64)
        rec_maes.append(float(np.mean(np.abs(yp - yt))))
        rec_rmses.append(float(np.sqrt(np.mean((yp - yt) ** 2))))
        rec_pearsons.append(safe_pearsonr(yt, yp))
        if yp.size >= 2:
            smoothness_vals.append(float(np.mean(np.abs(np.diff(yp)))))
        if str(tid) in full_song_ids:
            full_true.append(yt)
            full_pred.append(yp)
        else:
            excerpt_true.append(yt)
            excerpt_pred.append(yp)

    ex_metrics = (
        compute_regression_metrics(np.concatenate(excerpt_true), np.concatenate(excerpt_pred))
        if excerpt_true
        else None
    )
    fl_metrics = (
        compute_regression_metrics(np.concatenate(full_true), np.concatenate(full_pred))
        if full_true
        else None
    )

    return {
        "pooled_window_metrics": pooled,
        "recording_balanced": {
            "recording_count": len(rec_maes),
            "mean_recording_mae": round(float(np.mean(rec_maes)), 5) if rec_maes else None,
            "mean_recording_rmse": round(float(np.mean(rec_rmses)), 5) if rec_rmses else None,
            "mean_trajectory_pearson": round(float(np.mean(rec_pearsons)), 5) if rec_pearsons else None,
            "mean_prediction_step_delta": round(float(np.mean(smoothness_vals)), 5) if smoothness_vals else 0.0,
        },
        "excerpt_vs_full_song": {
            "excerpts_ccc": ex_metrics["ccc"] if ex_metrics else None,
            "excerpts_rmse": ex_metrics["rmse"] if ex_metrics else None,
            "full_songs_ccc": fl_metrics["ccc"] if fl_metrics else None,
            "full_songs_rmse": fl_metrics["rmse"] if fl_metrics else None,
        },
    }


def train_and_evaluate_dynamic_emotion_models(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    """
    Train causal frame-aligned DEAM 2 Hz valence/arousal baselines preserving recording-group
    splits strictly, reporting both pooled and recording-balanced metrics without future leakage.
    """
    t_start = time.perf_counter()
    em_cfg = configs.get("emotion_models") or {}
    dyn_cfg = em_cfg.get("dynamic_baselines") or {}
    seed = int(em_cfg.get("random_seed", 42))
    model_ver = str(em_cfg.get("model_suite_version", "0.6.0"))
    min_ccc_active = float(dyn_cfg.get("min_validation_ccc_for_active", 0.25))

    froot = Path(base_dir) / "data" / "features"
    al_df = pd.read_parquet(froot / "emotional" / "aligned_emotion_windows.parquet")
    tr_df = pd.read_parquet(froot / "transitions" / "transition_features.parquet")
    full_song_ids = set(tr_df[tr_df["boundary_status"] == "true_boundary"]["research_track_id"].astype(str))

    causal_df, raw_cols, lag_cols = build_causal_window_features(al_df)
    idx_train = (causal_df["dataset_split"] == "train").to_numpy()
    idx_val = (causal_df["dataset_split"] == "validation").to_numpy()
    idx_test = (causal_df["dataset_split"] == "test").to_numpy()

    scaler_raw = StandardScaler().fit(causal_df.loc[idx_train, raw_cols].to_numpy(dtype=np.float64))
    scaler_lag = StandardScaler().fit(causal_df.loc[idx_train, lag_cols].to_numpy(dtype=np.float64))

    X_raw_tr = scaler_raw.transform(causal_df.loc[idx_train, raw_cols].to_numpy(dtype=np.float64))
    X_raw_va = scaler_raw.transform(causal_df.loc[idx_val, raw_cols].to_numpy(dtype=np.float64))
    X_raw_te = scaler_raw.transform(causal_df.loc[idx_test, raw_cols].to_numpy(dtype=np.float64))

    X_lag_tr = scaler_lag.transform(causal_df.loc[idx_train, lag_cols].to_numpy(dtype=np.float64))
    X_lag_va = scaler_lag.transform(causal_df.loc[idx_val, lag_cols].to_numpy(dtype=np.float64))
    X_lag_te = scaler_lag.transform(causal_df.loc[idx_test, lag_cols].to_numpy(dtype=np.float64))

    hgb_cfg = dyn_cfg.get("causal_hgb") or {}
    experiments: list[dict[str, Any]] = []
    selected: dict[str, Any] = {}

    for target_name, col in (("valence", "target_valence"), ("arousal", "target_arousal")):
        y_all = causal_df[col].to_numpy(dtype=np.float64)
        y_tr, y_va, y_te = y_all[idx_train], y_all[idx_val], y_all[idx_test]

        candidates = [
            ("mean_baseline", "MeanEmotionBaseline", "raw_9", X_raw_tr, X_raw_va, X_raw_te, scaler_raw, raw_cols, MeanEmotionBaseline()),
        ]
        for alpha in dyn_cfg.get("causal_ridge_alphas", [1.0, 10.0, 100.0]):
            candidates.append(
                (
                    f"causal_ridge_raw9_a{alpha}",
                    "Ridge",
                    "raw_9",
                    X_raw_tr,
                    X_raw_va,
                    X_raw_te,
                    scaler_raw,
                    raw_cols,
                    Ridge(alpha=float(alpha), random_state=seed),
                )
            )
            candidates.append(
                (
                    f"causal_ridge_lag27_a{alpha}",
                    "Ridge",
                    "causal_lag_27",
                    X_lag_tr,
                    X_lag_va,
                    X_lag_te,
                    scaler_lag,
                    lag_cols,
                    Ridge(alpha=float(alpha), random_state=seed),
                )
            )
        candidates.append(
            (
                "causal_hgb_lag27",
                "HistGradientBoostingRegressor",
                "causal_lag_27",
                X_lag_tr,
                X_lag_va,
                X_lag_te,
                scaler_lag,
                lag_cols,
                HistGradientBoostingRegressor(
                    max_iter=int(hgb_cfg.get("max_iter", 80)),
                    max_depth=int(hgb_cfg.get("max_depth", 4)),
                    learning_rate=float(hgb_cfg.get("learning_rate", 0.05)),
                    l2_regularization=float(hgb_cfg.get("l2_regularization", 1.0)),
                    random_state=seed,
                ),
            )
        )

        best_choice: dict[str, Any] | None = None
        for mid, mtype, rep_name, Xtr, Xva, Xte, scaler_obj, cols_used, est in candidates:
            guard.check_memory()
            t0 = time.perf_counter()
            est.fit(Xtr, y_tr)
            fit_sec = time.perf_counter() - t0
            pred_va = np.clip(est.predict(Xva), -1.0, 1.0)
            va_eval = _evaluate_dynamic_split(causal_df.loc[idx_val], y_va, pred_va, full_song_ids)

            rec = {
                "target": target_name,
                "model_id": mid,
                "model_type": mtype,
                "representation": rep_name,
                "feature_dim": len(cols_used),
                "fit_seconds": round(fit_sec, 4),
                "validation": va_eval,
            }
            experiments.append(rec)
            ccc_val = float(va_eval["pooled_window_metrics"]["ccc"] or -1.0)
            rmse_val = float(va_eval["pooled_window_metrics"]["rmse"] or 999.0)
            if best_choice is None or (ccc_val, -rmse_val) > best_choice["score"]:
                best_choice = {
                    "score": (ccc_val, -rmse_val),
                    "record": rec,
                    "estimator": est,
                    "scaler": scaler_obj,
                    "columns": cols_used,
                    "X_te": Xte,
                }

        assert best_choice is not None
        pred_te = np.clip(best_choice["estimator"].predict(best_choice["X_te"]), -1.0, 1.0)
        te_eval = _evaluate_dynamic_split(causal_df.loc[idx_test], y_te, pred_te, full_song_ids)
        val_ccc = float(best_choice["record"]["validation"]["pooled_window_metrics"]["ccc"] or 0.0)
        activation_status = (
            "active_experimental" if val_ccc >= min_ccc_active else "experimental_not_active_in_hybrid"
        )

        art_path, man_path = save_model_artifact(
            base_dir=Path(base_dir),
            model_id="dynamic_emotion_causal",
            model_version=model_ver,
            target_name=target_name,
            model_type=best_choice["record"]["model_type"],
            bundle={
                "estimator": best_choice["estimator"],
                "scaler": best_choice["scaler"],
                "feature_columns": best_choice["columns"],
                "representation": best_choice["record"]["representation"],
            },
            manifest_fields={
                "feature_schema_version": "1.0.0",
                "transformation_version": f"deam_causal_window_{best_choice['record']['representation']}",
                "feature_column_order": best_choice["columns"],
                "training_dataset": "deam_aligned_2hz",
                "split_window_counts": {
                    "train": int(idx_train.sum()),
                    "validation": int(idx_val.sum()),
                    "test": int(idx_test.sum()),
                },
                "random_seed": seed,
                "validation_metrics": best_choice["record"]["validation"],
                "test_metrics": te_eval,
                "activation_status": activation_status,
                "known_limitations": [
                    "Uses strictly causal 2s acoustic summaries (9 base features + lag1 + diff1); no future lookahead.",
                    "Musical emotion depends on long-range phrasing, harmony, and lyrics absent from 2s short slices.",
                ],
            },
        )

        selected[target_name] = {
            "selected_model_id": best_choice["record"]["model_id"],
            "selected_model_type": best_choice["record"]["model_type"],
            "representation": best_choice["record"]["representation"],
            "activation_status": activation_status,
            "validation": best_choice["record"]["validation"],
            "test": te_eval,
            "artifact_path": str(art_path),
            "manifest_path": str(man_path),
        }

    eval_dir = Path(base_dir) / "data" / "evaluation"
    eval_dir.mkdir(parents=True, exist_ok=True)
    summary = {
        "model_suite_version": model_ver,
        "random_seed": seed,
        "window_counts": {
            "train": int(idx_train.sum()),
            "validation": int(idx_val.sum()),
            "test": int(idx_test.sum()),
        },
        "experiments": experiments,
        "selected_models": selected,
        "elapsed_seconds": round(time.perf_counter() - t_start, 3),
        "resource_summary": guard.summary(),
    }
    out_path = eval_dir / "dynamic_emotion_evaluation.json"
    tmp = out_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)
    summary["summary_path"] = str(out_path)
    return summary
