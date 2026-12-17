from __future__ import annotations

from typing import Any

import numpy as np


def _cosine_to_unit(a: np.ndarray, b: np.ndarray) -> float:
    na = float(np.linalg.norm(a))
    nb = float(np.linalg.norm(b))
    if na < 1e-9 or nb < 1e-9:
        return 1.0 if na < 1e-9 and nb < 1e-9 else 0.0
    cos = float(np.dot(a, b) / (na * nb))
    return float(np.clip((cos + 1.0) * 0.5, 0.0, 1.0))


def _euclidean_to_unit(a: np.ndarray, b: np.ndarray, gamma: float = 0.75) -> float:
    if a.size == 0 or b.size == 0:
        return 0.0
    rms_dist = float(np.sqrt(np.mean(np.square(a - b))))
    return float(np.exp(-gamma * rms_dist))


def circular_key_compatibility(
    key_a: int,
    mode_a: int,
    key_b: int,
    mode_b: int,
) -> float:
    """
    Circular pitch-class compatibility combining circle-of-fifths angular proximity
    (7 semitones per step) and relative major/minor equivalence (+3/-3 semitones).
    Never compares linear integers |key_a - key_b| directly.
    """
    ka = int(key_a) % 12
    kb = int(key_b) % 12
    if ka == kb and int(mode_a) == int(mode_b):
        return 1.0
    # Relative major/minor pair (e.g., C major 0 <-> A minor 9)
    rel_a_to_b = (int(mode_a) == 1 and kb == (ka + 9) % 12 and int(mode_b) == 0) or (
        int(mode_a) == 0 and kb == (ka + 3) % 12 and int(mode_b) == 1
    )
    if rel_a_to_b:
        return 0.92
    # Circle of fifths positions via modular inverse (7 * pos % 12)
    pos_a = (ka * 7) % 12
    pos_b = (kb * 7) % 12
    steps = min((pos_a - pos_b) % 12, (pos_b - pos_a) % 12)
    fifth_sim = 1.0 - (steps / 6.0)
    mode_bonus = 0.05 if int(mode_a) == int(mode_b) else -0.05
    return float(np.clip(fifth_sim + mode_bonus, 0.0, 1.0))


def tempo_half_double_compatibility(bpm_a: float, bpm_b: float) -> float:
    """Tempo compatibility supporting half-time / double-time metric relationships."""
    if bpm_a <= 1.0 or bpm_b <= 1.0:
        return 0.0
    diffs = [
        abs(bpm_a - bpm_b) / max(bpm_a, bpm_b),
        abs(bpm_a - 2.0 * bpm_b) / max(bpm_a, 2.0 * bpm_b),
        abs(2.0 * bpm_a - bpm_b) / max(2.0 * bpm_a, bpm_b),
    ]
    # Direct match slightly preferred over 2x octave equivalence
    best_rel = min(diffs[0], diffs[1] + 0.04, diffs[2] + 0.04)
    return float(np.exp(-4.0 * max(0.0, best_rel)))


