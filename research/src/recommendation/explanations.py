from __future__ import annotations


def build_candidate_explanation(
    *,
    group_scores: dict[str, float],
    emotional_score: float | None,
    emotional_fallback: bool,
    transition_score: float,
    boundary_provenance: str,
    quality_warnings: list[str],
    suppressed_groups: list[str],
) -> tuple[list[str], str]:
    """
    Generate deterministic, auditable explanation codes and plain text directly from
    computed similarity components and quality metadata (no generative hallucination).
    """
    codes: list[str] = []
    phrases: list[str] = []

    if emotional_score is not None and not emotional_fallback:
        if emotional_score >= 0.80:
            codes.append("SIMILAR_ESTIMATED_EMOTION")
            phrases.append(f"close estimated valence-arousal match ({emotional_score:.2f})")
        elif emotional_score >= 0.60:
            codes.append("MODERATE_EMOTION_COMPATIBILITY")
            phrases.append(f"compatible estimated emotional region ({emotional_score:.2f})")
    elif emotional_fallback:
        codes.append("EMOTION_UNAVAILABLE_ACOUSTIC_FALLBACK")
        phrases.append("acoustic fallback used (no emotion score)")

    if group_scores.get("spectral_timbral", 0.0) >= 0.72:
        codes.append("SIMILAR_TIMBRE")
        phrases.append(f"similar spectral/timbral texture ({group_scores['spectral_timbral']:.2f})")

    if group_scores.get("dynamics", 0.0) >= 0.75:
        codes.append("COMPATIBLE_ENERGY_PROFILE")
        phrases.append(f"compatible dynamic energy ({group_scores['dynamics']:.2f})")

    if group_scores.get("rhythm", 0.0) >= 0.75 and "rhythm" not in suppressed_groups:
        codes.append("SIMILAR_RHYTHM")
        phrases.append(f"compatible tempo/rhythm ({group_scores['rhythm']:.2f})")

    if group_scores.get("harmonic", 0.0) >= 0.75:
        codes.append("COMPATIBLE_HARMONY")
        phrases.append(f"compatible harmonic/chroma profile ({group_scores['harmonic']:.2f})")

    if transition_score >= 0.70:
        if boundary_provenance == "true_boundary_pair":
            codes.append("COMPATIBLE_TRUE_BOUNDARIES")
            phrases.append(f"compatible closing-to-opening transition ({transition_score:.2f})")
        else:
            codes.append("COMPATIBLE_EXCERPT_BOUNDARIES")
            phrases.append(f"compatible excerpt boundaries ({transition_score:.2f})")

    if "rhythm_confidence_reduced_weak_percussion" in quality_warnings:
        codes.append("LOW_CONFIDENCE_RHYTHM_DISCOUNTED")
        phrases.append("weak-percussion rhythm discounted")

    if "harmonic_key_confidence_below_threshold" in quality_warnings:
        codes.append("LOW_KEY_CONFIDENCE_DISCOUNTED")

    if not codes:
        codes.append("MULTI_GROUP_ACOUSTIC_MATCH")
        phrases.append("balanced multi-group acoustic compatibility")

    text = "; ".join(phrases).capitalize() + "."
    return codes, text
