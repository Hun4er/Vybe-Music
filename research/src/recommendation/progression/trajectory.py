from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class DirectionAlignmentResult:
    projection_onto_direction: float | None
    perpendicular_deviation: float | None
    target_distance: float | None
    target_compatibility: float | None
    step_emotional_distance: float | None
    step_projection: float | None
    direction_aligned: bool


def compute_direction_alignment(
    *,
    anchor_v: float | None,
    anchor_a: float | None,
    current_v: float | None,
    current_a: float | None,
    target_v: float | None,
    target_a: float | None,
    cand_v: float | None,
    cand_a: float | None,
    dir_v_unit: float,
    dir_a_unit: float,
    target_decay_sigma: float = 0.45,
) -> DirectionAlignmentResult:
    """
    Measure candidate alignment with an explicit bounded progression trajectory:
      - projection of (candidate - anchor) onto unit progression direction
      - perpendicular deviation from the progression ray
      - Euclidean distance to T_next and bounded compatibility exp(-d / sigma)
      - consecutive-step emotional distance from current recording
    """
    if cand_v is None or cand_a is None or not (np.isfinite(cand_v) and np.isfinite(cand_a)):
        return DirectionAlignmentResult(
            projection_onto_direction=None,
            perpendicular_deviation=None,
            target_distance=None,
            target_compatibility=None,
            step_emotional_distance=None,
            step_projection=None,
            direction_aligned=False,
        )

    step_dist: float | None = None
    step_proj: float | None = None
    if current_v is not None and current_a is not None and np.isfinite(current_v) and np.isfinite(current_a):
        sdv = float(cand_v) - float(current_v)
        sda = float(cand_a) - float(current_a)
        step_dist = round(float(np.hypot(sdv, sda)), 5)
        step_proj = round(float(sdv * dir_v_unit + sda * dir_a_unit), 5)

    proj_anchor: float | None = None
    perp_dev: float | None = None
    if anchor_v is not None and anchor_a is not None and np.isfinite(anchor_v) and np.isfinite(anchor_a):
        adv = float(cand_v) - float(anchor_v)
        ada = float(cand_a) - float(anchor_a)
        has_dir = (dir_v_unit * dir_v_unit + dir_a_unit * dir_a_unit) > 1e-9
        if has_dir:
            proj = float(adv * dir_v_unit + ada * dir_a_unit)
            perp = float(abs(adv * dir_a_unit - ada * dir_v_unit))
            proj_anchor = round(proj, 5)
            perp_dev = round(perp, 5)
        else:
            proj_anchor = 0.0
            perp_dev = round(float(np.hypot(adv, ada)), 5)

    target_dist: float | None = None
    target_compat: float | None = None
    if target_v is not None and target_a is not None and np.isfinite(target_v) and np.isfinite(target_a):
        td = float(np.hypot(float(cand_v) - float(target_v), float(cand_a) - float(target_a)))
        target_dist = round(td, 5)
        sigma = max(0.10, float(target_decay_sigma))
        target_compat = round(float(np.clip(np.exp(-td / sigma), 0.0, 1.0)), 6)

    aligned = bool(
        target_compat is not None
        and ((step_proj is not None and step_proj >= -0.05) or (target_dist is not None and target_dist <= 0.30))
    )

    return DirectionAlignmentResult(
        projection_onto_direction=proj_anchor,
        perpendicular_deviation=perp_dev,
        target_distance=target_dist,
        target_compatibility=target_compat,
        step_emotional_distance=step_dist,
        step_projection=step_proj,
        direction_aligned=aligned,
    )


def compute_direction_alignment_vectorized(
    *,
    anchor_v: float | None,
    anchor_a: float | None,
    current_v: float | None,
    current_a: float | None,
    target_v: float | None,
    target_a: float | None,
    cand_v: np.ndarray,
    cand_a: np.ndarray,
    cand_valid: np.ndarray,
    dir_v_unit: float,
    dir_a_unit: float,
    target_decay_sigma: float = 0.45,
) -> dict[str, np.ndarray]:
    n = cand_v.size
    cv = np.nan_to_num(cand_v, 0.0)
    ca = np.nan_to_num(cand_a, 0.0)

    if current_v is not None and current_a is not None and np.isfinite(current_v) and np.isfinite(current_a):
        sdv = cv - float(current_v)
        sda = ca - float(current_a)
        step_dist = np.where(cand_valid, np.hypot(sdv, sda), np.nan)
        step_proj = np.where(cand_valid, sdv * dir_v_unit + sda * dir_a_unit, np.nan)
    else:
        step_dist = np.full(n, np.nan, dtype=np.float64)
        step_proj = np.full(n, np.nan, dtype=np.float64)

    has_dir = (dir_v_unit * dir_v_unit + dir_a_unit * dir_a_unit) > 1e-9
    if anchor_v is not None and anchor_a is not None and np.isfinite(anchor_v) and np.isfinite(anchor_a):
        adv = cv - float(anchor_v)
        ada = ca - float(anchor_a)
        if has_dir:
            proj_anchor = np.where(cand_valid, adv * dir_v_unit + ada * dir_a_unit, np.nan)
            perp_dev = np.where(cand_valid, np.abs(adv * dir_a_unit - ada * dir_v_unit), np.nan)
        else:
            proj_anchor = np.where(cand_valid, 0.0, np.nan)
            perp_dev = np.where(cand_valid, np.hypot(adv, ada), np.nan)
    else:
        proj_anchor = np.full(n, np.nan, dtype=np.float64)
        perp_dev = np.full(n, np.nan, dtype=np.float64)

    if target_v is not None and target_a is not None and np.isfinite(target_v) and np.isfinite(target_a):
        td = np.hypot(cv - float(target_v), ca - float(target_a))
        sigma = max(0.10, float(target_decay_sigma))
        target_dist = np.where(cand_valid, td, np.nan)
        target_compat = np.where(cand_valid, np.clip(np.exp(-td / sigma), 0.0, 1.0), np.nan)
    else:
        target_dist = np.full(n, np.nan, dtype=np.float64)
        target_compat = np.full(n, np.nan, dtype=np.float64)

    return {
        "step_distance": step_dist,
        "step_projection": step_proj,
        "projection_onto_direction": proj_anchor,
        "perpendicular_deviation": perp_dev,
        "target_distance": target_dist,
        "target_compatibility": target_compat,
    }
