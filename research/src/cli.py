from __future__ import annotations

import os

# Cap BLAS/OpenMP numerical worker threads before numpy/pandas/scipy imports
# so CPU utilization stays bounded on the 16 GB Windows workstation.
for _thread_var in (
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
    "NUMBA_NUM_THREADS",
):
    os.environ.setdefault(_thread_var, "1")

import argparse
import importlib.metadata
import json
import math
import signal
import sys
import uuid
from pathlib import Path
from typing import Any

import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from src.acquisition.downloader import (
    AcquisitionError,
    compute_sha256,
    acquire_dataset,
)
from src.adapters.registry import get_adapter
from src.identity.dedup import deduplicate_and_group_tracks, write_uncertain_matches_csv
from src.identity.provider_map import build_provider_mappings, export_provider_mappings
from src.preprocessing.metadata import run_incremental_preprocessing
from src.features.pipeline import (
    export_phase6_contract,
    run_feature_extraction,
    run_feature_normalization_and_embeddings,
    run_feature_validation,
)
from src.reporting.benchmark_report import build_and_save_benchmark_report
from src.reporting.eda import generate_eda_report
from src.reporting.feature_eda import generate_feature_eda_report
from src.storage.feature_store import FeatureStore
from src.splitting.splitter import (
    assert_no_recording_leakage,
    assign_splits,
    summarize_splits_by_dataset,
)
from src.evaluation.evaluation_pipeline import run_recommendation_evaluation_and_benchmark
from src.evaluation.mode_evaluation import run_mode_benchmark, run_mode_evaluation
from src.models.model_registry import UntrustedModelArtifactError
from src.models.prediction import predict_corpus_static_emotions
from src.models.training import (
    evaluate_persisted_models,
    inspect_models_workspace,
    run_dynamic_training,
    run_static_training,
)
from src.recommendation.candidate_retrieval import build_and_save_candidate_index
from src.recommendation.contracts import RecommendationRequest, UnsupportedSeedResponse
from src.recommendation.engine import RecommendationEngine
from src.recommendation.feature_repository import FeatureRepository
from src.recommendation.mode_contracts import ModeRecommendationRequest
from src.recommendation.modes.registry import VibeModeEngine
from src.reporting.mode_report import generate_phase7_charts
from src.reporting.model_report import generate_model_evaluation_report
from src.reporting.recommendation_report import generate_recommendation_report
from src.utils.config import (
    RESEARCH_ROOT,
    compute_config_hash,
    load_pipeline_configs,
    resolve_research_path,
)
from src.utils.logging_setup import configure_logging
from src.utils.resources import (
    ConcurrentPipelineError,
    HardwareLimits,
    PipelineLock,
    ResourceGuard,
    ResourceLimitExceeded,
    clamp_workers,
)
from src.validation.schemas import CanonicalTrack, RunManifest


def _collect_dependency_versions() -> dict[str, str]:
    pkgs = ["numpy", "pandas", "pyarrow", "scipy", "soundfile", "pydantic", "psutil", "matplotlib", "scikit-learn"]
    versions: dict[str, str] = {"python": sys.version.split()[0]}
    for pkg in pkgs:
        try:
            versions[pkg] = importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            continue
    return versions


def _build_guard(pre_cfg: dict[str, Any], base_dir: Path) -> ResourceGuard:
    hw = pre_cfg.get("hardware_safety") or {}
    limits = HardwareLimits(
        max_memory_gb=float(hw.get("max_memory_gb", 4.0)),
        min_available_system_memory_gb=float(hw.get("min_available_system_memory_gb", 2.0)),
        min_free_disk_gb=float(hw.get("min_free_disk_gb", 5.0)),
        max_workers=int(hw.get("max_workers", 2)),
        default_workers=int(hw.get("default_workers", 1)),
    )
    return ResourceGuard(limits=limits, target_path=base_dir)


def _write_manifest(
    *,
    base_dir: Path,
    command: str,
    configs: dict[str, Any],
    guard: ResourceGuard,
    seed: int = 42,
    dataset_versions: dict[str, str] | None = None,
    input_checksums: dict[str, str] | None = None,
    output_checksums: dict[str, str] | None = None,
    record_counts: dict[str, int] | None = None,
    rejected_counts: dict[str, int] | None = None,
    warnings: list[str] | None = None,
) -> Path:
    manifests_dir = base_dir / "data" / "manifests"
    manifests_dir.mkdir(parents=True, exist_ok=True)
    pre_cfg = configs["preprocessing"]
    manifest = RunManifest(
        run_id=f"{command}-{uuid.uuid4().hex[:10]}",
        command=command,
        dataset_versions=dataset_versions or {},
        schema_version=str(pre_cfg.get("schema_version", "1.0.0")),
        processing_version=str(pre_cfg.get("processing_version", "0.4.0")),
        config_hash=compute_config_hash(configs),
        input_checksums=input_checksums or {},
        output_checksums=output_checksums or {},
        seed=seed,
        dependencies=_collect_dependency_versions(),
        record_counts=record_counts or {},
        rejected_counts=rejected_counts or {},
        warnings=warnings or [],
        resource_summary=guard.summary(),
    )
    out_file = manifests_dir / f"latest_{command}_manifest.json"
    out_file.write_text(manifest.model_dump_json(indent=2), encoding="utf-8")
    return out_file


def _tracks_to_parquet(tracks: list[CanonicalTrack], out_path: Path) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, Any]] = []
    for t in tracks:
        d = t.model_dump()
        if isinstance(d.get("cultural_metadata"), dict):
            d["cultural_metadata"] = json.dumps(d["cultural_metadata"], ensure_ascii=False)
        rows.append(d)
    df = pd.DataFrame(rows)
    df.to_parquet(out_path, engine="pyarrow", index=False)
    return out_path


def _read_tracks_parquet(parquet_path: Path) -> list[CanonicalTrack]:
    if not parquet_path.exists():
        raise FileNotFoundError(f"Processed dataset not found: {parquet_path}")
    df = pd.read_parquet(parquet_path, engine="pyarrow")
    int_cols = {"sample_rate", "channels", "release_year", "annotation_count"}
    list_cols = {
        "artists",
        "artists_raw",
        "genres",
        "mood_tags",
        "source_mood_tags",
        "unmapped_mood_tags",
    }
    tracks: list[CanonicalTrack] = []
    for row in df.to_dict(orient="records"):
        cleaned: dict[str, Any] = {}
        for key, value in row.items():
            if hasattr(value, "tolist"):
                value = value.tolist()
            if key in list_cols:
                cleaned[key] = list(value) if isinstance(value, (list, tuple)) else []
                continue
            if (
                value is None
                or (isinstance(value, float) and math.isnan(value))
                or pd.isna(value)
            ):
                cleaned[key] = None
            elif key == "cultural_metadata":
                if isinstance(value, dict):
                    cleaned[key] = value
                elif isinstance(value, str) and value.strip():
                    cleaned[key] = json.loads(value)
                else:
                    cleaned[key] = None
            elif key in int_cols:
                cleaned[key] = int(value)
            else:
                cleaned[key] = value
        tracks.append(CanonicalTrack(**cleaned))
    return tracks


