from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.models.model_registry import load_trusted_model_artifact
from src.models.uncertainty import estimate_prediction_uncertainty
from src.utils.resources import ResourceGuard


def _build_input_matrix(
    ac_df: pd.DataFrame,
    nm_df: pd.DataFrame,
    emb_df: pd.DataFrame,
    *,
    representation: str,
    deam_scaler: dict[str, Any] | None,
    feature_columns: list[str],
) -> np.ndarray:
    if representation == "full_212_mixed":
        return nm_df[feature_columns].to_numpy(dtype=np.float64)
    if representation == "pca_32":
        return emb_df[feature_columns].to_numpy(dtype=np.float64)
    assert deam_scaler is not None, f"Representation {representation} requires deam_scaler"
    log_cols = set(deam_scaler.get("log1p_columns") or [])
    means = deam_scaler["means"]
    stds = deam_scaler["stds"]
    cols_data = []
    for col in feature_columns:
        arr = ac_df[col].to_numpy(dtype=np.float64)
        if col in log_cols:
            arr = np.log1p(np.maximum(0.0, arr))
        arr = (arr - float(means[col])) / float(stds[col])
        cols_data.append(arr)
    return np.column_stack(cols_data)


def predict_corpus_static_emotions(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    """
    Generate predicted static valence & arousal + OOD/uncertainty provenance for ALL 2,802 tracks
    while strictly preserving original human annotations (`null` for FMA Small, verified separate columns for DEAM).
    """
    t0 = time.perf_counter()
    em_cfg = configs.get("emotion_models") or {}
    model_ver = str(em_cfg.get("model_suite_version", "0.6.0"))

    root = Path(base_dir)
    froot = root / "data" / "features"
    manifests_dir = root / "models" / "manifests"

    ac_df = pd.read_parquet(froot / "acoustic" / "acoustic_features.parquet").sort_values("research_track_id").reset_index(drop=True)
    nm_df = pd.read_parquet(froot / "acoustic" / "normalized_features.parquet").set_index("research_track_id").loc[ac_df["research_track_id"]].reset_index()
    em_df = pd.read_parquet(froot / "emotional" / "emotional_trajectories.parquet").set_index("research_track_id").loc[ac_df["research_track_id"]].reset_index()
    emb_df = pd.read_parquet(froot / "embeddings" / "baseline_pca_v1.parquet").set_index("research_track_id").loc[ac_df["research_track_id"]].reset_index()

    val_man_path = manifests_dir / f"static_emotion_best_valence_{model_ver}_manifest.json"
    aro_man_path = manifests_dir / f"static_emotion_best_arousal_{model_ver}_manifest.json"

    val_bundle, val_man = load_trusted_model_artifact(base_dir=root, manifest_path=val_man_path)
    aro_bundle, aro_man = load_trusted_model_artifact(base_dir=root, manifest_path=aro_man_path)

    X_val = _build_input_matrix(
        ac_df,
        nm_df,
        emb_df,
        representation=val_bundle["representation"],
        deam_scaler=val_bundle.get("deam_scaler"),
        feature_columns=val_bundle["feature_columns"],
    )
    X_aro = _build_input_matrix(
        ac_df,
        nm_df,
        emb_df,
        representation=aro_bundle["representation"],
        deam_scaler=aro_bundle.get("deam_scaler"),
        feature_columns=aro_bundle["feature_columns"],
    )

    pred_v_raw = val_bundle["estimator"].predict(X_val)
    pred_a_raw = aro_bundle["estimator"].predict(X_aro)
    pred_v = np.clip(pred_v_raw, -1.0, 1.0)
    pred_a = np.clip(pred_a_raw, -1.0, 1.0)

    ood_v = val_bundle["ood_monitor"].distance(X_val)
    ood_a = aro_bundle["ood_monitor"].distance(X_aro)
    ood_thresh_v = float(val_bundle["ood_monitor"].ood_threshold)
    ood_thresh_a = float(aro_bundle["ood_monitor"].ood_threshold)

    val_p90 = float((val_man.get("validation_metrics") or {}).get("residual_abs_p90") or 0.35)
    val_rmse = float((val_man.get("validation_metrics") or {}).get("rmse") or 0.25)
    aro_p90 = float((aro_man.get("validation_metrics") or {}).get("residual_abs_p90") or 0.35)
    aro_rmse = float((aro_man.get("validation_metrics") or {}).get("rmse") or 0.25)

    now_utc = datetime.now(timezone.utc).isoformat()
    out_rows: list[dict[str, Any]] = []

    for i in range(len(ac_df)):
        flags = str(ac_df.at[i, "feature_quality_flags"] or "clean")
        key_conf = float(ac_df.at[i, "estimated_key_confidence"]) if pd.notna(ac_df.at[i, "estimated_key_confidence"]) else None
        uv = estimate_prediction_uncertainty(
            validation_abs_p90=val_p90,
            validation_rmse=val_rmse,
            ood_distance=float(ood_v[i]),
            ood_threshold=ood_thresh_v,
            quality_flags=flags,
            estimated_key_confidence=key_conf,
        )
        ua = estimate_prediction_uncertainty(
            validation_abs_p90=aro_p90,
            validation_rmse=aro_rmse,
            ood_distance=float(ood_a[i]),
            ood_threshold=ood_thresh_a,
            quality_flags=flags,
            estimated_key_confidence=key_conf,
        )
        tier_rank = {"high": 0, "moderate": 1, "low": 2}
        worst_tier = uv["reliability_tier"] if tier_rank[uv["reliability_tier"]] >= tier_rank[ua["reliability_tier"]] else ua["reliability_tier"]
        reasons = sorted(set(uv["uncertainty_reasons"] + ua["uncertainty_reasons"]))

        h_val = float(em_df.at[i, "static_valence"]) if pd.notna(em_df.at[i, "static_valence"]) else None
        h_aro = float(em_df.at[i, "static_arousal"]) if pd.notna(em_df.at[i, "static_arousal"]) else None

        out_rows.append(
            {
                "research_track_id": str(ac_df.at[i, "research_track_id"]),
                "recording_group_id": str(ac_df.at[i, "recording_group_id"]),
                "dataset_id": str(ac_df.at[i, "dataset_id"]),
                "dataset_split": str(ac_df.at[i, "dataset_split"]),
                "prediction_namespace": "model_predictions",
                "predicted_valence": round(float(pred_v[i]), 6),
                "predicted_arousal": round(float(pred_a[i]), 6),
                "valence_raw_unclipped": round(float(pred_v_raw[i]), 6),
                "arousal_raw_unclipped": round(float(pred_a_raw[i]), 6),
                "human_valence": h_val,
                "human_arousal": h_aro,
                "has_human_emotion": bool(h_val is not None and h_aro is not None),
                "uncertainty_valence_margin": uv["estimated_abs_error_margin"],
                "uncertainty_arousal_margin": ua["estimated_abs_error_margin"],
                "ood_distance": round(float(max(ood_v[i], ood_a[i])), 5),
                "ood_threshold": round(float(max(ood_thresh_v, ood_thresh_a)), 5),
                "ood_warning": bool(uv["ood_warning"] or ua["ood_warning"]),
                "reliability_tier": worst_tier,
                "uncertainty_reasons": "|".join(reasons) if reasons else "clean",
                "valence_model_version": f"{val_man['model_id']}:{val_man['model_version']}:{val_man['representation']}",
                "arousal_model_version": f"{aro_man['model_id']}:{aro_man['model_version']}:{aro_man['representation']}",
                "feature_schema_version": str(ac_df.at[i, "feature_schema_version"]),
                "predicted_at_utc": now_utc,
            }
        )

    pred_df = pd.DataFrame(out_rows)
    pred_dir = root / "data" / "predictions"
    pred_dir.mkdir(parents=True, exist_ok=True)
    out_parquet = pred_dir / "static_emotion_predictions.parquet"
    tmp_p = out_parquet.with_suffix(".parquet.tmp")
    pred_df.to_parquet(tmp_p, index=False)
    os.replace(tmp_p, out_parquet)

    summary = {
        "predictions_path": str(out_parquet),
        "total_predictions": int(pred_df.shape[0]),
        "by_dataset": {str(k): int(v) for k, v in pred_df["dataset_id"].value_counts().items()},
        "human_labeled_count": int(pred_df["has_human_emotion"].sum()),
        "fma_unlabeled_human_null_verified": int(((pred_df["dataset_id"] == "fma_small") & pred_df["human_valence"].isna()).sum()),
        "ood_warnings_by_dataset": {
            str(k): int(v) for k, v in pred_df.groupby("dataset_id")["ood_warning"].sum().items()
        },
        "reliability_tier_breakdown": {
            str(k): int(v) for k, v in pred_df["reliability_tier"].value_counts().items()
        },
        "elapsed_seconds": round(time.perf_counter() - t0, 3),
        "resource_summary": guard.summary(),
    }
    meta_out = pred_dir / "static_emotion_predictions_manifest.json"
    meta_out.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary
