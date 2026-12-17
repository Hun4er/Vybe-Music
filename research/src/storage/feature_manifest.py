from __future__ import annotations

import hashlib
import json
import os
import platform
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.preprocessing.audio import compute_audio_sha256


def _collect_feature_dependencies() -> dict[str, str]:
    deps: dict[str, str] = {"python": platform.python_version()}
    for mod in (
        "numpy",
        "pandas",
        "pyarrow",
        "scipy",
        "soundfile",
        "librosa",
        "numba",
        "soxr",
        "scikit-learn",
        "psutil",
        "pydantic",
        "joblib",
    ):
        try:
            pkg = __import__(mod.replace("-", "_"))
            deps[mod] = str(getattr(pkg, "__version__", "unknown"))
        except ImportError:
            pass
    return deps


def write_feature_run_manifest(
    *,
    manifests_dir: Path,
    command: str,
    feature_schema_version: str,
    pipeline_version: str,
    config_hash: str,
    processed_count: int,
    rejected_count: int,
    output_files: list[Path],
    resource_summary: dict[str, Any],
    seed: int = 42,
    extra: dict[str, Any] | None = None,
) -> Path:
    manifests_dir.mkdir(parents=True, exist_ok=True)
    output_checksums = {
        p.name: compute_audio_sha256(p) for p in output_files if p.exists() and p.is_file()
    }
    payload: dict[str, Any] = {
        "run_id": f"{command}-{uuid.uuid4().hex[:10]}",
        "command": command,
        "feature_schema_version": feature_schema_version,
        "extraction_pipeline_version": pipeline_version,
        "configuration_hash": config_hash,
        "seed": seed,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "dependencies": _collect_feature_dependencies(),
        "processed_recording_count": int(processed_count),
        "rejected_recording_count": int(rejected_count),
        "output_checksums": output_checksums,
        "resource_summary": resource_summary,
    }
    if extra:
        payload.update(extra)

    out_path = manifests_dir / f"latest_{command}_manifest.json"
    tmp = out_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)
    return out_path


def write_phase6_contract_manifest(
    *,
    manifests_dir: Path,
    unified_parquet: Path,
    feature_schema_version: str,
    pipeline_version: str,
    config_hash: str,
    norm_params_path: Path,
    pca_params_path: Path,
    total_rows: int,
    complete_real_music_rows: int,
    partial_rows: int,
    synthetic_test_rows: int,
    capability_counts: dict[str, int],
) -> Path:
    manifests_dir.mkdir(parents=True, exist_ok=True)
    norm_hash = (
        hashlib.sha256(norm_params_path.read_bytes()).hexdigest()
        if norm_params_path.exists()
        else None
    )
    pca_hash = (
        hashlib.sha256(pca_params_path.read_bytes()).hexdigest()
        if pca_params_path.exists()
        else None
    )
    payload = {
        "contract_version": "1.0.0",
        "feature_schema_version": feature_schema_version,
        "extraction_pipeline_version": pipeline_version,
        "configuration_hash": config_hash,
        "unified_parquet_path": str(unified_parquet),
        "unified_parquet_sha256": compute_audio_sha256(unified_parquet)
        if unified_parquet.exists()
        else None,
        "normalization_params_sha256": norm_hash,
        "baseline_pca_params_sha256": pca_hash,
        "counts": {
            "total_unified_rows": total_rows,
            "complete_real_music_rows": complete_real_music_rows,
            "partial_or_unreliable_rows": partial_rows,
            "synthetic_test_rows": synthetic_test_rows,
        },
        "phase6_capabilities": capability_counts,
        "neural_embeddings": {
            "status": "deferred_pending_approval",
            "active_baseline": "engineered_pca_v1",
            "is_pretrained_neural": False,
        },
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    out_path = manifests_dir / "phase6_feature_input_contract.json"
    tmp = out_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)
    return out_path
