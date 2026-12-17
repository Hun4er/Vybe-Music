from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ConfidenceAssessment:
    active_groups: list[str]
    suppressed_groups: list[str]
    effective_group_weights: dict[str, float]
    group_reliabilities: dict[str, float]
    reliable_feature_coverage: float
    quality_warnings: list[str]
    meets_min_coverage: bool


def assess_pairwise_feature_confidence(
    *,
    seed_flags: str,
    cand_flags: str,
    seed_key_conf: float,
    cand_key_conf: float,
    base_group_weights: dict[str, float],
    conf_cfg: dict[str, Any],
) -> ConfidenceAssessment:
    """
    Compute feature-group reliability and renormalized active weights using individual
    feature uncertainty (not solely `valid` vs `partial` coarse status).
    """
    key_thresh = float(conf_cfg.get("key_conf_min_threshold", 0.25))
    weak_rhythm_factor = float(conf_cfg.get("weak_percussion_rhythm_factor", 0.20))
    amp_factor = float(conf_cfg.get("clipping_or_silence_dynamics_factor", 0.50))
    min_coverage = float(conf_cfg.get("min_reliable_coverage", 0.40))

    warnings: list[str] = []
    reliabilities: dict[str, float] = {
        "spectral_timbral": 1.0,
        "dynamics": 1.0,
        "harmonic": 1.0,
        "rhythm": 1.0,
        "temporal": 1.0,
    }

    combined_flags = f"{seed_flags}|{cand_flags}"
    if "unreliable_rhythm_weak_percussion" in combined_flags:
        reliabilities["rhythm"] = weak_rhythm_factor
        warnings.append("rhythm_confidence_reduced_weak_percussion")

    if "near_silent_audio" in combined_flags or "excessive_clipping" in combined_flags:
        reliabilities["dynamics"] = amp_factor
        reliabilities["temporal"] = min(reliabilities["temporal"], 0.75)
        warnings.append("dynamics_confidence_reduced_clipping_or_silence")

    if min(float(seed_key_conf), float(cand_key_conf)) < key_thresh:
        # Chroma & tonnetz remain informative, while estimated discrete key component is discounted.
        reliabilities["harmonic"] = 0.75
        warnings.append("harmonic_key_confidence_below_threshold")

    raw_weighted: dict[str, float] = {}
    active: list[str] = []
    suppressed: list[str] = []

    for grp, base_w in base_group_weights.items():
        rel = float(reliabilities.get(grp, 1.0))
        eff = float(base_w) * rel
        raw_weighted[grp] = eff
        if rel < 0.5:
            suppressed.append(grp)
        else:
            active.append(grp)

    total_base = sum(float(v) for v in base_group_weights.values()) or 1.0
    total_eff = sum(raw_weighted.values())
    reliable_coverage = float(total_eff / total_base)

    if total_eff > 1e-9:
        norm_weights = {grp: round(val / total_eff, 6) for grp, val in raw_weighted.items()}
    else:
        norm_weights = {grp: 0.0 for grp in base_group_weights}

    return ConfidenceAssessment(
        active_groups=active,
        suppressed_groups=suppressed,
        effective_group_weights=norm_weights,
        group_reliabilities=reliabilities,
        reliable_feature_coverage=round(reliable_coverage, 5),
        quality_warnings=warnings,
        meets_min_coverage=(reliable_coverage >= min_coverage),
    )
