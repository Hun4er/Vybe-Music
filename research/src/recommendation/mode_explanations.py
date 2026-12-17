from __future__ import annotations

from typing import Sequence


def build_mode_explanation(
    *,
    mode: str,
    progression_direction: str | None,
    acoustic_score: float,
    emotional_score: float | None,
    anchor_score: float | None,
    anchor_distance: float | None,
    preferred_anchor_radius: float,
    progression_target_score: float | None,
    direction_projection: float | None,
    transition_score: float,
    boundary_provenance: str,
    recent_context_score: float | None,
    diversity_contribution: float,
    artist_repeated: bool,
    drift_restoration_active: bool,
    is_saturated: bool,
    low_emotion_reliability: bool,
    acoustic_fallback_used: bool,
) -> tuple[list[str], str]:
    """
    Generate deterministic, auditable mode-specific explanations directly grounded in computed
    measurements. Never claims psychological certainty or uses generative text.
    """
    codes: list[str] = []
    phrases: list[str] = []

    if mode == "stay":
        if anchor_score is not None and anchor_distance is not None and anchor_distance <= preferred_anchor_radius:
            codes.append("MAINTAINS_ORIGINAL_VIBE")
            phrases.append(
                f"maintains the original emotional atmosphere (anchor dist {anchor_distance:.2f})"
            )
        elif drift_restoration_active and anchor_score is not None and anchor_score >= 0.65:
            codes.append("RESTORES_VIBE_ANCHOR")
            phrases.append("helps restore the original anchor without an abrupt jump")
        elif emotional_score is not None:
            codes.append("WITHIN_SELECTED_VIBE_REGION")
            phrases.append(f"remains compatible with the current vibe region ({emotional_score:.2f})")

        if acoustic_score >= 0.72:
            codes.append("COMPATIBLE_CURRENT_RECORDING")
            phrases.append(f"acoustically compatible with the current track ({acoustic_score:.2f})")
        elif diversity_contribution >= 0.70 and acoustic_score >= 0.55:
            codes.append("CONTROLLED_ACOUSTIC_VARIATION")
            phrases.append(f"introduces controlled acoustic variation ({acoustic_score:.2f})")

    else:
        if acoustic_fallback_used or low_emotion_reliability:
            codes.append("PROGRESSION_LIMITED_LOW_CONFIDENCE")
            phrases.append("progression limited due to low emotional confidence; acoustic continuity prioritized")
        elif is_saturated:
            codes.append("PROGRESSION_BOUNDARY_REACHED")
            phrases.append("progression boundary reached; maintaining compatible recordings near target")
        elif progression_direction == "acoustic_immersion":
            codes.append("ACOUSTIC_ATMOSPHERE_EXPLORATION")
            phrases.append(
                f"explores compatible acoustic atmosphere while preserving emotional region ({acoustic_score:.2f})"
            )
        elif progression_target_score is not None and progression_target_score >= 0.70:
            dir_label = progression_direction or "selected"
            codes.append("MOVES_TOWARD_PROGRESSION_TARGET")
            phrases.append(
                f"moves toward the estimated {dir_label} target (target compat {progression_target_score:.2f}; predicted score within model uncertainty)"
            )
        elif direction_projection is not None and direction_projection > 0.02:
            codes.append("ALIGNS_WITH_DIRECTION")
            phrases.append("partially advances in the selected direction while preserving compatibility")

    if transition_score >= 0.68:
        if boundary_provenance == "true_boundary_pair":
            codes.append("PRESERVES_TRUE_BOUNDARY_TRANSITION")
            phrases.append(f"preserves closing-to-opening continuity ({transition_score:.2f})")
        else:
            codes.append("PRESERVES_EXCERPT_CONTINUITY")
            phrases.append(f"preserves excerpt boundary continuity ({transition_score:.2f})")

    if recent_context_score is not None and recent_context_score >= 0.75:
        codes.append("CONSISTENT_WITH_RECENT_CONTEXT")

    if not artist_repeated and diversity_contribution >= 0.75:
        codes.append("ARTIST_REPETITION_AVOIDED")

    if not codes:
        codes.append("RELIABLE_MULTI_SIGNAL_MATCH")
        phrases.append("balanced acoustic and transition compatibility under active guardrails")

    # Preserve insertion order without duplicates
    dedup_codes = list(dict.fromkeys(codes))
    text = "; ".join(phrases).capitalize() + "."
    return dedup_codes, text


def summarize_sequence_explanation(
    *,
    mode: str,
    planner_used: str,
    steps: Sequence[object],
    is_saturated: bool,
) -> str:
    n = len(steps)
    if n == 0:
        return "No eligible sequence steps found within active boundaries."
    if mode == "stay":
        return f"{planner_used} {n}-step Stay in the Vibe sequence preserving anchor region and artist diversity."
    if is_saturated:
        return f"{planner_used} {n}-step Go Deeper sequence (progression boundary saturated; holding compatible target)."
    return f"{planner_used} {n}-step Go Deeper progression sequence with transition & diversity safeguards."
