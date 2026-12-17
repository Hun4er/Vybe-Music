from __future__ import annotations

import gc
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.features.acoustic import extract_single_track_features
from src.features.embeddings import fit_and_export_baseline_embeddings
from src.features.normalization import fit_and_apply_normalization, get_ordered_feature_columns
from src.features.validation import validate_feature_store_tables
from src.storage.feature_manifest import (
    write_feature_run_manifest,
    write_phase6_contract_manifest,
)
from src.storage.feature_store import FeatureStore
from src.utils.config import compute_config_hash
from src.utils.resources import ResourceGuard, clamp_workers


def _load_canonical_audio_cohort(base_dir: Path, datasets_filter: list[str] | None) -> pd.DataFrame:
    """
    Join phase5_feature_inputs.parquet with canonical_tracks.parquet to obtain verified paths,
    checksums, splits, dataset_version, source_track_id, and human static valence/arousal targets.
    """
    p5_path = base_dir / "data" / "processed" / "phase5_feature_inputs.parquet"
    canon_path = base_dir / "data" / "processed" / "canonical_tracks.parquet"
    if not p5_path.exists() or not canon_path.exists():
        raise FileNotFoundError(
            "Missing Phase 4 outputs (phase5_feature_inputs.parquet or canonical_tracks.parquet). Run Phase 4 merge/split first."
        )

    p5 = pd.read_parquet(p5_path)
    canon = pd.read_parquet(
        canon_path,
        columns=[
            "research_track_id",
            "dataset_version",
            "source_track_id",
            "channels",
            "audio_checksum",
            "valence",
            "arousal",
            "valence_raw",
            "arousal_raw",
        ],
    )
    merged = p5.merge(canon, on="research_track_id", how="left")
    if datasets_filter:
        merged = merged[merged["dataset_id"].isin(datasets_filter)].copy()
    return merged.sort_values(["dataset_id", "research_track_id"]).reset_index(drop=True)


def _select_stratified_benchmark_cohort(df: pd.DataFrame, limit: int) -> pd.DataFrame:
    """Select real music tracks proportionally across eligible datasets (DEAM & FMA Small)."""
    real = df[df["dataset_id"].isin(["deam", "fma_small"])].copy()
    if real.empty or len(real) <= limit:
        return real.head(limit)

    deam_df = real[real["dataset_id"] == "deam"]
    fma_df = real[real["dataset_id"] == "fma_small"]
    n_deam = min(len(deam_df), max(1, round(limit * 0.30)))
    n_fma = min(len(fma_df), limit - n_deam)
    selected = pd.concat([deam_df.head(n_deam), fma_df.head(n_fma)], ignore_index=True)
    return selected.reset_index(drop=True)


def _load_dynamic_annotations_indexed(base_dir: Path) -> dict[str, pd.DataFrame]:
    dyn_path = base_dir / "data" / "processed" / "dynamic_annotations.parquet"
    if not dyn_path.exists():
        return {}
    df = pd.read_parquet(dyn_path)
    if df.empty:
        return {}
    return {str(tid): grp for tid, grp in df.groupby("research_track_id", sort=False)}


