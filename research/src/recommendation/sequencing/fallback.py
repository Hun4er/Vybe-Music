from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class FallbackAssessment:
    level: str
    reason: str
    used_acoustic_continuity: bool
    limited_candidates: bool


def assess_mode_fallback(
    *,
    requested_top_k: int,
    returned_count: int,
    emotion_available: bool,
    emotional_reliability_ok: bool,
    acoustic_only_fallback: bool,
) -> FallbackAssessment:
    """
    Transparent 4-level fallback hierarchy:
      LEVEL_1_PREFERRED           - all mode components active & requested count satisfied
      LEVEL_2_REDUCED_CONFIDENCE  - degraded emotional/acoustic confidence handled via renormalization
      LEVEL_3_ACOUSTIC_CONTINUITY - emotional evidence insufficient; acoustic+transition continuity used
      LEVEL_4_LIMITED_CANDIDATES  - insufficient eligible candidates within safety boundaries (never random fill)
    """
    if returned_count == 0 or returned_count < requested_top_k:
        if returned_count == 0:
            reason = "No eligible candidates satisfied mode safety boundaries; refusing random fill."
        else:
            reason = f"Only {returned_count} of {requested_top_k} requested candidates satisfied mode boundaries."
        return FallbackAssessment(
            level="LEVEL_4_LIMITED_CANDIDATES",
            reason=reason,
            used_acoustic_continuity=acoustic_only_fallback,
            limited_candidates=True,
        )

    if acoustic_only_fallback or not emotion_available:
        return FallbackAssessment(
            level="LEVEL_3_ACOUSTIC_CONTINUITY",
            reason="Emotional predictions unavailable or suppressed below threshold; using acoustic+transition continuity.",
            used_acoustic_continuity=True,
            limited_candidates=False,
        )

    if not emotional_reliability_ok:
        return FallbackAssessment(
            level="LEVEL_2_REDUCED_CONFIDENCE",
            reason="Reduced emotional prediction reliability; acoustic compatibility up-weighted within confidence guards.",
            used_acoustic_continuity=False,
            limited_candidates=False,
        )

    return FallbackAssessment(
        level="LEVEL_1_PREFERRED",
        reason="All reliable mode compatibility components active within configured boundaries.",
        used_acoustic_continuity=False,
        limited_candidates=False,
    )
