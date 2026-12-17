from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.models.prediction import _build_input_matrix
from src.models.model_registry import load_trusted_model_artifact
from src.reporting.eda import VYBE_ACCENT, VYBE_ACCENT_2, VYBE_BG, VYBE_TEXT, _apply_vybe_style


def generate_model_evaluation_report(*, base_dir: Path, model_version: str = "0.6.0") -> dict[str, Any]:
    root = Path(base_dir)
    eval_path = root / "data" / "evaluation" / "static_emotion_evaluation.json"
    if not eval_path.exists():
        raise FileNotFoundError("Missing static_emotion_evaluation.json")

    static_eval = json.loads(eval_path.read_text(encoding="utf-8"))
    dyn_path = root / "data" / "evaluation" / "dynamic_emotion_evaluation.json"
    dyn_eval = json.loads(dyn_path.read_text(encoding="utf-8")) if dyn_path.exists() else None

    froot = root / "data" / "features"
    ac_df = pd.read_parquet(froot / "acoustic" / "acoustic_features.parquet")
    nm_df = pd.read_parquet(froot / "acoustic" / "normalized_features.parquet")
    em_df = pd.read_parquet(froot / "emotional" / "emotional_trajectories.parquet")
    emb_df = pd.read_parquet(froot / "embeddings" / "baseline_pca_v1.parquet")

    deam_em = em_df[(em_df["dataset_id"] == "deam") & (em_df["dataset_split"] == "test") & em_df["static_valence"].notna()].sort_values("research_track_id")
    tids = deam_em["research_track_id"].tolist()
    deam_ac = ac_df.set_index("research_track_id").loc[tids].reset_index()
    deam_nm = nm_df.set_index("research_track_id").loc[tids].reset_index()
    deam_emb = emb_df.set_index("research_track_id").loc[tids].reset_index()

    manifests_dir = root / "models" / "manifests"
    val_bundle, _ = load_trusted_model_artifact(
        base_dir=root, manifest_path=manifests_dir / f"static_emotion_best_valence_{model_version}_manifest.json"
    )
    aro_bundle, _ = load_trusted_model_artifact(
        base_dir=root, manifest_path=manifests_dir / f"static_emotion_best_arousal_{model_version}_manifest.json"
    )

    Xv = _build_input_matrix(
        deam_ac,
        deam_nm,
        deam_emb,
        representation=val_bundle["representation"],
        deam_scaler=val_bundle.get("deam_scaler"),
        feature_columns=val_bundle["feature_columns"],
    )
    Xa = _build_input_matrix(
        deam_ac,
        deam_nm,
        deam_emb,
        representation=aro_bundle["representation"],
        deam_scaler=aro_bundle.get("deam_scaler"),
        feature_columns=aro_bundle["feature_columns"],
    )

    yv_true = deam_em["static_valence"].to_numpy(dtype=np.float64)
    ya_true = deam_em["static_arousal"].to_numpy(dtype=np.float64)
    yv_pred = np.clip(val_bundle["estimator"].predict(Xv), -1.0, 1.0)
    ya_pred = np.clip(aro_bundle["estimator"].predict(Xa), -1.0, 1.0)

    charts_dir = root / "reports" / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    charts: list[str] = []

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.5))
    axes[0].scatter(yv_true, yv_pred, s=14, alpha=0.55, color=VYBE_ACCENT)
    axes[0].plot([-1, 1], [-1, 1], "--", color="#60A5FA", linewidth=1)
    _apply_vybe_style(axes[0], "Held-out DEAM Test: Valence Actual vs Pred", "Actual Valence", "Predicted Valence")
    axes[1].scatter(ya_true, ya_pred, s=14, alpha=0.55, color=VYBE_ACCENT_2)
    axes[1].plot([-1, 1], [-1, 1], "--", color="#60A5FA", linewidth=1)
    _apply_vybe_style(axes[1], "Held-out DEAM Test: Arousal Actual vs Pred", "Actual Arousal", "Predicted Arousal")
    p1 = charts_dir / "static_actual_vs_predicted.png"
    fig.savefig(p1, dpi=150, bbox_inches="tight")
    plt.close(fig)
    charts.append(str(p1))

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
    axes[0].hist(yv_pred - yv_true, bins=24, color=VYBE_ACCENT, edgecolor=VYBE_BG)
    _apply_vybe_style(axes[0], "Valence Residuals (Pred - Actual)", "Residual", "Count")
    axes[1].hist(ya_pred - ya_true, bins=24, color=VYBE_ACCENT_2, edgecolor=VYBE_BG)
    _apply_vybe_style(axes[1], "Arousal Residuals (Pred - Actual)", "Residual", "Count")
    p2 = charts_dir / "static_residuals.png"
    fig.savefig(p2, dpi=150, bbox_inches="tight")
    plt.close(fig)
    charts.append(str(p2))

    # Write concise markdown report
    sel = static_eval["selected_models"]
    lines = [
        "# VYBE Phase 6 Emotion Model Evaluation Report",
        "",
        f"- **Dataset:** DEAM (`train={static_eval['split_counts']['train']}`, `val={static_eval['split_counts']['validation']}`, `test={static_eval['split_counts']['test']}`)",
        "",
        "## Selected Static Models (Selected via Validation CCC)",
        "",
        "| Target | Model | Representation | Test MAE | Test RMSE | Test R² | Test Pearson | Test CCC | Mean Baseline Test RMSE |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for tgt in ("valence", "arousal"):
        s = sel[tgt]
        tm = s["test_metrics"]
        mb = s["mean_baseline_test"]
        lines.append(
            f"| `{tgt}` | `{s['selected_model_id']}` | `{s['selected_representation']}` | "
            f"{tm['mae']} | {tm['rmse']} | {tm['r2']} | {tm['pearson_r']} | {tm['ccc']} | {mb['rmse']} |"
        )
    if dyn_eval:
        lines.extend(
            [
                "",
                "## Causal Dynamic Models (2 Hz Aligned Windows)",
                "",
                "| Target | Model | Activation Status | Test Pooled RMSE | Test Pooled CCC | Mean Recording Pearson |",
                "| --- | --- | --- | ---: | ---: | ---: |",
            ]
        )
        for tgt in ("valence", "arousal"):
            ds = dyn_eval["selected_models"][tgt]
            tp = ds["test"]["pooled_window_metrics"]
            trb = ds["test"]["recording_balanced"]
            lines.append(
                f"| `{tgt}` | `{ds['selected_model_id']}` | `{ds['activation_status']}` | "
                f"{tp['rmse']} | {tp['ccc']} | {trb['mean_trajectory_pearson']} |"
            )

    rep_path = root / "reports" / "phase6_model_report.md"
    rep_path.write_text("\n".join(lines), encoding="utf-8")
    return {"report_path": str(rep_path), "charts": charts}
