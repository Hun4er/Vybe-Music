from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

import numpy as np


@dataclass(frozen=True)
class ProgressionDirectionSpec:
    name: str
    objective_type: Literal["emotional_progression", "acoustic_exploration", "custom_target"]
    valence_unit: float
    arousal_unit: float
    acoustic_novelty_target: float | None
    emotional_anchor_radius: float | None
    description: str


def resolve_progression_direction(
    direction_name: str | None,
    prog_cfg: dict[str, Any],
    *,
    default_direction: str = "acoustic_immersion",
    custom_target_valence: float | None = None,
    custom_target_arousal: float | None = None,
    current_valence: float | None = None,
    current_arousal: float | None = None,
) -> ProgressionDirectionSpec:
    """
    Resolve a progression direction into an explicit, normalized direction specification.
    Never automatically chooses negative valence as a generic default; defaults to
    `acoustic_immersion` when unspecified.
    """
    directions = prog_cfg.get("directions") or {}
    key = (direction_name or default_direction or "acoustic_immersion").strip().lower()
    if key not in directions:
        valid = ", ".join(sorted(directions.keys()))
        raise ValueError(f"Unknown progression direction '{key}'. Supported: {valid}.")

    spec = dict(directions[key])
    obj_type = str(spec.get("objective_type", "emotional_progression"))
    raw_v = float(spec.get("valence_delta", 0.0))
    raw_a = float(spec.get("arousal_delta", 0.0))

    if obj_type == "custom_target" and custom_target_valence is not None and custom_target_arousal is not None:
        if current_valence is not None and current_arousal is not None:
            raw_v = float(custom_target_valence) - float(current_valence)
            raw_a = float(custom_target_arousal) - float(current_arousal)

    norm = float(np.hypot(raw_v, raw_a))
    v_unit = round(raw_v / norm, 6) if norm > 1e-9 else 0.0
    a_unit = round(raw_a / norm, 6) if norm > 1e-9 else 0.0

    return ProgressionDirectionSpec(
        name=key,
        objective_type=obj_type,  # type: ignore[arg-type]
        valence_unit=v_unit,
        arousal_unit=a_unit,
        acoustic_novelty_target=float(spec["acoustic_novelty_target"]) if "acoustic_novelty_target" in spec else None,
        emotional_anchor_radius=float(spec["emotional_anchor_radius"]) if "emotional_anchor_radius" in spec else None,
        description=str(spec.get("description", "")),
    )
