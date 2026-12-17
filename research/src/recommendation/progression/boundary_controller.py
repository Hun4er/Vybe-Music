from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class BoundaryProjectionResult:
    valence: float
    arousal: float
    cumulative_displacement: float
    remaining_displacement: float
    is_saturated: bool
    clipped_by_space_bounds: bool
    clipped_by_radius_cap: bool


def project_to_allowed_region(
    *,
    proposed_valence: float,
    proposed_arousal: float,
    anchor_valence: float,
    anchor_arousal: float,
    previous_valence: float | None,
    previous_arousal: float | None,
    prog_cfg: dict[str, Any],
) -> BoundaryProjectionResult:
    """
    Project a proposed progression target into:
      1. Empirical valid emotional corpus region (`corpus_effective_bounds`), and
      2. Maximum cumulative displacement radius from the original anchor (`max_cumulative_displacement`).
    Prevents uncontrolled progression escalation as session length grows.
    """
    bounds = prog_cfg.get("corpus_effective_bounds") or {}
    v_min = float(bounds.get("valence_min", -0.75))
    v_max = float(bounds.get("valence_max", 0.65))
    a_min = float(bounds.get("arousal_min", -0.75))
    a_max = float(bounds.get("arousal_max", 0.60))

    max_disp = float(prog_cfg.get("max_cumulative_displacement", 0.45))
    sat_eps = float(prog_cfg.get("saturation_epsilon", 0.015))

    clipped_space = (
        proposed_valence < v_min
        or proposed_valence > v_max
        or proposed_arousal < a_min
        or proposed_arousal > a_max
    )
    v = float(np.clip(proposed_valence, v_min, v_max))
    a = float(np.clip(proposed_arousal, a_min, a_max))

    dv = v - float(anchor_valence)
    da = a - float(anchor_arousal)
    disp = float(np.hypot(dv, da))
    clipped_radius = False

    if disp > max_disp and disp > 1e-9:
        scale = max_disp / disp
        v = float(anchor_valence) + dv * scale
        a = float(anchor_arousal) + da * scale
        v = float(np.clip(v, v_min, v_max))
        a = float(np.clip(a, a_min, a_max))
        disp = float(np.hypot(v - float(anchor_valence), a - float(anchor_arousal)))
        clipped_radius = True

    remaining = max(0.0, max_disp - disp)
    step_moved = (
        float(np.hypot(v - float(previous_valence), a - float(previous_arousal)))
        if previous_valence is not None and previous_arousal is not None
        else max_disp
    )
    is_saturated = clipped_radius or (remaining <= sat_eps) or (clipped_space and step_moved < sat_eps)

    return BoundaryProjectionResult(
        valence=round(v, 5),
        arousal=round(a, 5),
        cumulative_displacement=round(disp, 5),
        remaining_displacement=round(remaining, 5),
        is_saturated=bool(is_saturated),
        clipped_by_space_bounds=bool(clipped_space),
        clipped_by_radius_cap=bool(clipped_radius),
    )
