from __future__ import annotations

import hashlib
from typing import Literal

import numpy as np

from src.recommendation.feature_repository import FeatureRepository
from src.recommendation.mode_contracts import VibeAnchorModel

ANCHOR_VERSION = "1.0.0"


def _compute_pca_ref_hash(vec: np.ndarray) -> str:
    arr = np.asarray(vec, dtype=np.float64).round(6)
    return hashlib.sha256(arr.tobytes()).hexdigest()


def create_vibe_anchor(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    selected_mode: Literal["stay", "deeper"],
    selected_mood: str | None = None,
    progression_direction: str | None = None,
    emotion_source: str = "predicted",
) -> VibeAnchorModel:
    """
    Create an immutable VibeAnchor preserving the listener's initial musical & emotional context.
    Never invents neutral valence/arousal when predictions are unavailable.
    """
    seed_id = repo.track_ids[seed_idx]
    pca_ref = _compute_pca_ref_hash(repo.pca_matrix[seed_idx])

    if emotion_source == "oracle_human":
        has_em = bool(repo.has_human_emotion[seed_idx])
        val = round(float(repo.human_valence[seed_idx]), 5) if has_em else None
        aro = round(float(repo.human_arousal[seed_idx]), 5) if has_em else None
        unc_v = 0.0 if has_em else None
        unc_a = 0.0 if has_em else None
        tier = "oracle_human" if has_em else "unavailable"
        ood = False
    else:
        has_em = bool(repo.has_pred_emotion[seed_idx])
        val = round(float(repo.pred_valence[seed_idx]), 5) if has_em else None
        aro = round(float(repo.pred_arousal[seed_idx]), 5) if has_em else None
        unc_v = round(float(repo.uncertainty_val_margins[seed_idx]), 5) if has_em else None
        unc_a = round(float(repo.uncertainty_aro_margins[seed_idx]), 5) if has_em else None
        tier = repo.reliability_tiers[seed_idx] if has_em else "unavailable"
        ood = bool(repo.ood_warnings[seed_idx])

    return VibeAnchorModel(
        anchor_version=ANCHOR_VERSION,
        seed_recording_id=seed_id,
        recording_group_id=repo.recording_group_ids[seed_idx],
        acoustic_pca_ref_sha256=pca_ref,
        predicted_valence=val,
        predicted_arousal=aro,
        emotional_uncertainty_valence=unc_v,
        emotional_uncertainty_arousal=unc_a,
        reliability_tier=tier,
        ood_warning=ood,
        rms_db_mean=round(float(repo.rms_db_means[seed_idx]), 3),
        tempo_bpm=round(float(repo.tempo_bpms[seed_idx]), 2),
        feature_quality_flags=repo.quality_flags[seed_idx],
        selected_mode=selected_mode,
        selected_mood=selected_mood,
        progression_direction=progression_direction,
    )


def validate_anchor_compatibility(
    anchor: VibeAnchorModel,
    repo: FeatureRepository,
) -> tuple[bool, str]:
    """Verify anchor schema version, feature presence, and PCA vector hash match."""
    if anchor.anchor_version != ANCHOR_VERSION:
        return False, f"Unsupported anchor version '{anchor.anchor_version}' (expected '{ANCHOR_VERSION}')."
    if anchor.seed_recording_id not in repo.id_to_idx:
        return False, f"Anchor recording '{anchor.seed_recording_id}' not found in active FeatureRepository."
    idx = repo.id_to_idx[anchor.seed_recording_id]
    if repo.processing_statuses[idx] == "failed":
        return False, f"Anchor recording '{anchor.seed_recording_id}' has failed feature extraction status."
    actual_hash = _compute_pca_ref_hash(repo.pca_matrix[idx])
    if actual_hash != anchor.acoustic_pca_ref_sha256:
        return False, f"Anchor PCA checksum mismatch for '{anchor.seed_recording_id}'."
    return True, "ok"
