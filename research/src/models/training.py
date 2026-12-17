from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from src.models.emotion_dynamic import train_and_evaluate_dynamic_emotion_models
from src.models.emotion_static import train_and_select_static_emotion_models
from src.utils.resources import ResourceGuard


def inspect_models_workspace(base_dir: Path) -> dict[str, Any]:
    root = Path(base_dir)
    manifests_dir = root / "models" / "manifests"
    eval_dir = root / "data" / "evaluation"
    pred_path = root / "data" / "predictions" / "static_emotion_predictions.parquet"
    manifests = sorted(p.name for p in manifests_dir.glob("*.json")) if manifests_dir.exists() else []
    return {
        "manifests_present": manifests,
        "static_eval_present": (eval_dir / "static_emotion_evaluation.json").exists(),
        "dynamic_eval_present": (eval_dir / "dynamic_emotion_evaluation.json").exists(),
        "static_predictions_present": pred_path.exists(),
    }


def evaluate_persisted_models(base_dir: Path) -> dict[str, Any]:
    eval_dir = Path(base_dir) / "data" / "evaluation"
    s_path = eval_dir / "static_emotion_evaluation.json"
    d_path = eval_dir / "dynamic_emotion_evaluation.json"
    if not s_path.exists():
        raise FileNotFoundError("Missing static_emotion_evaluation.json. Run models train-static first.")
    out: dict[str, Any] = {
        "static": json.loads(s_path.read_text(encoding="utf-8")),
    }
    if d_path.exists():
        out["dynamic"] = json.loads(d_path.read_text(encoding="utf-8"))
    return out


def run_static_training(
    *, base_dir: Path, configs: dict[str, Any], guard: ResourceGuard
) -> dict[str, Any]:
    return train_and_select_static_emotion_models(base_dir=base_dir, configs=configs, guard=guard)


def run_dynamic_training(
    *, base_dir: Path, configs: dict[str, Any], guard: ResourceGuard
) -> dict[str, Any]:
    return train_and_evaluate_dynamic_emotion_models(base_dir=base_dir, configs=configs, guard=guard)
