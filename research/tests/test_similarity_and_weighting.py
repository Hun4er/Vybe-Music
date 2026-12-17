from __future__ import annotations

import numpy as np

from src.recommendation.acoustic_similarity import (
    circular_key_compatibility,
    compute_group_acoustic_similarity,
    tempo_half_double_compatibility,
)
from src.recommendation.confidence_weighting import assess_pairwise_feature_confidence
from src.recommendation.emotional_similarity import compute_emotional_compatibility
from src.recommendation.hybrid_scoring import combine_hybrid_components
from src.recommendation.transition_compatibility import compute_directional_transition_compatibility


def test_circular_key_octave_tempo_and_group_acoustic_symmetry() -> None:
    # C major (0,1) vs A minor relative minor (9,0) > unrelated F# major (6,1)
    assert circular_key_compatibility(0, 1, 9, 0) > 0.90
    # C (0) & G (7) are fifth-adjacent (1 step on circle of fifths), much closer than linear distance |0-7|=7
    assert circular_key_compatibility(0, 1, 7, 1) > circular_key_compatibility(0, 1, 6, 1)
    # C (0) vs B (11) is 5 steps on circle vs C (0) vs F# (6) 6 steps (no wraparound cliff)
    assert circular_key_compatibility(0, 1, 11, 1) > circular_key_compatibility(0, 1, 6, 1)

    # 120 BPM vs 60 BPM half-time beats 120 BPM vs 95 BPM
    assert tempo_half_double_compatibility(120.0, 60.0) > tempo_half_double_compatibility(120.0, 95.0)
    assert tempo_half_double_compatibility(0.0, 120.0) == 0.0

    group_idx = {
        "spectral_timbral": np.array([0, 1]),
        "dynamics": np.array([2, 3]),
        "harmonic": np.array([4, 5]),
        "rhythm": np.array([6, 7]),
        "temporal": np.array([8, 9]),
    }
    va = np.array([0.5, -0.2, 1.0, 0.3, 0.2, 0.4, -0.5, 0.8, 0.1, -0.1])
    vb = np.array([0.1, 0.2, -0.4, 0.6, -0.2, 0.1, 0.4, -0.3, 0.2, 0.5])
    chroma_a = np.ones(12) / 12.0
    chroma_b = np.arange(1, 13, dtype=np.float64) / 78.0
    ton_a = np.zeros(6)
    ton_b = np.ones(6) * 0.25
    weights = {"spectral_timbral": 0.3, "dynamics": 0.2, "harmonic": 0.2, "rhythm": 0.15, "temporal": 0.15}

    # Identical vector equals 1.0
    sc_id, _ = compute_group_acoustic_similarity(
        seed_norm=va,
        cand_norm=va,
        group_indices=group_idx,
        seed_chroma=chroma_a,
        cand_chroma=chroma_a,
        seed_tonnetz=ton_a,
        cand_tonnetz=ton_a,
        seed_key_info=(0, 1, 0.8),
        cand_key_info=(0, 1, 0.8),
        seed_rhythm_info=(120.0, 0.9, 2.0, 0.8),
        cand_rhythm_info=(120.0, 0.9, 2.0, 0.8),
        effective_weights=weights,
        sim_cfg={},
    )
    assert abs(sc_id - 1.0) < 1e-6

    # Symmetry for two distinct vectors
    sc_ab, grp_ab = compute_group_acoustic_similarity(
        seed_norm=va,
        cand_norm=vb,
        group_indices=group_idx,
        seed_chroma=chroma_a,
        cand_chroma=chroma_b,
        seed_tonnetz=ton_a,
        cand_tonnetz=ton_b,
        seed_key_info=(0, 1, 0.8),
        cand_key_info=(7, 1, 0.6),
        seed_rhythm_info=(120.0, 0.9, 2.0, 0.8),
        cand_rhythm_info=(100.0, 0.7, 1.5, 0.6),
        effective_weights=weights,
        sim_cfg={},
    )
    sc_ba, grp_ba = compute_group_acoustic_similarity(
        seed_norm=vb,
        cand_norm=va,
        group_indices=group_idx,
        seed_chroma=chroma_b,
        cand_chroma=chroma_a,
        seed_tonnetz=ton_b,
        cand_tonnetz=ton_a,
        seed_key_info=(7, 1, 0.6),
        cand_key_info=(0, 1, 0.8),
        seed_rhythm_info=(100.0, 0.7, 1.5, 0.6),
        cand_rhythm_info=(120.0, 0.9, 2.0, 0.8),
        effective_weights=weights,
        sim_cfg={},
    )
    assert sc_ab == sc_ba
    assert grp_ab == grp_ba