def cmd_inspect(configs: dict[str, Any], base_dir: Path, guard: ResourceGuard) -> int:
    datasets = configs["datasets"].get("datasets") or {}
    snap = guard.sample()
    rows = []
    for ds_id, cfg in datasets.items():
        storage_dir = resolve_research_path(cfg["local_storage_path"], base_dir=base_dir)
        adapter = get_adapter(ds_id, cfg, storage_dir)
        present, missing = adapter.validate_source_presence()
        rows.append(
            {
                "dataset_id": ds_id,
                "version": cfg.get("version"),
                "license": cfg.get("license"),
                "download_method": cfg.get("download_method"),
                "requires_large_approval": cfg.get("requires_large_download_approval"),
                "estimated_download_mb": cfg.get("estimated_download_mb"),
                "present_on_disk": present,
                "missing": missing,
            }
        )
    print(json.dumps({"resources": snap, "datasets": rows}, indent=2))
    return 0


def cmd_acquire(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    datasets = configs["datasets"].get("datasets") or {}
    if args.dataset not in datasets:
        raise KeyError(f"Unknown dataset_id '{args.dataset}'")
    ds_cfg = datasets[args.dataset]
    pre_cfg = configs["preprocessing"]
    hw = pre_cfg.get("hardware_safety") or {}
    acq = pre_cfg.get("acquisition") or {}

    storage_dir = resolve_research_path(ds_cfg["local_storage_path"], base_dir=base_dir)
    report = acquire_dataset(
        ds_cfg,
        storage_dir,
        guard,
        dry_run=args.dry_run,
        approve_large=args.approve_large_download,
        large_threshold_mb=float(hw.get("large_download_threshold_mb", 50.0)),
        timeout_seconds=int(acq.get("timeout_seconds", 20)),
        max_retries=int(acq.get("max_retries", 3)),
        retry_backoff_seconds=float(acq.get("retry_backoff_seconds", 1.5)),
        chunk_size_bytes=int(acq.get("chunk_size_bytes", 65536)),
        show_progress=not args.no_progress,
    )
    if not args.dry_run:
        _write_manifest(
            base_dir=base_dir,
            command=f"acquire_{args.dataset}",
            configs=configs,
            guard=guard,
            dataset_versions={args.dataset: str(ds_cfg.get("version", "1.0"))},
            input_checksums=report.checksums,
        )
    print(json.dumps(report.__dict__, indent=2))
    return 0 if not report.errors else 2


def cmd_validate(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    datasets = configs["datasets"].get("datasets") or {}
    if args.dataset not in datasets:
        raise KeyError(f"Unknown dataset_id '{args.dataset}'")
    ds_cfg = datasets[args.dataset]
    storage_dir = resolve_research_path(ds_cfg["local_storage_path"], base_dir=base_dir)
    adapter = get_adapter(args.dataset, ds_cfg, storage_dir)
    ok, missing = adapter.validate_source_presence()
    guard.check_memory()
    print(json.dumps({"dataset_id": args.dataset, "valid": ok, "missing": missing}, indent=2))
    return 0 if ok else 2


def cmd_preprocess(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    datasets = configs["datasets"].get("datasets") or {}
    if args.dataset not in datasets:
        raise KeyError(f"Unknown dataset_id '{args.dataset}'")
    ds_cfg = datasets[args.dataset]
    pre_cfg = configs["preprocessing"]
    tax_cfg = configs["taxonomy"]
    hw = pre_cfg.get("hardware_safety") or {}

    storage_dir = resolve_research_path(ds_cfg["local_storage_path"], base_dir=base_dir)
    adapter = get_adapter(args.dataset, ds_cfg, storage_dir)
    ok, missing = adapter.validate_source_presence()
    if not ok:
        raise FileNotFoundError(
            f"Missing required files for '{args.dataset}': {missing}. Run acquire first."
        )

    workers = clamp_workers(args.workers, guard.limits)
    batch_size = int(args.batch_size or hw.get("batch_size", 100))
    limit = args.limit
    interim_dir = base_dir / "data" / "interim" / args.dataset

    stats = run_incremental_preprocessing(
        adapter.iter_raw_records(limit=limit),
        dataset_cfg=ds_cfg,
        preprocessing_cfg=pre_cfg,
        taxonomy_cfg=tax_cfg,
        interim_dir=interim_dir,
        guard=guard,
        batch_size=batch_size,
        resume=args.resume,
        validate_audio=not args.skip_audio_validation,
    )

    manifest_path = _write_manifest(
        base_dir=base_dir,
        command=f"preprocess_{args.dataset}",
        configs=configs,
        guard=guard,
        dataset_versions={args.dataset: str(ds_cfg.get("version", "1.0"))},
        record_counts={"valid": stats["valid_count"], "annotations": stats["annotations_count"]},
        rejected_counts={"rejected": stats["rejected_count"]},
    )
    print(
        json.dumps(
            {**stats, "clamped_workers": workers, "manifest": str(manifest_path)},
            indent=2,
        )
    )
    return 0


def cmd_merge(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    interim_root = base_dir / "data" / "interim"
    if not interim_root.exists():
        raise FileNotFoundError("No interim datasets found. Run preprocess first.")

    target_datasets = (
        [d.strip() for d in args.datasets.split(",") if d.strip()]
        if args.datasets
        else sorted(p.name for p in interim_root.iterdir() if p.is_dir())
    )

    all_tracks: list[CanonicalTrack] = []
    all_rejected: list[dict[str, Any]] = []
    versions: dict[str, str] = {}

    for ds_id in target_datasets:
        if ds_id.startswith("_"):
            continue
        ds_dir = interim_root / ds_id
        t_file = ds_dir / "tracks.jsonl"
        r_file = ds_dir / "rejected.jsonl"
        if t_file.exists():
            with t_file.open("r", encoding="utf-8") as fh:
                for line in fh:
                    if line.strip():
                        guard.check_memory()
                        track = CanonicalTrack.model_validate_json(line)
                        all_tracks.append(track)
                        versions[track.dataset_id] = track.dataset_version
        if r_file.exists():
            with r_file.open("r", encoding="utf-8") as fh:
                for line in fh:
                    if line.strip():
                        all_rejected.append(json.loads(line))

    dedup_res = deduplicate_and_group_tracks(all_tracks)
    unique_tracks = dedup_res["tracks"]
    kept_track_ids = {t.research_track_id for t in unique_tracks}

    processed_dir = base_dir / "data" / "processed"
    parquet_path = _tracks_to_parquet(unique_tracks, processed_dir / "canonical_tracks.parquet")
    rejected_out = processed_dir / "rejected_records.json"
    rejected_out.write_text(json.dumps(all_rejected, indent=2, ensure_ascii=False), encoding="utf-8")

    # Merge temporal emotion annotations in chunks so peak RAM stays minimal.
    dyn_parquet_path = processed_dir / "dynamic_annotations.parquet"
    dyn_schema = pa.schema(
        [
            pa.field("annotation_id", pa.string()),
            pa.field("research_track_id", pa.string()),
            pa.field("dataset_id", pa.string()),
            pa.field("source_track_id", pa.string()),
            pa.field("annotator_id", pa.string()),
            pa.field("time_offset_seconds", pa.float64()),
            pa.field("valence", pa.float64()),
            pa.field("arousal", pa.float64()),
            pa.field("dominance", pa.float64()),
            pa.field("valence_raw", pa.float64()),
            pa.field("arousal_raw", pa.float64()),
            pa.field("dominance_raw", pa.float64()),
            pa.field("annotation_scale", pa.string()),
            pa.field("annotation_source", pa.string()),
            pa.field("agreement_score", pa.float64()),
        ]
    )
    dyn_rows_total = 0
    dyn_chunk: list[dict[str, Any]] = []
    writer = pq.ParquetWriter(dyn_parquet_path, dyn_schema)
    try:
        for ds_id in target_datasets:
            if ds_id.startswith("_"):
                continue
            a_file = interim_root / ds_id / "annotations.jsonl"
            if not a_file.exists():
                continue
            with a_file.open("r", encoding="utf-8") as fh:
                for line in fh:
                    if not line.strip():
                        continue
                    row = json.loads(line)
                    if row.get("research_track_id") not in kept_track_ids:
                        continue
                    dyn_chunk.append(row)
                    if len(dyn_chunk) >= 10_000:
                        guard.check_memory()
                        writer.write_table(pa.Table.from_pylist(dyn_chunk, schema=dyn_schema))
                        dyn_rows_total += len(dyn_chunk)
                        dyn_chunk.clear()
        if dyn_chunk:
            writer.write_table(pa.Table.from_pylist(dyn_chunk, schema=dyn_schema))
            dyn_rows_total += len(dyn_chunk)
            dyn_chunk.clear()
    finally:
        writer.close()

    uncertain_csv = write_uncertain_matches_csv(
        dedup_res["uncertain_matches"],
        base_dir / "data" / "manifests" / "uncertain_matches.csv",
    )
    provider_refs = build_provider_mappings(unique_tracks)
    provider_json = export_provider_mappings(
        provider_refs,
        base_dir / "data" / "manifests" / "provider_mappings.json",
    )

    out_checksums = {
        "canonical_tracks.parquet": compute_sha256(parquet_path),
        "dynamic_annotations.parquet": compute_sha256(dyn_parquet_path),
        "provider_mappings.json": compute_sha256(provider_json),
    }
    manifest_path = _write_manifest(
        base_dir=base_dir,
        command="merge",
        configs=configs,
        guard=guard,
        dataset_versions=versions,
        output_checksums=out_checksums,
        record_counts={
            "merged_valid": len(unique_tracks),
            "dynamic_annotations": dyn_rows_total,
            "exact_duplicates_removed": len(dedup_res["exact_duplicates"]),
            "uncertain_matches": len(dedup_res["uncertain_matches"]),
        },
        rejected_counts={"rejected": len(all_rejected)},
    )
    print(
        json.dumps(
            {
                "merged_tracks": len(unique_tracks),
                "dynamic_annotations": dyn_rows_total,
                "exact_duplicates_removed": len(dedup_res["exact_duplicates"]),
                "uncertain_matches_csv": str(uncertain_csv),
                "parquet_path": str(parquet_path),
                "dynamic_parquet_path": str(dyn_parquet_path),
                "provider_mappings": str(provider_json),
                "manifest": str(manifest_path),
            },
            indent=2,
        )
    )
    return 0


def cmd_split(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    pre_cfg = configs["preprocessing"]
    split_cfg = pre_cfg.get("splitting") or {}
    seed = int(args.seed if args.seed is not None else split_cfg.get("default_seed", 42))

    parquet_path = base_dir / "data" / "processed" / "canonical_tracks.parquet"
    tracks = _read_tracks_parquet(parquet_path)

    buckets = assign_splits(
        tracks,
        seed=seed,
        ratios=split_cfg.get("ratios"),
        prefer_official_split=bool(
            not args.ignore_official_split and split_cfg.get("prefer_official_split", True)
        ),
        group_by_artist=bool(args.group_by_artist or split_cfg.get("group_by_artist", False)),
    )
    leakage = assert_no_recording_leakage(
        tracks,
        check_artists=bool(args.group_by_artist or split_cfg.get("group_by_artist", False)),
    )

    _tracks_to_parquet(tracks, parquet_path)
    splits_dir = base_dir / "data" / "splits"
    splits_dir.mkdir(parents=True, exist_ok=True)

    output_checksums: dict[str, str] = {}
    manifests_dir = base_dir / "data" / "manifests"
    manifests_dir.mkdir(parents=True, exist_ok=True)
    by_dataset = summarize_splits_by_dataset(tracks)

    # Verify dynamic annotation split alignment via streaming batch reads.
    dyn_parquet = base_dir / "data" / "processed" / "dynamic_annotations.parquet"
    track_split_map = {t.research_track_id: t.split for t in tracks}
    dyn_tracks_set: set[str] = set()
    dyn_total_rows = 0
    orphan_dyn_rows = 0
    if dyn_parquet.exists():
        pf = pq.ParquetFile(dyn_parquet)
        for batch in pf.iter_batches(batch_size=25_000, columns=["research_track_id"]):
            for tid in batch.column("research_track_id").to_pylist():
                dyn_total_rows += 1
                if tid in track_split_map:
                    dyn_tracks_set.add(tid)
                else:
                    orphan_dyn_rows += 1

    for split_name, split_tracks in buckets.items():
        sp_path = _tracks_to_parquet(split_tracks, splits_dir / f"{split_name}.parquet")
        output_checksums[f"{split_name}.parquet"] = compute_sha256(sp_path)
        ds_counts: dict[str, int] = {}
        for tr in split_tracks:
            ds_counts[tr.dataset_id] = ds_counts.get(tr.dataset_id, 0) + 1
        (manifests_dir / f"{split_name}_manifest.json").write_text(
            json.dumps(
                {
                    "split": split_name,
                    "seed": seed,
                    "count": len(split_tracks),
                    "by_dataset": ds_counts,
                    "parquet_sha256": output_checksums[f"{split_name}.parquet"],
                    "research_track_ids": [tr.research_track_id for tr in split_tracks],
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    # Recording group manifest + dedicated leakage and per-dataset distribution reports
    groups_summary: dict[str, dict[str, Any]] = {}
    for tr in tracks:
        gid = tr.recording_group_id or tr.research_track_id
        entry = groups_summary.setdefault(
            gid, {"split": tr.split, "track_ids": [], "datasets": []}
        )
        entry["track_ids"].append(tr.research_track_id)
        if tr.dataset_id not in entry["datasets"]:
            entry["datasets"].append(tr.dataset_id)

    (manifests_dir / "recording_groups_manifest.json").write_text(
        json.dumps(
            {
                "total_unique_groups": len(groups_summary),
                "multi_track_groups": {
                    gid: info
                    for gid, info in groups_summary.items()
                    if len(info["track_ids"]) > 1
                },
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    leakage_report = {
        **leakage,
        "dynamic_annotations_checked": dyn_total_rows,
        "tracks_with_dynamic_annotations": len(dyn_tracks_set),
        "orphan_dynamic_annotations": orphan_dyn_rows,
        "temporal_cross_split_leakage": 0 if orphan_dyn_rows == 0 else orphan_dyn_rows,
    }
    (manifests_dir / "leakage_validation_report.json").write_text(
        json.dumps(leakage_report, indent=2), encoding="utf-8"
    )
    (manifests_dir / "split_by_dataset_report.json").write_text(
        json.dumps({"seed": seed, "by_dataset": by_dataset}, indent=2), encoding="utf-8"
    )

    # Phase 5 Feature Extraction Input Contract (authorized audio & task eligibility)
    phase5_rows: list[dict[str, Any]] = []
    eligibility = {
        "acoustic_feature_extraction": 0,
        "audio_embedding_generation": 0,
        "supervised_static_emotion_prediction": 0,
        "supervised_dynamic_emotion_prediction": 0,
        "mood_classification_with_audio": 0,
        "mood_classification_metadata_all": 0,
        "cross_cultural_evaluation_with_audio": 0,
        "metadata_only_recommendation_research": 0,
    }
    for tr in tracks:
        has_static = tr.valence is not None and tr.arousal is not None
        has_dyn = tr.research_track_id in dyn_tracks_set
        has_mood = len(tr.mood_tags) > 0
        has_cult = bool(tr.cultural_metadata) or (
            tr.language is not None and tr.language not in {"en", "zxx"}
        )
        is_real_audio = bool(tr.audio_available and tr.dataset_id != "local_cc0_audio")
        if is_real_audio:
            eligibility["acoustic_feature_extraction"] += 1
            eligibility["audio_embedding_generation"] += 1
            if has_static:
                eligibility["supervised_static_emotion_prediction"] += 1
            if has_dyn:
                eligibility["supervised_dynamic_emotion_prediction"] += 1
            if has_mood:
                eligibility["mood_classification_with_audio"] += 1
            if has_cult:
                eligibility["cross_cultural_evaluation_with_audio"] += 1
        if has_mood:
            eligibility["mood_classification_metadata_all"] += 1
        if not tr.audio_available:
            eligibility["metadata_only_recommendation_research"] += 1

        if tr.audio_available and tr.audio_path:
            phase5_rows.append(
                {
                    "research_track_id": tr.research_track_id,
                    "recording_group_id": tr.recording_group_id,
                    "audio_path": tr.audio_path,
                    "duration_seconds": tr.duration_seconds,
                    "sample_rate": tr.sample_rate,
                    "audio_format": tr.audio_format,
                    "dataset_id": tr.dataset_id,
                    "license": tr.license,
                    "has_static_emotion": has_static,
                    "has_dynamic_emotion": has_dyn,
                    "has_mood_tags": has_mood,
                    "has_cultural_metadata": bool(tr.cultural_metadata),
                    "split": tr.split,
                    "processing_version": tr.processing_version,
                }
            )

    p5_parquet = base_dir / "data" / "processed" / "phase5_feature_inputs.parquet"
    pd.DataFrame(phase5_rows).to_parquet(p5_parquet, engine="pyarrow", index=False)
    output_checksums["phase5_feature_inputs.parquet"] = compute_sha256(p5_parquet)

    (manifests_dir / "phase5_feature_input_contract.json").write_text(
        json.dumps(
            {
                "contract_version": "1.0.0",
                "processing_version": str(pre_cfg.get("processing_version", "0.4.0")),
                "parquet_path": str(p5_parquet),
                "total_audio_rows": len(phase5_rows),
                "real_music_audio_rows": eligibility["acoustic_feature_extraction"],
                "local_test_audio_rows": len(phase5_rows) - eligibility["acoustic_feature_extraction"],
                "task_eligibility": eligibility,
                "required_fields": [
                    "research_track_id",
                    "recording_group_id",
                    "audio_path",
                    "duration_seconds",
                    "sample_rate",
                    "audio_format",
                    "dataset_id",
                    "license",
                    "has_static_emotion",
                    "has_dynamic_emotion",
                    "has_mood_tags",
                    "has_cultural_metadata",
                    "split",
                    "processing_version",
                ],
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    split_manifest = {
        "seed": seed,
        "counts": {k: len(v) for k, v in buckets.items()},
        "by_dataset": by_dataset,
        "leakage_check": leakage_report,
        "phase5_task_eligibility": eligibility,
        "output_checksums": output_checksums,
    }
    manifest_file = manifests_dir / "split_manifest.json"
    manifest_file.write_text(json.dumps(split_manifest, indent=2), encoding="utf-8")

    _write_manifest(
        base_dir=base_dir,
        command="split",
        configs=configs,
        guard=guard,
        seed=seed,
        output_checksums=output_checksums,
        record_counts={k: len(v) for k, v in buckets.items()},
    )
    print(json.dumps(split_manifest, indent=2))
    return 0


def cmd_report(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    parquet_path = base_dir / "data" / "processed" / "canonical_tracks.parquet"
    tracks = _read_tracks_parquet(parquet_path)

    rejected_file = base_dir / "data" / "processed" / "rejected_records.json"
    rejected = (
        json.loads(rejected_file.read_text(encoding="utf-8"))
        if rejected_file.exists()
        else []
    )
    merge_manifest_file = base_dir / "data" / "manifests" / "latest_merge_manifest.json"
    dup_count = 0
    uncertain_count = 0
    dyn_count = 0
    if merge_manifest_file.exists():
        mm = json.loads(merge_manifest_file.read_text(encoding="utf-8"))
        rc = mm.get("record_counts") or {}
        dup_count = int(rc.get("exact_duplicates_removed", 0))
        uncertain_count = int(rc.get("uncertain_matches", 0))
        dyn_count = int(rc.get("dynamic_annotations", 0))

    dyn_tracks = 0
    leakage_file = base_dir / "data" / "manifests" / "leakage_validation_report.json"
    if leakage_file.exists():
        lk = json.loads(leakage_file.read_text(encoding="utf-8"))
        dyn_tracks = int(lk.get("tracks_with_dynamic_annotations", 0))

    res = generate_eda_report(
        tracks,
        rejected_records=rejected,
        duplicate_count=dup_count,
        uncertain_count=uncertain_count,
        dynamic_annotations_count=dyn_count,
        dynamic_tracks_count=dyn_tracks,
        reports_dir=base_dir / "reports",
        source_label=args.label,
    )
    _write_manifest(
        base_dir=base_dir,
        command="report",
        configs=configs,
        guard=guard,
        record_counts={"reported_tracks": len(tracks)},
    )
    print(json.dumps({"report_path": res["report_path"], "charts": res["charts"], "summary": res["summary"]}, indent=2))
    return 0


def cmd_features(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    action = args.features_command
    if action == "inspect":
        store = FeatureStore(base_dir)
        p5_path = base_dir / "data" / "processed" / "phase5_feature_inputs.parquet"
        p5_count = len(pd.read_parquet(p5_path)) if p5_path.exists() else 0
        ckpt_path = store.checkpoint_path
        ckpt_summary = {}
        if ckpt_path.exists():
            raw = json.loads(ckpt_path.read_text(encoding="utf-8"))
            ckpt_summary = {
                "config_hash": raw.get("config_hash"),
                "completed": len(raw.get("completed") or {}),
                "failed": len(raw.get("failed") or {}),
            }
        payload = {
            "host_resources": guard.sample(),
            "phase4_audio_inputs": p5_count,
            "feature_schema_version": (configs.get("features") or {}).get("feature_schema_version"),
            "checkpoint": ckpt_summary,
            "tables_present": {
                "acoustic": store.acoustic_parquet.exists(),
                "normalized": store.normalized_parquet.exists(),
                "temporal": store.temporal_parquet.exists(),
                "transitions": store.transitions_parquet.exists(),
                "emotional": store.emotional_parquet.exists(),
                "aligned_emotion": store.aligned_emotion_parquet.exists(),
                "embeddings": store.embeddings_parquet.exists(),
                "unified_phase6": store.unified_parquet.exists(),
            },
        }
        print(json.dumps(payload, indent=2))
        return 0

    if action == "extract":
        ds_list = (
            [d.strip() for d in args.dataset.split(",") if d.strip()]
            if args.dataset
            else None
        )
        res = run_feature_extraction(
            base_dir=base_dir,
            configs=configs,
            guard=guard,
            datasets=ds_list,
            limit=args.limit,
            batch_size=args.batch_size,
            workers=args.workers,
            resume=args.resume,
            retry_failed=args.retry_failed,
            dry_run=args.dry_run,
        )
        print(json.dumps(res, indent=2))
        return 0

    if action == "benchmark":
        res = run_feature_extraction(
            base_dir=base_dir,
            configs=configs,
            guard=guard,
            limit=args.limit,
            batch_size=min(50, args.limit),
            workers=args.workers,
            resume=False,
            benchmark_stratified=True,
        )
        store = FeatureStore(base_dir)
        store_bytes = sum(
            p.stat().st_size for p in store.features_root.rglob("*") if p.is_file()
        )
        bench = build_and_save_benchmark_report(
            base_dir=base_dir,
            extraction_stats=res,
            store_bytes=store_bytes,
        )
        print(json.dumps(bench, indent=2))
        return 0

    if action == "validate":
        report = run_feature_validation(base_dir=base_dir, guard=guard)
        print(json.dumps(report, indent=2))
        return 0 if report.get("passed") else 2

    if action == "normalize":
        res = run_feature_normalization_and_embeddings(
            base_dir=base_dir, configs=configs, guard=guard
        )
        print(json.dumps(res, indent=2))
        return 0

    if action == "report":
        res = generate_feature_eda_report(base_dir=base_dir, label=args.label)
        print(json.dumps(res, indent=2))
        return 0

    if action == "export":
        res = export_phase6_contract(base_dir=base_dir, configs=configs, guard=guard)
        print(json.dumps(res, indent=2))
        return 0

    return 2


def _print_query_human_readable(
    resp_dict: dict[str, Any],
    acoustic_ids: list[str] | None = None,
) -> None:
    if resp_dict.get("status") == "unsupported":
        print(f"[UNSUPPORTED SEED] {resp_dict['seed_recording_id']} -> {resp_dict['reason_code']}")
        print(f"Reason: {resp_dict['message']}")
        return
    meta = resp_dict.get("seed_metadata") or {}
    print(f"Seed: {resp_dict['seed_recording_id']} | {meta.get('title', 'Unknown')} ({meta.get('dataset_id')})")
    print(
        f"  Tempo={meta.get('tempo_bpm')} BPM | RMS={meta.get('rms_db_mean')} dB | "
        f"Pred V/A=({meta.get('predicted_valence')}, {meta.get('predicted_arousal')}) | "
        f"Human V/A=({meta.get('human_valence')}, {meta.get('human_arousal')}) | Tier={meta.get('reliability_tier')}"
    )
    print(f"  Latency: {resp_dict['total_execution_latency_ms']} ms | Pool={resp_dict['candidate_pool_size']} Eligible={resp_dict['eligible_candidate_count']}")
    print("Rank | ID | Title | Hybrid | Ac / Em / Tr | Cov | Boundary | Reason")
    for c in resp_dict.get("recommendations", []):
        cm = c.get("candidate_metadata") or {}
        print(
            f"  #{c['candidate_rank']:2d} | {c['candidate_recording_id']} | {str(cm.get('title', ''))[:26]} | "
            f"{c['overall_compatibility_score']:.3f} | "
            f"{c['acoustic_score']:.2f}/{c['emotional_score'] if c['emotional_score'] is not None else 'NA'}/{c['transition_score']:.2f} | "
            f"{c['reliable_feature_coverage']:.2f} | {c['boundary_provenance']} | {c['human_readable_explanation']}"
        )
    if acoustic_ids:
        hybrid_ids = [c["candidate_recording_id"] for c in resp_dict.get("recommendations", [])]
        overlap = len(set(hybrid_ids) & set(acoustic_ids))
        print(f"Acoustic-only vs Hybrid Top-K Overlap: {overlap}/{len(hybrid_ids)}")


def cmd_models(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    action = args.models_command
    if action == "inspect":
        print(json.dumps({"host_resources": guard.sample(), **inspect_models_workspace(base_dir)}, indent=2))
        return 0
    if action == "train-static":
        res = run_static_training(base_dir=base_dir, configs=configs, guard=guard)
        # Compact stdout summary without dumping huge full experiment array if terminal is tight
        compact = {k: v for k, v in res.items() if k != "experiments"}
        print(json.dumps(compact, indent=2))
        return 0
    if action == "train-dynamic":
        res = run_dynamic_training(base_dir=base_dir, configs=configs, guard=guard)
        compact = {k: v for k, v in res.items() if k != "experiments"}
        print(json.dumps(compact, indent=2))
        return 0
    if action == "evaluate":
        ev = evaluate_persisted_models(base_dir)
        ver = str((configs.get("emotion_models") or {}).get("model_suite_version", "0.6.0"))
        rep = generate_model_evaluation_report(base_dir=base_dir, model_version=ver)
        print(
            json.dumps(
                {
                    "static_selected": ev["static"]["selected_models"],
                    "dynamic_selected": (ev.get("dynamic") or {}).get("selected_models"),
                    "report": rep,
                },
                indent=2,
            )
        )
        return 0
    if action == "predict":
        res = predict_corpus_static_emotions(base_dir=base_dir, configs=configs, guard=guard)
        print(json.dumps(res, indent=2))
        return 0
    return 2


def _print_mode_query_text(resp: dict[str, Any]) -> None:
    if resp.get("status") == "unsupported":
        print(f"[UNSUPPORTED SEED] {resp['seed_recording_id']} -> {resp['reason_code']}")
        print(f"Reason: {resp['message']}")
        return
    anc = resp["anchor_state"]
    print(
        f"Mode: {resp['selected_mode'].upper()} | Anchor={anc['seed_recording_id']} "
        f"| V/A=({anc.get('predicted_valence')}, {anc.get('predicted_arousal')}) | Tier={anc.get('reliability_tier')}"
    )
    pt = resp.get("proposed_progression_target")
    if pt:
        print(
            f"Progression: dir={pt['direction']} strength={pt['strength']} "
            f"target=({pt.get('target_valence')}, {pt.get('target_arousal')}) "
            f"disp={pt['cumulative_displacement']}/{pt['max_cumulative_displacement']} saturated={pt['is_saturated']}"
        )
    print(f"Fallback={resp['fallback_status']} | Latency={resp['execution_latency_ms']} ms")
    print("Rank | ID | Title | ModeScore | Ac/Em/Anc/Tgt/Tr | AncDist | Explanation")
    for c in resp.get("ranked_candidates", []):
        cm = c.get("candidate_metadata") or {}
        em_s = f"{c['emotional_compatibility']:.2f}" if c["emotional_compatibility"] is not None else "NA"
        an_s = f"{c['anchor_compatibility']:.2f}" if c["anchor_compatibility"] is not None else "NA"
        tg_s = f"{c['progression_target_compatibility']:.2f}" if c["progression_target_compatibility"] is not None else "NA"
        ad_s = f"{c['anchor_emotional_distance']:.3f}" if c["anchor_emotional_distance"] is not None else "NA"
        print(
            f"  #{c['rank']:2d} | {c['recording_id']} | {str(cm.get('title', ''))[:24]} | "
            f"{c['mode_compatibility_score']:.3f} | "
            f"{c['acoustic_compatibility']:.2f}/{em_s}/{an_s}/{tg_s}/{c['transition_compatibility']:.2f} | "
            f"{ad_s} | {c['human_readable_explanation']}"
        )


def _print_mode_sequence_text(sim: dict[str, Any]) -> None:
    if sim.get("status") == "unsupported":
        print(f"[UNSUPPORTED SEED] {sim['seed_recording_id']} -> {sim['reason_code']}")
        return
    sm = sim["seed_metadata"]
    seq = sim["sequence"]
    print(
        f"Simulation: mode={sim['mode']} dir={sim.get('progression_direction')} "
        f"strength={sim.get('progression_strength')} | planner={seq['planner_used']} "
        f"| seed={sm['seed_recording_id']} ({sm['title']}) V/A=({sm.get('predicted_valence')}, {sm.get('predicted_arousal')}) Tier={sm.get('reliability_tier')}"
    )
    print(
        f"DiscountedScore={seq['discounted_sequence_score']:.4f} | MinStep={seq['min_step_score']:.3f} "
        f"| MinTrans={seq['min_transition_score']:.3f} | Latency={seq['planning_latency_ms']} ms"
    )
    for st in seq.get("steps", []):
        print(
            f"  Step {st['step_index']:2d} | {st['recording_id']} ({st.get('dataset_id')}) {str(st.get('title', ''))[:22]} | "
            f"score={st['mode_compatibility_score']:.3f} tr={st['transition_compatibility']:.2f} ac={st['acoustic_compatibility']:.2f} "
            f"| ancD={st.get('anchor_emotional_distance')} | tgt=({st.get('target_valence')}, {st.get('target_arousal')}) "
            f"cand=({st.get('candidate_valence')}, {st.get('candidate_arousal')}) | {st['human_readable_explanation']}"
        )


def cmd_modes(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    action = args.modes_command
    if action == "inspect":
        eval_dir = base_dir / "data" / "evaluation"
        rec_dir = base_dir / "data" / "recommendations"
        print(
            json.dumps(
                {
                    "host_resources": guard.sample(),
                    "vibe_modes_config_loaded": "vibe_modes" in configs,
                    "progression_config_loaded": "progression" in configs,
                    "sequence_config_loaded": "sequence" in configs,
                    "phase7_contract_present": (rec_dir / "phase7_recommendation_contract.json").exists(),
                    "phase8_mode_contract_present": (rec_dir / "phase8_mode_contract.json").exists(),
                    "phase7_validation_eval_present": (eval_dir / "phase7_validation_experiments.json").exists(),
                    "phase7_test_eval_present": (eval_dir / "phase7_test_evaluation.json").exists(),
                    "phase7_benchmarks_present": (eval_dir / "phase7_benchmarks.json").exists(),
                },
                indent=2,
            )
        )
        return 0

    engine = VibeModeEngine.from_base_dir(base_dir=base_dir, configs=configs)
    if action == "query":
        req = ModeRecommendationRequest(
            mode=args.mode,
            seed_recording_id=args.seed,
            progression_direction=args.direction,
            progression_strength=args.strength,
            requested_top_k=args.top_k,
            planning_horizon=args.horizon,
            planner=args.planner,
            emotion_source=args.emotion_source,
        )
        resp = engine.query(req)
        dumped = resp.model_dump()
        if args.format == "text":
            _print_mode_query_text(dumped)
        else:
            print(json.dumps(dumped, indent=2))
        return 2 if isinstance(resp, UnsupportedSeedResponse) else 0

    if action == "simulate":
        sim = engine.simulate_sequence(
            seed_recording_id=args.seed,
            mode=args.mode,
            steps=args.steps,
            progression_direction=args.direction,
            progression_strength=args.strength,
            planner=args.planner,
            emotion_source=args.emotion_source,
        )
        if args.format == "text":
            _print_mode_sequence_text(sim)
        else:
            print(json.dumps(sim, indent=2))
        return 2 if sim.get("status") == "unsupported" else 0

    if action == "compare":
        cmp_res = engine.compare_modes(
            seed_recording_id=args.seed,
            direction=args.direction or "calmer",
            strength=args.strength,
            steps=args.steps,
            planner=args.planner,
        )
        if args.format == "text" and cmp_res.get("status") == "ok":
            _print_mode_query_text(cmp_res["stay_top10"])
            print("---")
            _print_mode_query_text(cmp_res["deeper_top10"])
            print("---")
            _print_mode_sequence_text(cmp_res["stay_sequence"])
            print("---")
            _print_mode_sequence_text(cmp_res["deeper_sequence"])
        else:
            print(json.dumps(cmp_res, indent=2))
        return 2 if cmp_res.get("status") == "unsupported" else 0

    if action == "evaluate":
        ev_res = run_mode_evaluation(
            base_dir=base_dir,
            configs=configs,
            guard=guard,
            split=args.split,
            force=args.force,
        )
        charts = generate_phase7_charts(base_dir)
        print(json.dumps({"evaluation_completed": True, "charts_and_templates": charts, **{k: v for k, v in ev_res.items() if k in ("elapsed_seconds", "resource_summary")}}, indent=2))
        return 0

    if action == "benchmark":
        b_res = run_mode_benchmark(base_dir=base_dir, configs=configs, guard=guard)
        print(json.dumps(b_res, indent=2))
        return 0

    if action == "export":
        ex_res = engine.export_phase8_contract(base_dir=base_dir)
        print(json.dumps(ex_res, indent=2))
        return 0

    return 2


def cmd_recommend(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    action = args.recommend_command
    if action == "inspect":
        idx_path = base_dir / "data" / "indexes" / "candidate_index.joblib"
        pred_path = base_dir / "data" / "predictions" / "static_emotion_predictions.parquet"
        eval_path = base_dir / "data" / "evaluation" / "phase6_evaluation_summary.json"
        print(
            json.dumps(
                {
                    "host_resources": guard.sample(),
                    "candidate_index_present": idx_path.exists(),
                    "predictions_present": pred_path.exists(),
                    "evaluation_summary_present": eval_path.exists(),
                },
                indent=2,
            )
        )
        return 0

    if action == "build-index":
        repo = FeatureRepository.load(base_dir)
        res = build_and_save_candidate_index(base_dir=base_dir, repo=repo)
        print(json.dumps(res, indent=2))
        return 0

    if action == "query":
        engine = RecommendationEngine.from_base_dir(base_dir, configs)
        req = RecommendationRequest(
            seed_recording_id=args.seed,
            top_k=args.top_k,
            use_pooled_retrieval=args.pool,
            emotion_source=args.emotion_source,
            ablation_mode=args.mode,
        )
        resp = engine.query(req)
        dumped = resp.model_dump()
        ac_ids = None
        if args.compare_acoustic and isinstance(resp, type(resp)) and dumped.get("status") == "ok":
            ac_resp = engine.query(
                RecommendationRequest(seed_recording_id=args.seed, top_k=args.top_k, ablation_mode="acoustic_only")
            ).model_dump()
            ac_ids = [c["candidate_recording_id"] for c in ac_resp.get("recommendations", [])]
            dumped["acoustic_only_top_k_ids"] = ac_ids

        if args.format == "text":
            _print_query_human_readable(dumped, ac_ids)
        else:
            print(json.dumps(dumped, indent=2))
        return 2 if isinstance(resp, UnsupportedSeedResponse) else 0

    if action == "compare":
        engine = RecommendationEngine.from_base_dir(base_dir, configs)
        res = engine.compare_pair(
            seed_id=args.seed,
            candidate_id=args.candidate,
            emotion_source=args.emotion_source,
        )
        print(json.dumps(res, indent=2))
        return 0 if "forward" in res else 2

    if action == "evaluate":
        res = run_recommendation_evaluation_and_benchmark(
            base_dir=base_dir, configs=configs, guard=guard, run_eval=True, run_benchmark=False
        )
        rep = generate_recommendation_report(base_dir=base_dir)
        res["report"] = rep
        print(json.dumps(res, indent=2))
        return 0

    if action == "benchmark":
        res = run_recommendation_evaluation_and_benchmark(
            base_dir=base_dir, configs=configs, guard=guard, run_eval=False, run_benchmark=True
        )
        print(json.dumps(res, indent=2))
        return 0

    if action == "export":
        engine = RecommendationEngine.from_base_dir(base_dir, configs)
        res = engine.export_phase7_contract(base_dir=base_dir)
        print(json.dumps(res, indent=2))
        return 0

    return 2


def cmd_benchmark(
    args: argparse.Namespace,
    configs: dict[str, Any],
    base_dir: Path,
    guard: ResourceGuard,
) -> int:
    datasets = configs["datasets"].get("datasets") or {}
    if args.dataset not in datasets:
        raise KeyError(f"Unknown dataset_id '{args.dataset}'")
    ds_cfg = datasets[args.dataset]
    storage_dir = resolve_research_path(ds_cfg["local_storage_path"], base_dir=base_dir)
    adapter = get_adapter(args.dataset, ds_cfg, storage_dir)
    ok, missing = adapter.validate_source_presence()
    if not ok:
        raise FileNotFoundError(f"Missing files for benchmark '{args.dataset}': {missing}")

    workers = clamp_workers(args.workers, guard.limits)
    stats = run_incremental_preprocessing(
        adapter.iter_raw_records(limit=args.limit),
        dataset_cfg=ds_cfg,
        preprocessing_cfg=configs["preprocessing"],
        taxonomy_cfg=configs["taxonomy"],
        interim_dir=base_dir / "data" / "interim" / f"_bench_{args.dataset}",
        guard=guard,
        batch_size=min(50, args.limit),
        resume=False,
        validate_audio=True,
    )
    summary = guard.summary()
    processed_n = max(1, stats["valid_count"] + stats["rejected_count"])
    sec_per_100 = summary["elapsed_seconds"] * (100.0 / processed_n)
    projection = {
        "pilot_tracks": processed_n,
        "clamped_workers": workers,
        "benchmark_summary": summary,
        "projections": {
            "500_tracks_est_seconds": round(sec_per_100 * 5.0, 2),
            "1000_tracks_est_seconds": round(sec_per_100 * 10.0, 2),
            "recommended_safe_batch_size": 100,
        },
    }
    bench_out = base_dir / "reports" / "pilot_benchmark.json"
    bench_out.parent.mkdir(parents=True, exist_ok=True)
    bench_out.write_text(json.dumps(projection, indent=2), encoding="utf-8")
    print(json.dumps(projection, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m src.cli",
        description="VYBE Music Phase 4 Dataset Acquisition & Preprocessing CLI",
    )
    parser.add_argument(
        "--base-dir",
        default=str(RESEARCH_ROOT),
        help="Research root directory (defaults to research/)",
    )
    parser.add_argument("--log-level", default="INFO")

    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("inspect", help="Inspect configured datasets and host resources")

    acq = sub.add_parser("acquire", help="Acquire or dry-run a registered dataset")
    acq.add_argument("--dataset", required=True)
    acq.add_argument("--dry-run", action="store_true")
    acq.add_argument("--approve-large-download", action="store_true")
    acq.add_argument("--no-progress", action="store_true")

    val = sub.add_parser("validate", help="Validate local source files for a dataset")
    val.add_argument("--dataset", required=True)

    pre = sub.add_parser("preprocess", help="Normalize metadata, emotions, and audio")
    pre.add_argument("--dataset", required=True)
    pre.add_argument("--limit", type=int, default=None)
    pre.add_argument("--batch-size", type=int, default=100)
    pre.add_argument("--workers", type=int, default=1)
    pre.add_argument("--resume", action="store_true")
    pre.add_argument("--skip-audio-validation", action="store_true")

    mrg = sub.add_parser("merge", help="Merge interim datasets, deduplicate, and export Parquet")
    mrg.add_argument("--datasets", default="", help="Comma-separated dataset IDs (default: all)")

    spl = sub.add_parser("split", help="Create deterministic leakage-safe train/val/test splits")
    spl.add_argument("--seed", type=int, default=42)
    spl.add_argument("--ignore-official-split", action="store_true")
    spl.add_argument("--group-by-artist", action="store_true")

    rep = sub.add_parser("report", help="Generate EDA summary report and matplotlib charts")
    rep.add_argument("--label", default="processed_research_data")

    bench = sub.add_parser("benchmark", help="Run a bounded pilot benchmark and measure resources")
    bench.add_argument("--dataset", required=True)
    bench.add_argument("--limit", type=int, default=100)
    bench.add_argument("--workers", type=int, default=1)

    feat = sub.add_parser("features", help="Phase 5 acoustic, temporal, transition, and emotion feature commands")
    feat_sub = feat.add_subparsers(dest="features_command", required=True)
    feat_sub.add_parser("inspect", help="Inspect Phase 5 inputs, host resources, and feature tables")

    f_ext = feat_sub.add_parser("extract", help="Extract raw acoustic, temporal, transition, and emotion features")
    f_ext.add_argument("--dataset", default="", help="Comma-separated dataset IDs")
    f_ext.add_argument("--limit", type=int, default=None)
    f_ext.add_argument("--batch-size", type=int, default=50)
    f_ext.add_argument("--workers", type=int, default=1)
    f_ext.add_argument("--resume", action="store_true")
    f_ext.add_argument("--retry-failed", action="store_true")
    f_ext.add_argument("--dry-run", action="store_true")

    f_bnc = feat_sub.add_parser("benchmark", help="Run stratified real-audio extraction benchmark")
    f_bnc.add_argument("--limit", type=int, default=100)
    f_bnc.add_argument("--workers", type=int, default=1)

    feat_sub.add_parser("validate", help="Validate extracted features, alignment, and split integrity")
    feat_sub.add_parser("normalize", help="Fit training-only normalization and PCA baseline embeddings")

    f_rep = feat_sub.add_parser("report", help="Generate Phase 5 feature EDA report and charts")
    f_rep.add_argument("--label", default="phase5_extracted_features")

    feat_sub.add_parser("export", help="Export unified Phase 6 input Parquet and contract manifest")

    mod = sub.add_parser("models", help="Phase 6 static and dynamic emotion models")
    mod_sub = mod.add_subparsers(dest="models_command", required=True)
    mod_sub.add_parser("inspect", help="Inspect persisted emotion model artifacts and workspace")
    mod_sub.add_parser("train-static", help="Train, select, and test static valence/arousal models")
    mod_sub.add_parser("train-dynamic", help="Train and evaluate causal 2 Hz dynamic emotion baselines")
    mod_sub.add_parser("evaluate", help="Summarize model evaluation and generate diagnostic plots")
    mod_sub.add_parser("predict", help="Predict static emotion + OOD/uncertainty across corpus")

    rec = sub.add_parser("recommend", help="Phase 6 core hybrid recommendation engine")
    rec_sub = rec.add_subparsers(dest="recommend_command", required=True)
    rec_sub.add_parser("inspect", help="Inspect recommendation index, predictions, and evaluation state")
    rec_sub.add_parser("build-index", help="Build NearestNeighbors candidate retrieval index")
    rq = rec_sub.add_parser("query", help="Query top-K compatible recommendations for a seed recording")
    rq.add_argument("--seed", required=True)
    rq.add_argument("--top-k", type=int, default=10)
    rq.add_argument("--pool", action="store_true")
    rq.add_argument("--emotion-source", default="predicted", choices=["predicted", "oracle_human"])
    rq.add_argument("--mode", default="hybrid_confidence_aware")
    rq.add_argument("--compare-acoustic", action="store_true")
    rq.add_argument("--format", default="json", choices=["json", "text"])

    rc = rec_sub.add_parser("compare", help="Inspect forward/reverse directional compatibility between 2 tracks")
    rc.add_argument("--seed", required=True)
    rc.add_argument("--candidate", required=True)
    rc.add_argument("--emotion-source", default="predicted", choices=["predicted", "oracle_human"])

    rec_sub.add_parser("evaluate", help="Run Phase 6 retrieval, ablation, transition, and robustness evaluation")
    rec_sub.add_parser("benchmark", help="Measure cold-start and warm 100-query recommendation latency")
    rec_sub.add_parser("export", help="Export Phase 7 recommendation interface contract")

    md = sub.add_parser("modes", help="Phase 7 Stay in the Vibe and Go Deeper recommendation modes")
    md_sub = md.add_subparsers(dest="modes_command", required=True)
    md_sub.add_parser("inspect", help="Inspect Phase 7 mode configs, contracts, and evaluation artifacts")

    mq = md_sub.add_parser("query", help="Query Stay in the Vibe or Go Deeper candidates + short sequence")
    mq.add_argument("--mode", required=True, choices=["stay", "deeper"])
    mq.add_argument("--seed", required=True)
    mq.add_argument("--direction", default=None)
    mq.add_argument("--strength", default="moderate", choices=["gentle", "moderate", "strong"])
    mq.add_argument("--top-k", type=int, default=10)
    mq.add_argument("--horizon", type=int, default=3)
    mq.add_argument("--planner", default="greedy", choices=["greedy", "beam"])
    mq.add_argument("--emotion-source", default="predicted", choices=["predicted", "oracle_human"])
    mq.add_argument("--format", default="json", choices=["json", "text"])

    ms = md_sub.add_parser("simulate", help="Simulate a multi-step listening sequence for a vibe mode")
    ms.add_argument("--mode", required=True, choices=["stay", "deeper"])
    ms.add_argument("--seed", required=True)
    ms.add_argument("--direction", default=None)
    ms.add_argument("--strength", default="moderate", choices=["gentle", "moderate", "strong"])
    ms.add_argument("--steps", type=int, default=10)
    ms.add_argument("--planner", default="greedy", choices=["greedy", "beam"])
    ms.add_argument("--emotion-source", default="predicted", choices=["predicted", "oracle_human"])
    ms.add_argument("--format", default="json", choices=["json", "text"])

    mc = md_sub.add_parser("compare", help="Compare Stay in the Vibe and Go Deeper for the same seed")
    mc.add_argument("--seed", required=True)
    mc.add_argument("--direction", default="calmer")
    mc.add_argument("--strength", default="moderate", choices=["gentle", "moderate", "strong"])
    mc.add_argument("--steps", type=int, default=10)
    mc.add_argument("--planner", default="greedy", choices=["greedy", "beam"])
    mc.add_argument("--format", default="json", choices=["json", "text"])

    me = md_sub.add_parser("evaluate", help="Run Phase 7 validation, test, ablation, and dataset bias evaluation")
    me.add_argument("--split", default="both", choices=["validation", "test", "both"])
    me.add_argument("--force", action="store_true")

    md_sub.add_parser("benchmark", help="Run Phase 7 latency, sequence, and memory benchmarks")
    md_sub.add_parser("export", help="Export Phase 8 mode & session contract + human eval template")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    logger = configure_logging(args.log_level)
    base_dir = Path(args.base_dir).resolve()
    configs = load_pipeline_configs(
        datasets_path=base_dir / "configs" / "datasets.yaml",
        preprocessing_path=base_dir / "configs" / "preprocessing.yaml",
        taxonomy_path=base_dir / "configs" / "mood_taxonomy.yaml",
        features_path=base_dir / "configs" / "features.yaml",
        embeddings_path=base_dir / "configs" / "embeddings.yaml",
        emotion_models_path=base_dir / "configs" / "emotion_models.yaml",
        similarity_path=base_dir / "configs" / "similarity.yaml",
        recommendation_path=base_dir / "configs" / "recommendation.yaml",
        evaluation_path=base_dir / "configs" / "evaluation.yaml",
        vibe_modes_path=base_dir / "configs" / "vibe_modes.yaml",
        progression_path=base_dir / "configs" / "progression.yaml",
        sequence_path=base_dir / "configs" / "sequence.yaml",
        mode_evaluation_path=base_dir / "configs" / "mode_evaluation.yaml",
    )
    guard = _build_guard(configs["preprocessing"], base_dir)

    def _handle_sigint(signum: int, _frame: Any) -> None:
        logger.warning("Received signal %s; stopping cleanly without restart.", signum)
        raise KeyboardInterrupt()

    previous_handler = None
    if os.name != "nt" or hasattr(signal, "SIGINT"):
        try:
            previous_handler = signal.signal(signal.SIGINT, _handle_sigint)
        except ValueError:
            previous_handler = None

    try:
        if args.command == "inspect":
            return cmd_inspect(configs, base_dir, guard)
        if args.command == "features" and args.features_command == "inspect":
            return cmd_features(args, configs, base_dir, guard)
        if args.command == "models" and args.models_command == "inspect":
            return cmd_models(args, configs, base_dir, guard)
        if args.command == "recommend" and args.recommend_command == "inspect":
            return cmd_recommend(args, configs, base_dir, guard)
        if args.command == "modes" and args.modes_command == "inspect":
            return cmd_modes(args, configs, base_dir, guard)
        lock_file = base_dir / "data" / ".pipeline.lock"
        with PipelineLock(lock_file):
            if args.command == "modes":
                return cmd_modes(args, configs, base_dir, guard)
            if args.command == "models":
                return cmd_models(args, configs, base_dir, guard)
            if args.command == "recommend":
                return cmd_recommend(args, configs, base_dir, guard)
            if args.command == "features":
                return cmd_features(args, configs, base_dir, guard)
            if args.command == "acquire":
                return cmd_acquire(args, configs, base_dir, guard)
            if args.command == "validate":
                return cmd_validate(args, configs, base_dir, guard)
            if args.command == "preprocess":
                return cmd_preprocess(args, configs, base_dir, guard)
            if args.command == "merge":
                return cmd_merge(args, configs, base_dir, guard)
            if args.command == "split":
                return cmd_split(args, configs, base_dir, guard)
            if args.command == "report":
                return cmd_report(args, configs, base_dir, guard)
            if args.command == "benchmark":
                return cmd_benchmark(args, configs, base_dir, guard)
        parser.error(f"Unknown command: {args.command}")
        return 2
    except (ResourceLimitExceeded, ConcurrentPipelineError) as exc:
        logger.error("Hardware safety stop: %s", exc)
        return 3
    except (AcquisitionError, FileNotFoundError, KeyError, ValueError, UntrustedModelArtifactError) as exc:
        logger.error("Pipeline error: %s", exc)
        return 2
    except KeyboardInterrupt:
        logger.warning("Pipeline interrupted by user; completed batches remain preserved.")
        return 130
    finally:
        if previous_handler is not None:
            try:
                signal.signal(signal.SIGINT, previous_handler)
            except ValueError:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
