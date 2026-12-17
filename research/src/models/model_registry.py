from __future__ import annotations

import hashlib
import json
import os
import platform
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib


class UntrustedModelArtifactError(SecurityError if hasattr(__builtins__, "SecurityError") else ValueError):
    """Raised when attempting to load an artifact outside local models/ or with checksum mismatch."""


def compute_file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def collect_ml_dependencies() -> dict[str, str]:
    deps = {"python": platform.python_version()}
    for mod in ("numpy", "scipy", "pandas", "pyarrow", "scikit-learn", "joblib", "psutil"):
        try:
            pkg = __import__(mod.replace("-", "_"))
            deps[mod] = str(getattr(pkg, "__version__", "unknown"))
        except ImportError:
            pass
    return deps


def save_model_artifact(
    *,
    base_dir: Path,
    model_id: str,
    model_version: str,
    target_name: str,
    model_type: str,
    bundle: dict[str, Any],
    manifest_fields: dict[str, Any],
    subdir: str = "emotion",
) -> tuple[Path, Path]:
    """
    Atomically persist a local Joblib model bundle and JSON manifest with SHA-256 checksum
    so compatibility and provenance can be audited before inference.
    """
    models_root = (Path(base_dir) / "models").resolve()
    artifact_dir = models_root / subdir
    manifests_dir = models_root / "manifests"
    artifact_dir.mkdir(parents=True, exist_ok=True)
    manifests_dir.mkdir(parents=True, exist_ok=True)

    artifact_path = artifact_dir / f"{model_id}_{target_name}_{model_version}.joblib"
    tmp_art = artifact_path.with_suffix(".joblib.tmp")
    joblib.dump(bundle, tmp_art, compress=3)
    os.replace(tmp_art, artifact_path)

    artifact_sha256 = compute_file_sha256(artifact_path)
    manifest = {
        "model_id": model_id,
        "model_version": model_version,
        "target_name": target_name,
        "model_type": model_type,
        "artifact_relative_path": str(artifact_path.relative_to(Path(base_dir).resolve())),
        "artifact_sha256": artifact_sha256,
        "artifact_size_bytes": artifact_path.stat().st_size,
        "dependencies": collect_ml_dependencies(),
        "saved_at_utc": datetime.now(timezone.utc).isoformat(),
        **manifest_fields,
    }
    manifest_path = manifests_dir / f"{model_id}_{target_name}_{model_version}_manifest.json"
    tmp_man = manifest_path.with_suffix(".json.tmp")
    tmp_man.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    os.replace(tmp_man, manifest_path)
    return artifact_path, manifest_path


def load_trusted_model_artifact(
    *,
    base_dir: Path,
    manifest_path: Path,
    expected_feature_schema_version: str | None = None,
    expected_feature_order: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Load a Joblib model bundle ONLY if located strictly under <base_dir>/models,
    matching the recorded SHA-256 checksum and optional feature schema compatibility checks.
    """
    base_resolved = Path(base_dir).resolve()
    models_root = (base_resolved / "models").resolve()
    m_path = Path(manifest_path).resolve()
    if not m_path.is_relative_to(models_root) or not m_path.exists():
        raise UntrustedModelArtifactError(f"Manifest path not inside trusted models dir: {m_path}")

    manifest = json.loads(m_path.read_text(encoding="utf-8"))
    art_path = (base_resolved / manifest["artifact_relative_path"]).resolve()
    if not art_path.is_relative_to(models_root) or not art_path.exists():
        raise UntrustedModelArtifactError(f"Artifact path escapes trusted models dir or missing: {art_path}")

    actual_sha = compute_file_sha256(art_path)
    if actual_sha != manifest.get("artifact_sha256"):
        raise UntrustedModelArtifactError(
            f"Checksum mismatch for {art_path.name}: expected {manifest.get('artifact_sha256')[:12]}, got {actual_sha[:12]}"
        )

    if expected_feature_schema_version and manifest.get("feature_schema_version") != expected_feature_schema_version:
        raise ValueError(
            f"Feature schema mismatch: expected {expected_feature_schema_version}, got {manifest.get('feature_schema_version')}"
        )

    if expected_feature_order is not None and manifest.get("feature_column_order") != expected_feature_order:
        raise ValueError("Feature column order in model manifest does not match runtime features.")

    bundle = joblib.load(art_path)
    if not isinstance(bundle, dict):
        raise ValueError(f"Invalid model bundle container in {art_path.name}")
    return bundle, manifest
