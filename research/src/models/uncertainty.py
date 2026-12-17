from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass
class FeatureDistributionMonitor:
    """
    Lightweight training-distribution distance estimator (diagonal standardized Euclidean /
    normalized RMS z-distance) fitted exclusively on DEAM training acoustic rows to flag OOD inputs
    such as FMA genres or tracks differing markedly from the training distribution.
    """

    feature_names: list[str]
    train_mean: np.ndarray
    train_std: np.ndarray
    ood_threshold: float

    @classmethod
    def fit(
        cls,
        X_train: np.ndarray,
        feature_names: list[str],
        *,
        ood_percentile: float = 95.0,
    ) -> "FeatureDistributionMonitor":
        X = np.asarray(X_train, dtype=np.float64)
        mean = np.mean(X, axis=0)
        std = np.std(X, axis=0)
        safe_std = np.where(std < 1e-8, 1.0, std)
        z_train = (X - mean) / safe_std
        # Root-mean-square z-distance stays scale-comparable across feature dimensions.
        dists = np.sqrt(np.mean(z_train * z_train, axis=1))
        thresh = float(np.percentile(dists, ood_percentile)) if dists.size else 3.0
        return cls(
            feature_names=list(feature_names),
            train_mean=mean,
            train_std=safe_std,
            ood_threshold=round(thresh, 5),
        )

    def distance(self, X: np.ndarray) -> np.ndarray:
        arr = np.asarray(X, dtype=np.float64)
        z = (arr - self.train_mean) / self.train_std
        return np.sqrt(np.mean(z * z, axis=1))


def estimate_prediction_uncertainty(
    *,
    validation_abs_p90: float,
    validation_rmse: float,
    ood_distance: float,
    ood_threshold: float,
    quality_flags: str,
    estimated_key_confidence: float | None = None,
) -> dict[str, Any]:
    """
    Compute honest qualitative uncertainty indicators and validation-derived error margins
    without fabricating probabilistic confidence percentages.
    """
    ood_warning = bool(ood_distance > ood_threshold)
    weak_rhythm = "unreliable_rhythm_weak_percussion" in (quality_flags or "")
    extreme_amp = ("near_silent_audio" in (quality_flags or "")) or (
        "excessive_clipping" in (quality_flags or "")
    )
    low_key = estimated_key_confidence is not None and float(estimated_key_confidence) < 0.25

    severity = 0
    if ood_warning:
        severity += 2
    if weak_rhythm:
        severity += 1
    if extreme_amp:
        severity += 1
    if low_key:
        severity += 1

    # Scale half-width only conservatively using validation empirical residuals + OOD excess.
    ood_factor = 1.0 + min(1.0, max(0.0, (ood_distance - ood_threshold) / max(ood_threshold, 1e-6)) * 0.5)
    est_half_width = float(validation_abs_p90 * ood_factor)

    if severity == 0:
        tier = "high"
    elif severity == 1:
        tier = "moderate"
    else:
        tier = "low"

    reasons: list[str] = []
    if ood_warning:
        reasons.append("out_of_distribution_acoustic_profile")
    if weak_rhythm:
        reasons.append("weak_percussion_partial_features")
    if low_key:
        reasons.append("low_key_confidence")
    if extreme_amp:
        reasons.append("clipping_or_near_silent_audio")

    return {
        "reliability_tier": tier,
        "estimated_abs_error_margin": round(est_half_width, 5),
        "validation_rmse_reference": round(float(validation_rmse), 5),
        "ood_distance": round(float(ood_distance), 5),
        "ood_threshold": round(float(ood_threshold), 5),
        "ood_warning": ood_warning,
        "uncertainty_reasons": reasons,
    }
