from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class EmotionalCompatibilityResult:
    score: float | None
    reliability: float
    distance: float | None
    fallback_used: bool
    reasons: list[str]


def compute_emotional_compatibility(
    *,
    seed_v: float | None,
    seed_a: float | None,
    cand_v: float | None,
    cand_a: float | None,
    seed_ood: bool,
    cand_ood: bool,
    seed_tier: str,
    cand_tier: str,
    em_cfg: dict[str, Any],
) -> EmotionalCompatibilityResult:
    """
    Bounded compatibility score from weighted valence-arousal Euclidean distance:
      d = sqrt(wv * (v1 - v2)^2 + wa * (a1 - a2)^2),  score = exp(-d / sigma).
    Never fills missing emotion targets with neutral (0.0); triggers explicit fallback.
    """
    if (
        seed_v is None
        or seed_a is None
        or cand_v is None
        or cand_a is None
        or not (np.isfinite(seed_v) and np.isfinite(seed_a) and np.isfinite(cand_v) and np.isfinite(cand_a))
    ):
        return EmotionalCompatibilityResult(
            score=None,
            reliability=0.0,
            distance=None,
            fallback_used=True,
            reasons=["emotional_prediction_unavailable"],
        )

    wv = float(em_cfg.get("valence_weight", 0.5))
    wa = float(em_cfg.get("arousal_weight", 0.5))
    sigma = float(em_cfg.get("decay_sigma", 0.75))
    ood_disc = float(em_cfg.get("ood_reliability_discount", 0.60))
    low_disc = float(em_cfg.get("low_tier_reliability_discount", 0.70))

    dist = float(np.sqrt(wv * ((seed_v - cand_v) ** 2) + wa * ((seed_a - cand_a) ** 2)))
    score = float(np.exp(-dist / max(0.1, sigma)))

    rel = 1.0
    reasons: list[str] = []
    if seed_ood or cand_ood:
        rel *= ood_disc
        reasons.append("emotion_ood_reliability_discounted")
    if seed_tier == "low" or cand_tier == "low":
        rel *= low_disc
        reasons.append("emotion_low_tier_reliability_discounted")

    return EmotionalCompatibilityResult(
        score=round(float(np.clip(score, 0.0, 1.0)), 6),
        reliability=round(float(np.clip(rel, 0.0, 1.0)), 5),
        distance=round(dist, 5),
        fallback_used=False,
        reasons=reasons,
    )
