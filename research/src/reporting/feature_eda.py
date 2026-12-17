from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.features.normalization import get_ordered_feature_columns
from src.reporting.eda import VYBE_ACCENT, VYBE_ACCENT_2, VYBE_BG, VYBE_MUTED, VYBE_TEXT, _apply_vybe_style
from src.storage.feature_store import FeatureStore


def generate_feature_eda_report(
    *,
    base_dir: Path,
    label: str = "phase5_extracted_features",
) -> dict[str, Any]:
    store = FeatureStore(base_dir)
    if not store.acoustic_parquet.exists():
        raise FileNotFoundError("Missing acoustic_features.parquet. Run features extract first.")

    ac_df = pd.read_parquet(store.acoustic_parquet)
    em_df = pd.read_parquet(store.emotional_parquet) if store.emotional_parquet.exists() else pd.DataFrame()
    emb_df = pd.read_parquet(store.embeddings_parquet) if store.embeddings_parquet.exists() else pd.DataFrame()

    valid_df = ac_df[ac_df["processing_status"].isin(["valid", "partial"])].copy()
    failed_df = ac_df[ac_df["processing_status"] == "failed"].copy()
    real_df = valid_df[valid_df["dataset_id"] != "local_cc0_audio"].copy()

    feature_cols = get_ordered_feature_columns(ac_df)
    missing_pct = {
        col: round(100.0 * float(valid_df[col].isna().mean()), 3)
        for col in ("tempo_bpm", "rms_db_mean", "spectral_centroid_mean", "mfcc_mean_1", "chroma_entropy_mean")
        if col in valid_df.columns
    }

    # Acoustic summaries separated honestly by dataset.
    by_dataset: dict[str, Any] = {}
    for ds_id, grp in valid_df.groupby("dataset_id"):
        by_dataset[str(ds_id)] = {
            "count": int(grp.shape[0]),
            "valid_count": int((grp["processing_status"] == "valid").sum()),
            "partial_count": int((grp["processing_status"] == "partial").sum()),
            "tempo_bpm_median": round(float(grp["tempo_bpm"].median()), 2) if "tempo_bpm" in grp else None,
            "rms_db_mean": round(float(grp["rms_db_mean"].mean()), 2) if "rms_db_mean" in grp else None,
            "spectral_centroid_mean": round(float(grp["spectral_centroid_mean"].mean()), 1)
            if "spectral_centroid_mean" in grp
            else None,
            "chroma_entropy_mean": round(float(grp["chroma_entropy_mean"].mean()), 4)
            if "chroma_entropy_mean" in grp
            else None,
        }

    # Check empirical correlations between acoustic descriptors and DEAM human emotion targets.
    deam_correlations: dict[str, dict[str, float]] = {}
    deam_joined = pd.DataFrame()
    if not em_df.empty and not real_df.empty:
        deam_em = em_df[em_df["static_valence"].notna() & em_df["static_arousal"].notna()]
        deam_joined = real_df.merge(
            deam_em[["research_track_id", "static_valence", "static_arousal"]],
            on="research_track_id",
            how="inner",
        )
        if len(deam_joined) >= 5:
            for feat in (
                "rms_db_mean",
                "dynamic_range_db",
                "spectral_centroid_mean",
                "spectral_flux_mean",
                "tempo_bpm",
                "onset_density_per_sec",
                "percussive_energy_ratio",
                "chroma_entropy_mean",
            ):
                if feat in deam_joined.columns and deam_joined[feat].std() > 1e-9:
                    r_v = float(deam_joined[feat].corr(deam_joined["static_valence"]))
                    r_a = float(deam_joined[feat].corr(deam_joined["static_arousal"]))
                    deam_correlations[feat] = {
                        "pearson_valence": round(r_v, 4) if np.isfinite(r_v) else 0.0,
                        "pearson_arousal": round(r_a, 4) if np.isfinite(r_a) else 0.0,
                    }

    # Outlier diagnostics using Z-score > 4 on real music RMS dB and tempo.
    outlier_counts: dict[str, int] = {}
    for col in ("rms_db_mean", "tempo_bpm", "spectral_centroid_mean"):
        if col in real_df.columns and len(real_df) >= 10 and real_df[col].std() > 1e-9:
            z = np.abs((real_df[col] - real_df[col].mean()) / real_df[col].std())
            outlier_counts[col] = int((z > 4.0).sum())

    charts_dir = base_dir / "reports" / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    charts_created: list[str] = []

    if not real_df.empty and "tempo_bpm" in real_df.columns:
        fig, ax = plt.subplots(figsize=(7, 4))
        for ds_id, color in (("deam", VYBE_ACCENT), ("fma_small", VYBE_ACCENT_2)):
            sub = real_df[real_df["dataset_id"] == ds_id]["tempo_bpm"]
            if not sub.empty:
                ax.hist(sub, bins=24, alpha=0.65, label=ds_id, color=color, edgecolor=VYBE_BG)
        _apply_vybe_style(ax, "Estimated Tempo Distribution (DEAM vs FMA Small)", "Tempo (BPM)", "Tracks")
        ax.legend(facecolor=VYBE_BG, edgecolor="#292536", labelcolor=VYBE_TEXT, fontsize=8)
        out = charts_dir / "feature_tempo_distribution.png"
        fig.savefig(out, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts_created.append(str(out))

    if not real_df.empty and "rms_db_mean" in real_df.columns and "spectral_centroid_mean" in real_df.columns:
        fig, ax = plt.subplots(figsize=(7, 4.5))
        for ds_id, color in (("deam", VYBE_ACCENT), ("fma_small", VYBE_ACCENT_2)):
            sub = real_df[real_df["dataset_id"] == ds_id]
            if not sub.empty:
                ax.scatter(
                    sub["spectral_centroid_mean"],
                    sub["rms_db_mean"],
                    s=10,
                    alpha=0.4,
                    label=ds_id,
                    color=color,
                )
        _apply_vybe_style(
            ax,
            "Acoustic Space: Spectral Centroid vs Frame RMS (dB)",
            "Spectral Centroid (Hz)",
            "Mean Frame RMS (dB)",
        )
        ax.legend(facecolor=VYBE_BG, edgecolor="#292536", labelcolor=VYBE_TEXT, fontsize=8)
        out = charts_dir / "feature_energy_centroid_scatter.png"
        fig.savefig(out, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts_created.append(str(out))

    if not deam_joined.empty:
        fig, ax = plt.subplots(figsize=(6, 4.5))
        ax.scatter(
            deam_joined["rms_db_mean"],
            deam_joined["static_arousal"],
            s=12,
            alpha=0.45,
            color=VYBE_ACCENT,
        )
        _apply_vybe_style(
            ax,
            "DEAM Acoustic Energy vs Human Perceived Arousal (Exploratory)",
            "Acoustic Mean RMS (dB)",
            "DEAM Static Human Arousal [-1, 1]",
        )
        out = charts_dir / "feature_rms_vs_arousal.png"
        fig.savefig(out, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts_created.append(str(out))

    if not emb_df.empty and {"emb_pca_1", "emb_pca_2"}.issubset(emb_df.columns):
        fig, ax = plt.subplots(figsize=(6.5, 4.5))
        for split_name, color in (("train", VYBE_ACCENT), ("validation", "#60A5FA"), ("test", "#F472B6")):
            sub = emb_df[(emb_df["dataset_split"] == split_name) & (emb_df["dataset_id"] != "local_cc0_audio")]
            if not sub.empty:
                ax.scatter(
                    sub["emb_pca_1"],
                    sub["emb_pca_2"],
                    s=10,
                    alpha=0.4,
                    label=split_name,
                    color=color,
                )
        _apply_vybe_style(
            ax,
            "Train-Fitted PCA Acoustic Baseline Projection (Exploratory Only)",
            "PCA Component 1 (Train-Fitted)",
            "PCA Component 2 (Train-Fitted)",
        )
        ax.legend(facecolor=VYBE_BG, edgecolor="#292536", labelcolor=VYBE_TEXT, fontsize=8)
        out = charts_dir / "feature_pca_projection.png"
        fig.savefig(out, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts_created.append(str(out))

    summary = {
        "label": label,
        "total_records_in_store": int(ac_df.shape[0]),
        "valid_or_partial_records": int(valid_df.shape[0]),
        "real_music_processed": int(real_df.shape[0]),
        "synthetic_test_processed": int((valid_df["dataset_id"] == "local_cc0_audio").sum()),
        "failed_records": int(failed_df.shape[0]),
        "feature_dimensions": len(feature_cols),
        "status_breakdown": {str(k): int(v) for k, v in ac_df["processing_status"].value_counts().items()},
        "quality_flag_top_counts": {
            str(k): int(v) for k, v in ac_df["feature_quality_flags"].value_counts().head(10).items()
        },
        "missing_feature_percent_in_valid": missing_pct,
        "dataset_acoustic_summary": by_dataset,
        "deam_acoustic_emotion_correlations": deam_correlations,
        "real_music_z4_outlier_counts": outlier_counts,
        "charts": charts_created,
    }

    reports_dir = base_dir / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    summary_path = reports_dir / "feature_eda_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    md_lines = [
        f"# VYBE Phase 5 Exploratory Feature Analysis ({label})",
        "",
        f"- **Total recordings in feature store:** {summary['total_records_in_store']}",
        f"- **Valid / Partial recordings:** {summary['valid_or_partial_records']} (Real music: {summary['real_music_processed']}, Synthetic test WAVs: {summary['synthetic_test_processed']})",
        f"- **Failed recordings:** {summary['failed_records']}",
        f"- **Raw acoustic feature dimensions:** {summary['feature_dimensions']}",
        "",
        "## Dataset-Level Acoustic Comparison",
        "",
        "| Dataset | Processed | Clean Valid | Partial Rhythm/Quality | Median Tempo (BPM) | Mean RMS (dB) | Mean Centroid (Hz) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for ds_id, row in sorted(by_dataset.items()):
        md_lines.append(
            f"| `{ds_id}` | {row['count']} | {row['valid_count']} | {row['partial_count']} | "
            f"{row['tempo_bpm_median']} | {row['rms_db_mean']} | {row['spectral_centroid_mean']} |"
        )
    if deam_correlations:
        md_lines.extend(
            [
                "",
                "## DEAM Acoustic vs Human Affect Correlations (Exploratory)",
                "",
                "| Acoustic Feature | Pearson vs Valence | Pearson vs Arousal |",
                "| --- | ---: | ---: |",
            ]
        )
        for feat, vals in deam_correlations.items():
            md_lines.append(f"| `{feat}` | {vals['pearson_valence']} | {vals['pearson_arousal']} |")
    md_lines.extend(
        [
            "",
            "## Scientific Boundaries",
            "",
            "- Exploratory PCA clusters and RMS-arousal correlations do **not** validate emotional understanding or recommendation accuracy.",
            "- Acoustic RMS dB is kept strictly separate from human perceptual arousal labels (`va_*`, `static_*`).",
        ]
    )
    report_path = reports_dir / "feature_eda_report.md"
    report_path.write_text("\n".join(md_lines), encoding="utf-8")
    return {"summary_path": str(summary_path), "report_path": str(report_path), "summary": summary}