def compute_group_acoustic_similarity(
    *,
    seed_norm: np.ndarray,
    cand_norm: np.ndarray,
    group_indices: dict[str, np.ndarray],
    seed_chroma: np.ndarray,
    cand_chroma: np.ndarray,
    seed_tonnetz: np.ndarray,
    cand_tonnetz: np.ndarray,
    seed_key_info: tuple[int, int, float],
    cand_key_info: tuple[int, int, float],
    seed_rhythm_info: tuple[float, float, float, float],
    cand_rhythm_info: tuple[float, float, float, float],
    effective_weights: dict[str, float],
    sim_cfg: dict[str, Any],
) -> tuple[float, dict[str, float]]:
    """
    Compute balanced feature-group acoustic similarity across all 5 groups with circular
    harmonic matching and octave-aware rhythmic matching. Symmetric for any (seed, cand) pair.
    """
    ds = sim_cfg.get("distance_scaling") or {}
    gamma = float(ds.get("group_euclidean_gamma", 0.75))
    cos_w = float(ds.get("cosine_weight", 0.45))
    euc_w = float(ds.get("euclidean_weight", 0.55))

    group_scores: dict[str, float] = {}
    for grp in ("spectral_timbral", "dynamics", "temporal"):
        idx = group_indices[grp]
        va = seed_norm[idx]
        vb = cand_norm[idx]
        sc = cos_w * _cosine_to_unit(va, vb) + euc_w * _euclidean_to_unit(va, vb, gamma=gamma)
        group_scores[grp] = round(float(sc), 6)

    # Harmonic: blend chroma cosine, tonnetz similarity, and key compatibility scaled by min key confidence
    h_cw = float(ds.get("harmonic_chroma_weight", 0.55))
    h_tw = float(ds.get("harmonic_tonnetz_weight", 0.25))
    h_kw = float(ds.get("harmonic_key_weight", 0.20))
    chroma_sim = _cosine_to_unit(seed_chroma, cand_chroma)
    tonnetz_sim = _euclidean_to_unit(seed_tonnetz, cand_tonnetz, gamma=1.2)
    key_sim = circular_key_compatibility(
        seed_key_info[0], seed_key_info[1], cand_key_info[0], cand_key_info[1]
    )
    key_conf_weight = min(1.0, min(float(seed_key_info[2]), float(cand_key_info[2])) / 0.25)
    eff_kw = h_kw * key_conf_weight
    rem_hw = max(1e-9, h_cw + h_tw + eff_kw)
    harm_score = (h_cw * chroma_sim + h_tw * tonnetz_sim + eff_kw * key_sim) / rem_hw
    group_scores["harmonic"] = round(float(np.clip(harm_score, 0.0, 1.0)), 6)

    # Rhythmic: blend half/double-time tempo similarity + regularity/stability + normalized group distance
    r_tw = float(ds.get("rhythm_tempo_weight", 0.45))
    r_rw = float(ds.get("rhythm_regularity_weight", 0.30))
    r_ow = float(ds.get("rhythm_onset_weight", 0.25))
    tempo_sim = tempo_half_double_compatibility(seed_rhythm_info[0], cand_rhythm_info[0])
    reg_sim = max(0.0, 1.0 - abs(seed_rhythm_info[1] - cand_rhythm_info[1]))
    stab_sim = max(0.0, 1.0 - abs(seed_rhythm_info[3] - cand_rhythm_info[3]))
    r_idx = group_indices["rhythm"]
    onset_vec_sim = _euclidean_to_unit(seed_norm[r_idx], cand_norm[r_idx], gamma=gamma)
    rhythm_score = r_tw * tempo_sim + r_rw * (0.5 * reg_sim + 0.5 * stab_sim) + r_ow * onset_vec_sim
    group_scores["rhythm"] = round(float(np.clip(rhythm_score, 0.0, 1.0)), 6)

    weighted_sum = 0.0
    for grp, weight in effective_weights.items():
        weighted_sum += float(weight) * float(group_scores.get(grp, 0.0))

    return round(float(np.clip(weighted_sum, 0.0, 1.0)), 6), group_scores


def vectorized_acoustic_screen(
    seed_vec: np.ndarray,
    corpus_mat: np.ndarray,
    *,
    metric: str = "cosine",
) -> np.ndarray:
    """Fast vectorized similarity screen for retrieval & full_212 vs pca_32 diagnostics."""
    if metric == "euclidean":
        dists = np.sqrt(np.mean(np.square(corpus_mat - seed_vec[None, :]), axis=1))
        return np.exp(-0.75 * dists)
    s_norm = float(np.linalg.norm(seed_vec))
    c_norms = np.linalg.norm(corpus_mat, axis=1)
    denom = np.maximum(s_norm * c_norms, 1e-12)
    cos = (corpus_mat @ seed_vec) / denom
    return np.clip((cos + 1.0) * 0.5, 0.0, 1.0)