def run_feature_extraction(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
    datasets: list[str] | None = None,
    limit: int | None = None,
    batch_size: int = 50,
    workers: int = 1,
    resume: bool = False,
    retry_failed: bool = False,
    dry_run: bool = False,
    benchmark_stratified: bool = False,
) -> dict[str, Any]:
    features_cfg = configs.get("features") or {}
    if not features_cfg:
        raise ValueError("Missing research/configs/features.yaml configuration.")

    clamped_workers = clamp_workers(workers, guard.limits)
    store = FeatureStore(base_dir)
    cfg_hash = compute_config_hash({"features": features_cfg})

    cohort = _load_canonical_audio_cohort(base_dir, datasets)
    if benchmark_stratified:
        cohort = _select_stratified_benchmark_cohort(cohort, limit or 100)
    elif limit is not None:
        cohort = cohort.head(int(limit)).copy()

    if dry_run:
        return {
            "dry_run": True,
            "selected_recordings": int(cohort.shape[0]),
            "dataset_counts": {str(k): int(v) for k, v in cohort["dataset_id"].value_counts().items()},
            "workers": clamped_workers,
            "configuration_hash": cfg_hash,
        }

    guard.check_disk(required_bytes=50 * 1024 * 1024)
    if not resume and not retry_failed:
        store.reset_shards()

    ckpt = store.load_checkpoint(cfg_hash)
    completed_map: dict[str, str] = ckpt["completed"]
    failed_map: dict[str, str] = ckpt["failed"]

    if retry_failed:
        failed_map.clear()

    pending_rows: list[dict[str, Any]] = []
    for row in cohort.to_dict(orient="records"):
        tid = str(row["research_track_id"])
        csum = str(row.get("audio_checksum") or "")
        if tid in completed_map and completed_map[tid] == csum:
            continue
        if tid in failed_map and not retry_failed:
            continue
        pending_rows.append(row)

    dyn_by_track = _load_dynamic_annotations_indexed(base_dir)
    safe_batch = guard.recommended_batch_size(batch_size)

    buf_ac: list[dict[str, Any]] = []
    buf_tr: list[dict[str, Any]] = []
    buf_em: list[dict[str, Any]] = []
    buf_tm: list[dict[str, Any]] = []
    buf_al: list[dict[str, Any]] = []

    timings: list[dict[str, float]] = []
    newly_ok = 0
    newly_failed = 0
    processed_durations: list[float] = []

    def _flush_buffers() -> None:
        store.append_jsonl_rows(store.acoustic_jsonl, buf_ac)
        store.append_jsonl_rows(store.transitions_jsonl, buf_tr)
        store.append_jsonl_rows(store.emotional_jsonl, buf_em)
        store.append_jsonl_rows(store.temporal_jsonl, buf_tm)
        store.append_jsonl_rows(store.aligned_emotion_jsonl, buf_al)
        buf_ac.clear()
        buf_tr.clear()
        buf_em.clear()
        buf_tm.clear()
        buf_al.clear()
        ckpt["completed"] = completed_map
        ckpt["failed"] = failed_map
        store.save_checkpoint_atomic(ckpt)
        gc.collect()

    try:
        for row in pending_rows:
            guard.check_memory()
            tid = str(row["research_track_id"])
            out = extract_single_track_features(
                row,
                features_cfg=features_cfg,
                config_hash=cfg_hash,
                dynamic_df=dyn_by_track.get(tid),
            )
            buf_ac.append(out.acoustic_row)
            buf_em.append(out.emotional_row)
            if out.transition_row is not None:
                buf_tr.append(out.transition_row)
            if out.temporal_windows:
                buf_tm.extend(out.temporal_windows)
            if out.aligned_emotion_rows:
                buf_al.extend(out.aligned_emotion_rows)

            timings.append(out.stage_timings_sec)
            dur = row.get("duration_seconds")
            if dur is not None and pd.notna(dur):
                processed_durations.append(float(dur))

            status = out.acoustic_row["processing_status"]
            if status in ("valid", "partial"):
                completed_map[tid] = str(out.acoustic_row.get("audio_checksum") or "")
                newly_ok += 1
            else:
                failed_map[tid] = str(out.acoustic_row.get("feature_quality_flags") or "failed")
                newly_failed += 1

            if len(buf_ac) >= safe_batch:
                _flush_buffers()
                safe_batch = guard.recommended_batch_size(batch_size)
    finally:
        if buf_ac or buf_tr or buf_em or buf_tm or buf_al:
            _flush_buffers()

    compiled_counts = store.compile_parquet_tables()
    res_summary = guard.summary()
    out_files = [
        store.acoustic_parquet,
        store.transitions_parquet,
        store.emotional_parquet,
        store.temporal_parquet,
        store.aligned_emotion_parquet,
    ]
    manifest_path = write_feature_run_manifest(
        manifests_dir=store.manifests_dir,
        command="features_extract" if not benchmark_stratified else "features_benchmark",
        feature_schema_version=str(features_cfg.get("feature_schema_version", "1.0.0")),
        pipeline_version=str(features_cfg.get("extraction_pipeline_version", "0.5.0")),
        config_hash=cfg_hash,
        processed_count=len(completed_map),
        rejected_count=len(failed_map),
        output_files=out_files,
        resource_summary=res_summary,
        extra={
            "clamped_workers": clamped_workers,
            "newly_processed_valid": newly_ok,
            "newly_failed": newly_failed,
            "compiled_parquet_counts": compiled_counts,
        },
    )

    per_rec_times = [t["total"] for t in timings]
    decode_total = sum(t["decode"] for t in timings)
    acoustic_total = sum(t["acoustic"] for t in timings)
    temporal_total = sum(t["temporal"] for t in timings)
    trans_em_total = sum(t["transition_and_emotion"] for t in timings)
    avg_sec = float(np.mean(per_rec_times)) if per_rec_times else 0.0

    return {
        "selected_cohort_size": int(cohort.shape[0]),
        "pending_attempted": len(pending_rows),
        "newly_processed_valid": newly_ok,
        "newly_failed": newly_failed,
        "total_completed_in_store": len(completed_map),
        "total_failed_in_store": len(failed_map),
        "compiled_parquet_counts": compiled_counts,
        "total_audio_duration_seconds": round(sum(processed_durations), 2),
        "stage_timings_seconds": {
            "decode": round(decode_total, 3),
            "acoustic": round(acoustic_total, 3),
            "temporal": round(temporal_total, 3),
            "transition_and_emotion": round(trans_em_total, 3),
        },
        "latency_per_recording_seconds": {
            "mean": round(avg_sec, 4),
            "median": round(float(np.median(per_rec_times)), 4) if per_rec_times else 0.0,
            "p95": round(float(np.percentile(per_rec_times, 95)), 4) if per_rec_times else 0.0,
        },
        "clamped_workers": clamped_workers,
        "resource_summary": res_summary,
        "manifest_path": str(manifest_path),
    }


