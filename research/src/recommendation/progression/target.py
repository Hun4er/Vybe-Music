from __future__ import annotations

from typing import Any

from src.recommendation.mode_contracts import ProgressionTargetModel, VibeAnchorModel
from src.recommendation.progression.boundary_controller import project_to_allowed_region
from src.recommendation.progression.direction import ProgressionDirectionSpec


def _resolve_step_size(strength: str, prog_cfg: dict[str, Any]) -> float:
    strengths = prog_cfg.get("strengths") or {"gentle": 0.05, "moderate": 0.10, "strong": 0.15}
    if strength not in strengths:
        raise ValueError(f"Unknown progression strength '{strength}'. Supported: {sorted(strengths.keys())}.")
    return float(strengths[strength])


def initialize_progression_target(
    *,
    anchor: VibeAnchorModel,
    direction_spec: ProgressionDirectionSpec,
    strength: str,
    prog_cfg: dict[str, Any],
    current_valence: float | None = None,
    current_arousal: float | None = None,
    custom_target_valence: float | None = None,
    custom_target_arousal: float | None = None,
) -> ProgressionTargetModel:
    """Create the initial ProgressionTargetModel from the current position & anchor."""
    step = _resolve_step_size(strength, prog_cfg)
    max_disp = float(prog_cfg.get("max_cumulative_displacement", 0.45))

    av = anchor.predicted_valence
    aa = anchor.predicted_arousal
    cv = av if current_valence is None else current_valence
    ca = aa if current_arousal is None else current_arousal

    if av is None or aa is None or cv is None or ca is None:
        return ProgressionTargetModel(
            direction=direction_spec.name,
            objective_type=direction_spec.objective_type,
            strength=strength,  # type: ignore[arg-type]
            step_size=step,
            direction_valence_unit=direction_spec.valence_unit,
            direction_arousal_unit=direction_spec.arousal_unit,
            target_valence=None,
            target_arousal=None,
            anchor_valence=av,
            anchor_arousal=aa,
            cumulative_displacement=0.0,
            max_cumulative_displacement=max_disp,
            remaining_displacement=max_disp,
            is_saturated=False,
            acoustic_novelty_target=direction_spec.acoustic_novelty_target,
            emotional_anchor_radius=direction_spec.emotional_anchor_radius,
        )

    if direction_spec.objective_type == "acoustic_exploration":
        proj = project_to_allowed_region(
            proposed_valence=cv,
            proposed_arousal=ca,
            anchor_valence=av,
            anchor_arousal=aa,
            previous_valence=None,
            previous_arousal=None,
            prog_cfg=prog_cfg,
        )
    elif direction_spec.objective_type == "custom_target" and custom_target_valence is not None and custom_target_arousal is not None:
        proj = project_to_allowed_region(
            proposed_valence=float(custom_target_valence),
            proposed_arousal=float(custom_target_arousal),
            anchor_valence=av,
            anchor_arousal=aa,
            previous_valence=None,
            previous_arousal=None,
            prog_cfg=prog_cfg,
        )
    else:
        prop_v = float(cv) + step * direction_spec.valence_unit
        prop_a = float(ca) + step * direction_spec.arousal_unit
        proj = project_to_allowed_region(
            proposed_valence=prop_v,
            proposed_arousal=prop_a,
            anchor_valence=av,
            anchor_arousal=aa,
            previous_valence=cv,
            previous_arousal=ca,
            prog_cfg=prog_cfg,
        )

    return ProgressionTargetModel(
        direction=direction_spec.name,
        objective_type=direction_spec.objective_type,
        strength=strength,  # type: ignore[arg-type]
        step_size=step,
        direction_valence_unit=direction_spec.valence_unit,
        direction_arousal_unit=direction_spec.arousal_unit,
        target_valence=proj.valence,
        target_arousal=proj.arousal,
        anchor_valence=av,
        anchor_arousal=aa,
        cumulative_displacement=proj.cumulative_displacement,
        max_cumulative_displacement=max_disp,
        remaining_displacement=proj.remaining_displacement,
        is_saturated=proj.is_saturated,
        acoustic_novelty_target=direction_spec.acoustic_novelty_target,
        emotional_anchor_radius=direction_spec.emotional_anchor_radius,
    )


def compute_next_progression_target(
    *,
    current_target: ProgressionTargetModel,
    direction_spec: ProgressionDirectionSpec,
    anchor: VibeAnchorModel,
    strength: str,
    prog_cfg: dict[str, Any],
    accepted_valence: float | None = None,
    accepted_arousal: float | None = None,
) -> ProgressionTargetModel:
    """
    Advance target ONLY when called by an explicit accepted progression event:
      T_next = project_to_allowed_region(T_current + step * direction)
    If already saturated at the boundary, stops advancing and holds the bounded target.
    """
    step = _resolve_step_size(strength, prog_cfg)
    max_disp = float(prog_cfg.get("max_cumulative_displacement", 0.45))

    if (
        anchor.predicted_valence is None
        or anchor.predicted_arousal is None
        or current_target.target_valence is None
        or current_target.target_arousal is None
    ):
        return current_target.model_copy(
            update={"direction": direction_spec.name, "strength": strength, "step_size": step}
        )

    if direction_spec.objective_type == "acoustic_exploration":
        # Maintain emotional region around anchor; acoustic target stays fixed
        return current_target.model_copy(
            update={
                "direction": direction_spec.name,
                "objective_type": direction_spec.objective_type,
                "strength": strength,
                "step_size": step,
                "is_saturated": False,
            }
        )

    if direction_spec.objective_type == "custom_target":
        return current_target.model_copy(update={"strength": strength, "step_size": step})

    if current_target.is_saturated:
        return current_target.model_copy(
            update={
                "direction": direction_spec.name,
                "strength": strength,
                "step_size": step,
            }
        )

    base_v = float(current_target.target_valence)
    base_a = float(current_target.target_arousal)
    prop_v = base_v + step * direction_spec.valence_unit
    prop_a = base_a + step * direction_spec.arousal_unit

    proj = project_to_allowed_region(
        proposed_valence=prop_v,
        proposed_arousal=prop_a,
        anchor_valence=float(anchor.predicted_valence),
        anchor_arousal=float(anchor.predicted_arousal),
        previous_valence=base_v,
        previous_arousal=base_a,
        prog_cfg=prog_cfg,
    )

    return ProgressionTargetModel(
        direction=direction_spec.name,
        objective_type=direction_spec.objective_type,
        strength=strength,  # type: ignore[arg-type]
        step_size=step,
        direction_valence_unit=direction_spec.valence_unit,
        direction_arousal_unit=direction_spec.arousal_unit,
        target_valence=proj.valence,
        target_arousal=proj.arousal,
        anchor_valence=float(anchor.predicted_valence),
        anchor_arousal=float(anchor.predicted_arousal),
        cumulative_displacement=proj.cumulative_displacement,
        max_cumulative_displacement=max_disp,
        remaining_displacement=proj.remaining_displacement,
        is_saturated=proj.is_saturated,
        acoustic_novelty_target=direction_spec.acoustic_novelty_target,
        emotional_anchor_radius=direction_spec.emotional_anchor_radius,
    )
