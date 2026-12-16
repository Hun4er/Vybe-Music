from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import yaml

RESEARCH_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATASETS_CONFIG = RESEARCH_ROOT / "configs" / "datasets.yaml"
DEFAULT_PREPROCESSING_CONFIG = RESEARCH_ROOT / "configs" / "preprocessing.yaml"
DEFAULT_TAXONOMY_CONFIG = RESEARCH_ROOT / "configs" / "mood_taxonomy.yaml"


def load_yaml(path: Path) -> dict[str, Any]:
    with Path(path).open("r", encoding="utf-8") as handle:
        data = yaml.safe_load(handle) or {}
    if not isinstance(data, dict):
        raise ValueError(f"Expected mapping in YAML config {path}")
    return data


def resolve_research_path(relative_or_abs: str | Path, base_dir: Path | None = None) -> Path:
    root = base_dir or RESEARCH_ROOT
    candidate = Path(relative_or_abs)
    return candidate if candidate.is_absolute() else (root / candidate).resolve()


def load_pipeline_configs(
    datasets_path: Path | None = None,
    preprocessing_path: Path | None = None,
    taxonomy_path: Path | None = None,
) -> dict[str, Any]:
    datasets = load_yaml(datasets_path or DEFAULT_DATASETS_CONFIG)
    preprocessing = load_yaml(preprocessing_path or DEFAULT_PREPROCESSING_CONFIG)
    taxonomy = load_yaml(taxonomy_path or DEFAULT_TAXONOMY_CONFIG)
    return {
        "datasets": datasets,
        "preprocessing": preprocessing,
        "taxonomy": taxonomy,
    }


def compute_config_hash(configs: dict[str, Any]) -> str:
    serialized = json.dumps(configs, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(serialized).hexdigest()