def run_feature_normalization_and_embeddings(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    features_cfg = configs.get("features") or {}
    emb_cfg = configs.get("embeddings") or {}
    store = FeatureStore(base_dir)
    if not store.acoustic_parquet.exists():
        raise FileNotFoundError("Missing acoustic_features.parquet. Run features extract first.")

    ac_df = pd.read_parquet(store.acoustic_parquet)
    norm_params_path = store.manifests_dir / "normalization_params.json"
    norm_df, norm_params = fit_and_apply_normalization(
        ac_df,
        norm_cfg=features_cfg.get("normalization") or {},
        params_out_path=norm_params_path,
    )
    store.write_parquet_atomic(norm_df, store.normalized_parquet)

    pca_params_path = store.manifests_dir / "pca_params.json"
    emb_df, emb_meta = fit_and_export_baseline_embeddings(
        norm_df,
        feature_order=norm_params["feature_order"],
        emb_cfg=emb_cfg,
        parquet_out_path=store.embeddings_parquet,
        params_out_path=pca_params_path,
    )

    guard.check_memory()
    manifest_path = write_feature_run_manifest(
        manifests_dir=store.manifests_dir,
        command="features_normalize",
        feature_schema_version=str(features_cfg.get("feature_schema_version", "1.0.0")),
        pipeline_version=str(features_cfg.get("extraction_pipeline_version", "0.5.0")),
        config_hash=compute_config_hash({"features": features_cfg, "embeddings": emb_cfg}),
        processed_count=int(norm_df.shape[0]),
        rejected_count=int((ac_df["processing_status"] == "failed").sum()),
        output_files=[store.normalized_parquet, store.embeddings_parquet, norm_params_path, pca_params_path],
        resource_summary=guard.summary(),
    )
    return {
        "normalized_rows": int(norm_df.shape[0]),
        "feature_dimensions": norm_params["feature_count"],
        "pca_dimensions": emb_meta["actual_dimensions"],
        "pca_explained_variance_sum": emb_meta["explained_variance_ratio_sum"],
        "train_fitted_rows": norm_params["train_row_count"],
        "constant_columns": norm_params["constant_columns"],
        "embedding_rows": int(emb_df.shape[0]),
        "manifest_path": str(manifest_path),
    }


def run_feature_validation(*, base_dir: Path, guard: ResourceGuard) -> dict[str, Any]:
    store = FeatureStore(base_dir)
    p5 = pd.read_parquet(base_dir / "data" / "processed" / "phase5_feature_inputs.parquet")
    ac = pd.read_parquet(store.acoustic_parquet) if store.acoustic_parquet.exists() else pd.DataFrame()
    nm = pd.read_parquet(store.normalized_parquet) if store.normalized_parquet.exists() else None
    tr = pd.read_parquet(store.transitions_parquet) if store.transitions_parquet.exists() else None
    em = pd.read_parquet(store.emotional_parquet) if store.emotional_parquet.exists() else None
    tm = pd.read_parquet(store.temporal_parquet) if store.temporal_parquet.exists() else None
    al = (
        pd.read_parquet(store.aligned_emotion_parquet)
        if store.aligned_emotion_parquet.exists()
        else None
    )
    report = validate_feature_store_tables(
        phase5_inputs_df=p5,
        acoustic_df=ac,
        normalized_df=nm,
        transitions_df=tr,
        emotional_df=em,
        temporal_df=tm,
        aligned_emotion_df=al,
    )
    out = store.manifests_dir / "feature_validation_report.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    report["report_path"] = str(out)
    report["resource_summary"] = guard.summary()
    return report


def export_phase6_contract(
    *,
    base_dir: Path,
    configs: dict[str, Any],
    guard: ResourceGuard,
) -> dict[str, Any]:
    features_cfg = configs.get("features") or {}
    emb_cfg = configs.get("embeddings") or {}
    store = FeatureStore(base_dir)
    if not store.acoustic_parquet.exists() or not store.normalized_parquet.exists():
        raise FileNotFoundError(
            "Both acoustic_features.parquet and normalized_features.parquet are required before exporting Phase 6 contract."
        )

    ac_df = pd.read_parquet(store.acoustic_parquet)
    nm_df = pd.read_parquet(store.normalized_parquet)
    tr_df = pd.read_parquet(store.transitions_parquet) if store.transitions_parquet.exists() else pd.DataFrame()
    em_df = pd.read_parquet(store.emotional_parquet) if store.emotional_parquet.exists() else pd.DataFrame()
    emb_df = pd.read_parquet(store.embeddings_parquet) if store.embeddings_parquet.exists() else pd.DataFrame()

    raw_cols = get_ordered_feature_columns(ac_df)
    norm_cols = get_ordered_feature_columns(nm_df)

    base_cols = [
        "research_track_id",
        "recording_group_id",
        "dataset_id",
        "dataset_version",
        "source_track_id",
        "audio_checksum",
        "audio_duration",
        "original_sample_rate",
        "analysis_sample_rate",
        "channel_count",
        "dataset_split",
        "feature_schema_version",
        "extraction_pipeline_version",
        "extraction_configuration_hash",
        "processing_status",
        "feature_quality_flags",
    ]
    unified = ac_df[base_cols + raw_cols].copy()

    nm_renamed = nm_df[["research_track_id"] + norm_cols].rename(
        columns={c: f"norm_{c}" for c in norm_cols}
    )
    unified = unified.merge(nm_renamed, on="research_track_id", how="left")

    if not em_df.empty:
        em_sub = em_df[
            [
                "research_track_id",
                "annotation_namespace",
                "static_valence",
                "static_arousal",
                "has_static_emotion",
                "has_dynamic_emotion",
                "va_mean_valence",
                "va_mean_arousal",
                "va_slope_valence",
                "va_slope_arousal",
                "va_stability",
            ]
        ]
        unified = unified.merge(em_sub, on="research_track_id", how="left")

    if not tr_df.empty:
        tr_sub = tr_df[
            [
                "research_track_id",
                "boundary_status",
                "boundary_confidence",
                "opening_rms_db_mean",
                "closing_rms_db_mean",
                "opening_tempo_bpm",
                "closing_tempo_bpm",
            ]
        ]
        unified = unified.merge(tr_sub, on="research_track_id", how="left")

    if not emb_df.empty:
        pca_cols = [c for c in emb_df.columns if c.startswith("emb_pca_")]
        emb_sub = emb_df[["research_track_id", "embedding_model_version", "is_pretrained_neural"] + pca_cols]
        unified = unified.merge(emb_sub, on="research_track_id", how="left")

    unified["has_complete_acoustic_features"] = unified["processing_status"] == "valid"
    unified["has_partial_or_unreliable_features"] = unified["processing_status"] == "partial"

    store.write_parquet_atomic(unified, store.unified_parquet)

    real_mask = (unified["dataset_id"] != "local_cc0_audio") & (
        unified["processing_status"].isin(["valid", "partial"])
    )
    complete_real = int(
        ((unified["dataset_id"] != "local_cc0_audio") & (unified["processing_status"] == "valid")).sum()
    )
    partial_real = int(
        ((unified["dataset_id"] != "local_cc0_audio") & (unified["processing_status"] == "partial")).sum()
    )
    synth_count = int((unified["dataset_id"] == "local_cc0_audio").sum())

    capabilities = {
        "acoustic_similarity_real_tracks": int(real_mask.sum()),
        "timbre_and_spectral_similarity_real_tracks": int(real_mask.sum()),
        "rhythmic_compatibility_reliable_real_tracks": int(
            ((unified["dataset_id"] != "local_cc0_audio") & (unified["processing_status"] == "valid")).sum()
        ),
        "harmonic_compatibility_real_tracks": int(real_mask.sum()),
        "emotional_similarity_human_labeled_tracks": int(
            (real_mask & (unified["has_static_emotion"] == True)).sum()  # noqa: E712
        ),
        "future_emotion_prediction_supervised_tracks": int(
            (real_mask & (unified["has_dynamic_emotion"] == True)).sum()  # noqa: E712
        ),
        "transition_boundary_features_true_boundaries": int(
            (real_mask & (unified["boundary_status"] == "true_boundary")).sum()
        ),
        "transition_boundary_features_excerpt_boundaries": int(
            (real_mask & (unified["boundary_status"] == "dataset_excerpt")).sum()
        ),
    }

    contract_path = write_phase6_contract_manifest(
        manifests_dir=store.manifests_dir,
        unified_parquet=store.unified_parquet,
        feature_schema_version=str(features_cfg.get("feature_schema_version", "1.0.0")),
        pipeline_version=str(features_cfg.get("extraction_pipeline_version", "0.5.0")),
        config_hash=compute_config_hash({"features": features_cfg, "embeddings": emb_cfg}),
        norm_params_path=store.manifests_dir / "normalization_params.json",
        pca_params_path=store.manifests_dir / "pca_params.json",
        total_rows=int(unified.shape[0]),
        complete_real_music_rows=complete_real,
        partial_rows=partial_real,
        synthetic_test_rows=synth_count,
        capability_counts=capabilities,
    )
    guard.check_memory()
    return {
        "unified_parquet_path": str(store.unified_parquet),
        "contract_path": str(contract_path),
        "total_unified_rows": int(unified.shape[0]),
        "complete_real_music_rows": complete_real,
        "partial_or_unreliable_rows": partial_real,
        "synthetic_test_rows": synth_count,
        "capabilities": capabilities,
    }
