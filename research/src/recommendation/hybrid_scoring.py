from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class HybridScoreBreakdown:
    overall_score: float
    effective_weights: dict[str, float]
    evidence_coverage: float
    fallback_status: str


def combine_hybrid_components(
    *,
    acoustic_score: float,
    acoustic_coverage: float,
    emotional_score: float | None,
    emotional_reliability: float,
    transition_score: float,
    transition_confidence: float,
    base_weights: dict[str, float],
    ablation_mode: str = "hybrid_confidence_aware",
    min_evidence_coverage: float = 0.40,
) -> HybridScoreBreakdown:
    """
    Combine acoustic, emotional, and directional transition compatibility scores with
    reliability-aware dynamic weight renormalization and conservative low-evidence damping.
    Supports ablation modes directly for validation & robustness diagnostics.
    """
    w_ac_base = float(base_weights.get("acoustic", 0.45))
    w_em_base = float(base_weights.get("emotional", 0.40))
    w_tr_base = float(base_weights.get("transition", 0.15))

    if ablation_mode == "acoustic_only":
        return HybridScoreBreakdown(
            overall_score=round(acoustic_score, 6),
            effective_weights={"acoustic": 1.0, "emotional": 0.0, "transition": 0.0},
            evidence_coverage=round(acoustic_coverage, 5),
            fallback_status="acoustic_only_mode",
        )
    if ablation_mode == "emotion_only":
        if emotional_score is None:
            return HybridScoreBreakdown(
                overall_score=0.0,
                effective_weights={"acoustic": 0.0, "emotional": 1.0, "transition": 0.0},
                evidence_coverage=0.0,
                fallback_status="emotion_unavailable",
            )
        return HybridScoreBreakdown(
            overall_score=round(emotional_score, 6),
            effective_weights={"acoustic": 0.0, "emotional": 1.0, "transition": 0.0},
            evidence_coverage=round(emotional_reliability, 5),
            fallback_status="none",
        )
    if ablation_mode == "transition_only":
        return HybridScoreBreakdown(
            overall_score=round(transition_score, 6),
            effective_weights={"acoustic": 0.0, "emotional": 0.0, "transition": 1.0},
            evidence_coverage=round(transition_confidence, 5),
            fallback_status="transition_only_mode",
        )

    use_conf = ablation_mode != "hybrid_unweighted"
    fallback = "none"

    if ablation_mode == "acoustic_plus_emotion":
        w_tr_base = 0.0
    elif ablation_mode == "acoustic_plus_transition":
        w_em_base = 0.0

    # Active weights before renormalization
    w_ac = w_ac_base * (max(0.25, acoustic_coverage) if use_conf else 1.0)
    if emotional_score is not None and w_em_base > 0.0:
        w_em = w_em_base * (max(0.20, emotional_reliability) if use_conf else 1.0)
        em_val = emotional_score
    else:
        w_em = 0.0
        em_val = 0.0
        if w_em_base > 0.0:
            fallback = "emotion_unavailable_acoustic_fallback"

    if w_tr_base > 0.0:
        w_tr = w_tr_base * (max(0.25, transition_confidence) if use_conf else 1.0)
    else:
        w_tr = 0.0

    w_sum = w_ac + w_em + w_tr
    if w_sum <= 1e-9:
        return HybridScoreBreakdown(
            overall_score=0.0,
            effective_weights={"acoustic": 0.0, "emotional": 0.0, "transition": 0.0},
            evidence_coverage=0.0,
            fallback_status="insufficient_evidence",
        )

    eff_ac = w_ac / w_sum
    eff_em = w_em / w_sum
    eff_tr = w_tr / w_sum

    raw_blend = eff_ac * acoustic_score + eff_em * em_val + eff_tr * transition_score

    # Prevent low-coverage candidates from receiving misleadingly high compatibility scores.
    base_active_sum = max(1e-9, w_ac_base + (w_em_base if emotional_score is not None else 0.0) + w_tr_base)
    evidence_cov = min(
        1.0,
        (
            w_ac_base * acoustic_coverage
            + (w_em_base * emotional_reliability if emotional_score is not None else 0.0)
            + w_tr_base * transition_confidence
        )
        / base_active_sum,
    )
    if use_conf and acoustic_coverage < min_evidence_coverage:
        damping = 0.55 + 0.45 * (acoustic_coverage / max(1e-6, min_evidence_coverage))
        raw_blend *= damping
        fallback = "low_acoustic_feature_coverage_damped"

    return HybridScoreBreakdown(
        overall_score=round(float(max(0.0, min(1.0, raw_blend))), 6),
        effective_weights={
            "acoustic": round(eff_ac, 5),
            "emotional": round(eff_em, 5),
            "transition": round(eff_tr, 5),
        },
        evidence_coverage=round(float(evidence_cov), 5),
        fallback_status=fallback,
    )
