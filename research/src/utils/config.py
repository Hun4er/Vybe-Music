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
DEFAULT_FEATURES_CONFIG = RESEARCH_ROOT / "configs" / "features.yaml"
DEFAULT_EMBEDDINGS_CONFIG = RESEARCH_ROOT / "configs" / "embeddings.yaml"
DEFAULT_EMOTION_MODELS_CONFIG = RESEARCH_ROOT / "configs" / "emotion_models.yaml"
DEFAULT_SIMILARITY_CONFIG = RESEARCH_ROOT / "configs" / "similarity.yaml"
DEFAULT_RECOMMENDATION_CONFIG = RESEARCH_ROOT / "configs" / "recommendation.yaml"
DEFAULT_EVALUATION_CONFIG = RESEARCH_ROOT / "configs" / "evaluation.yaml"
DEFAULT_VIBE_MODES_CONFIG = RESEARCH_ROOT / "configs" / "vibe_modes.yaml"
DEFAULT_PROGRESSION_CONFIG = RESEARCH_ROOT / "configs" / "progression.yaml"
DEFAULT_SEQUENCE_CONFIG = RESEARCH_ROOT / "configs" / "sequence.yaml"
DEFAULT_MODE_EVALUATION_CONFIG = RESEARCH_ROOT / "configs" / "mode_evaluation.yaml"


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
    features_path: Path | None = None,
    embeddings_path: Path | None = None,
    emotion_models_path: Path | None = None,
    similarity_path: Path | None = None,
    recommendation_path: Path | None = None,
    evaluation_path: Path | None = None,
    vibe_modes_path: Path | None = None,
    progression_path: Path | None = None,
    sequence_path: Path | None = None,
    mode_evaluation_path: Path | None = None,
) -> dict[str, Any]:
    datasets = load_yaml(datasets_path or DEFAULT_DATASETS_CONFIG)
    preprocessing = load_yaml(preprocessing_path or DEFAULT_PREPROCESSING_CONFIG)
    taxonomy = load_yaml(taxonomy_path or DEFAULT_TAXONOMY_CONFIG)
    result: dict[str, Any] = {
        "datasets": datasets,
        "preprocessing": preprocessing,
        "taxonomy": taxonomy,
    }
    optional_specs = (
        ("features", features_path or DEFAULT_FEATURES_CONFIG),
        ("embeddings", embeddings_path or DEFAULT_EMBEDDINGS_CONFIG),
        ("emotion_models", emotion_models_path or DEFAULT_EMOTION_MODELS_CONFIG),
        ("similarity", similarity_path or DEFAULT_SIMILARITY_CONFIG),
        ("recommendation", recommendation_path or DEFAULT_RECOMMENDATION_CONFIG),
        ("evaluation", evaluation_path or DEFAULT_EVALUATION_CONFIG),
        ("vibe_modes", vibe_modes_path or DEFAULT_VIBE_MODES_CONFIG),
        ("progression", progression_path or DEFAULT_PROGRESSION_CONFIG),
        ("sequence", sequence_path or DEFAULT_SEQUENCE_CONFIG),
        ("mode_evaluation", mode_evaluation_path or DEFAULT_MODE_EVALUATION_CONFIG),
    )
    for key, path in optional_specs:
        if Path(path).exists():
            result[key] = load_yaml(Path(path))
    return result


def compute_config_hash(configs: dict[str, Any]) -> str:
    serialized = json.dumps(configs, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(serialized).hexdigest()
