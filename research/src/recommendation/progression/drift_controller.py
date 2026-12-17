from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class DriftDiagnostics:
    current_anchor_emotional_distance: float | None
    recent_mean_anchor_distance: float | None
    current_acoustic_drift_from_anchor: float | None
    drift_regime: str
    effective_anchor_weight: float
    effective_current_emotion_weight: float
    anchor_weight_boost_applied: float
    drift_restoration_active: bool


def assess_drift_and_adjust_weights(
    *,
    anchor_v: float | None,
    anchor_a: float | None,
    current_v: float | None,
    current_a: float | None,
    recent_emotional_centroid: dict[str, float] | None,
    anchor_pca: np.ndarray,
    current_pca: np.ndarray,
    base_weights: dict[str, float],
    drift_cfg: dict[str, Any],
) -> DriftDiagnostics:
    """
    Monitor cumulative emotional & acoustic drift relative to the original anchor.
    When cumulative drift enters the soft/hard trigger zones, shift weight from
    current-emotion toward anchor-emotion while keeping transition constraints active
    so Stay in the Vibe smoothly restores the listener's vibe without abrupt jumps.
    """
    soft_trigger = float(drift_cfg.get("soft_drift_trigger", 0.22))
    hard_trigger = float(drift_cfg.get("hard_drift_trigger", 0.32))
    max_boost = float(drift_cfg.get("max_anchor_weight_boost", 0.20))

    cur_dist: float | None = None
    if (
        anchor_v is not None
        and anchor_a is not None
        and current_v is not None
        and current_a is not None
        and np.isfinite(anchor_v)
        and np.isfinite(anchor_a)
        and np.isfinite(current_v)
        and np.isfinite(current_a)
    ):
        cur_dist = round(float(np.hypot(float(current_v) - float(anchor_v), float(current_a) - float(anchor_a))), 5)

    recent_dist: float | None = None
    if (
        recent_emotional_centroid is not None
        and anchor_v is not None
        and anchor_a is not None
        and "valence" in recent_emotional_centroid
        and "arousal" in recent_emotional_centroid
    ):
        recent_dist = round(
            float(
                np.hypot(
                    float(recent_emotional_centroid["valence"]) - float(anchor_v),
                    float(recent_emotional_centroid["arousal"]) - float(anchor_a),
                )
            ),
            5,
        )

    # Cosine distance in PCA-32 space as bounded acoustic drift proxy
    na = float(np.linalg.norm(anchor_pca))
    nb = float(np.linalg.norm(current_pca))
    if na > 1e-9 and nb > 1e-9:
        cos = float(np.clip(np.dot(anchor_pca, current_pca) / (na * nb), -1.0, 1.0))
        ac_drift = round(float(0.5 * (1.0 - cos)), 5)
    else:
        ac_drift = 0.0

    w_anchor = float(base_weights.get("anchor_emotion", 0.30))
    w_curr_emo = float(base_weights.get("current_emotion", 0.20))

    signal = max(cur_dist or 0.0, recent_dist or 0.0)
    if cur_dist is None and recent_dist is None:
        regime = "emotion_unavailable"
        boost = 0.0
        restoration = False
    elif signal >= hard_trigger:
        regime = "hard_restoration"
        boost = max_boost
        restoration = True
    elif signal > soft_trigger:
        span = max(1e-6, hard_trigger - soft_trigger)
        frac = min(1.0, (signal - soft_trigger) / span)
        regime = "soft_correction"
        boost = round(max_boost * frac, 5)
        restoration = True
    else:
        regime = "within_anchor_region"
        boost = 0.0
        restoration = False

    # Shift weight primarily from current_emotion (and partially acoustic if boost > curr_emo)
    eff_curr_emo = max(0.05, w_curr_emo - boost * 0.75)
    eff_anchor = w_anchor + boost

    return DriftDiagnostics(
        current_anchor_emotional_distance=cur_dist,
        recent_mean_anchor_distance=recent_dist,
        current_acoustic_drift_from_anchor=ac_drift,
        drift_regime=regime,
        effective_anchor_weight=round(eff_anchor, 5),
        effective_current_emotion_weight=round(eff_curr_emo, 5),
        anchor_weight_boost_applied=round(boost, 5),
        drift_restoration_active=restoration,
    )