def test_directional_transition_asymmetry_confidence_weighting_and_missing_emotion_fallback() -> None:
    # A closes loudly & bright, opens softly & warm; B does the reverse -> A->B != B->A
    a_open = np.zeros(25)
    a_close = np.full(25, 2.0)
    b_open = np.full(25, 2.0)
    b_close = np.full(25, -2.0)

    t_ab = compute_directional_transition_compatibility(
        seed_closing_vec=a_close,
        cand_opening_vec=b_open,
        seed_closing_tempo=120.0,
        cand_opening_tempo=120.0,
        seed_closing_silence=0.05,
        cand_opening_silence=0.05,
        seed_closing_emo=np.array([0.4, 0.6]),
        cand_opening_emo=np.array([0.4, 0.6]),
        seed_boundary_status="true_boundary",
        cand_boundary_status="true_boundary",
        trans_cfg={},
    )
    t_ba = compute_directional_transition_compatibility(
        seed_closing_vec=b_close,
        cand_opening_vec=a_open,
        seed_closing_tempo=80.0,
        cand_opening_tempo=135.0,
        seed_closing_silence=0.60,
        cand_opening_silence=0.05,
        seed_closing_emo=np.array([-0.5, -0.5]),
        cand_opening_emo=np.array([0.5, 0.5]),
        seed_boundary_status="dataset_excerpt",
        cand_boundary_status="dataset_excerpt",
        trans_cfg={},
    )
    assert t_ab.score > t_ba.score
    assert t_ab.boundary_provenance == "true_boundary_pair" and t_ab.confidence == 0.95
    assert t_ba.boundary_provenance == "excerpt_boundary_pair" and t_ba.confidence == 0.35

    # Confidence weighting discounts weak percussion & low key confidence even when status=='valid'
    base_w = {"spectral_timbral": 0.30, "dynamics": 0.20, "harmonic": 0.20, "rhythm": 0.15, "temporal": 0.15}
    conf = assess_pairwise_feature_confidence(
        seed_flags="unreliable_rhythm_weak_percussion",
        cand_flags="low_key_confidence",
        seed_key_conf=0.80,
        cand_key_conf=0.10,
        base_group_weights=base_w,
        conf_cfg={},
    )
    assert "rhythm" in conf.suppressed_groups
    assert "harmonic_key_confidence_below_threshold" in conf.quality_warnings
    assert abs(sum(conf.effective_group_weights.values()) - 1.0) < 1e-4

    # Missing emotion falls back cleanly without imputing 0.0 neutral distance
    em_missing = compute_emotional_compatibility(
        seed_v=None,
        seed_a=None,
        cand_v=0.2,
        cand_a=0.1,
        seed_ood=False,
        cand_ood=False,
        seed_tier="high",
        cand_tier="high",
        em_cfg={},
    )
    assert em_missing.fallback_used is True and em_missing.score is None

    hyb_fb = combine_hybrid_components(
        acoustic_score=0.82,
        acoustic_coverage=0.90,
        emotional_score=None,
        emotional_reliability=0.0,
        transition_score=0.70,
        transition_confidence=0.35,
        base_weights={"acoustic": 0.45, "emotional": 0.40, "transition": 0.15},
    )
    assert hyb_fb.effective_weights["emotional"] == 0.0
    assert hyb_fb.fallback_status == "emotion_unavailable_acoustic_fallback"
    assert 0.0 <= hyb_fb.overall_score <= 1.0
