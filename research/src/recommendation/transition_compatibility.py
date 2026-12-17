from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from src.recommendation.acoustic_similarity import _cosine_to_unit, _euclidean_to_unit, tempo_half_double_compatibility


@dataclass(frozen=True)
class TransitionCompatibilityResult:
    score: float
    confidence: float
    boundary_provenance: str
    components: dict[str, float]


def compute_directional_transition_compatibility(
    *,
    seed_closing_vec: np.ndarray,
    cand_opening_vec: np.ndarray,
    seed_closing_tempo: float,
    cand_opening_tempo: float,
    seed_closing_silence: float,
    cand_opening_silence: float,
    seed_closing_emo: np.ndarray,
    cand_opening_emo: np.ndarray,
    seed_boundary_status: str,
    cand_boundary_status: str,
    trans_cfg: dict[str, Any],
) -> TransitionCompatibilityResult:
    """
    Directional transition compatibility comparing SEED's closing segment to CANDIDATE's opening segment.
    Order is asymmetric (track A -> B differs from B -> A) and carries boundary provenance honesty.
    """
    # Slice indices in opening/closing vector (len 25):
    # [0]=rms_db_mean, [1]=rms_db_std, [2]=centroid_mean, [3]=flatness_mean, [4]=onset_density,
    # [5:13]=mfcc_1..8, [13:25]=chroma_1..12
    e_sim = _euclidean_to_unit(seed_closing_vec[:2], cand_opening_vec[:2], gamma=0.75)
    sil_pen = max(0.0, 1.0 - 0.5 * (abs(seed_closing_silence - cand_opening_silence) + 0.5 * max(0.0, cand_opening_silence - 0.5)))
    energy_score = 0.75 * e_sim + 0.25 * sil_pen

    spectral_score = _euclidean_to_unit(seed_closing_vec[2:4], cand_opening_vec[2:4], gamma=0.75)
    timbre_score = 0.5 * _cosine_to_unit(seed_closing_vec[5:13], cand_opening_vec[5:13]) + 0.5 * _euclidean_to_unit(
        seed_closing_vec[5:13], cand_opening_vec[5:13], gamma=0.75
    )
    harmonic_score = _cosine_to_unit(seed_closing_vec[13:25], cand_opening_vec[13:25])

    tempo_sim = tempo_half_double_compatibility(seed_closing_tempo, cand_opening_tempo)
    onset_sim = _euclidean_to_unit(seed_closing_vec[4:5], cand_opening_vec[4:5], gamma=0.75)
    rhythm_score = 0.65 * tempo_sim + 0.35 * onset_sim

    if np.all(np.isfinite(seed_closing_emo)) and np.all(np.isfinite(cand_opening_emo)):
        d_emo = float(np.linalg.norm(seed_closing_emo - cand_opening_emo))
        emo_ep_score = float(np.exp(-d_emo / 0.75))
        has_ep = True
    else:
        emo_ep_score = 0.0
        has_ep = False

    w_e = float(trans_cfg.get("energy_weight", 0.25))
    w_s = float(trans_cfg.get("spectral_weight", 0.20))
    w_t = float(trans_cfg.get("timbre_weight", 0.25))
    w_h = float(trans_cfg.get("harmonic_weight", 0.15))
    w_r = float(trans_cfg.get("rhythm_weight", 0.10))
    w_em = float(trans_cfg.get("emotion_endpoint_weight", 0.05)) if has_ep else 0.0

    w_tot = max(1e-9, w_e + w_s + w_t + w_h + w_r + w_em)
    score = (
        w_e * energy_score
        + w_s * spectral_score
        + w_t * timbre_score
        + w_h * harmonic_score
        + w_r * rhythm_score
        + w_em * emo_ep_score
    ) / w_tot

    true_conf = float(trans_cfg.get("true_boundary_confidence", 0.95))
    exc_cap = float(trans_cfg.get("excerpt_confidence_cap", 0.35))
    syn_cap = float(trans_cfg.get("synthetic_confidence_cap", 0.20))

    if seed_boundary_status == "true_boundary" and cand_boundary_status == "true_boundary":
        provenance = "true_boundary_pair"
        conf = true_conf
    elif "synthetic_test" in (seed_boundary_status, cand_boundary_status):
        provenance = "synthetic_boundary_pair"
        conf = syn_cap
    elif seed_boundary_status == "true_boundary" or cand_boundary_status == "true_boundary":
        provenance = "mixed_boundary_pair"
        conf = round(0.5 * (true_conf + exc_cap), 3)
    else:
        provenance = "excerpt_boundary_pair"
        conf = exc_cap

    return TransitionCompatibilityResult(
        score=round(float(np.clip(score, 0.0, 1.0)), 6),
        confidence=round(float(conf), 4),
        boundary_provenance=provenance,
        components={
            "energy": round(float(energy_score), 5),
            "spectral": round(float(spectral_score), 5),
            "timbre": round(float(timbre_score), 5),
            "harmonic": round(float(harmonic_score), 5),
            "rhythm": round(float(rhythm_score), 5),
        },
    )
