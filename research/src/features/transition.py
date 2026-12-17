from __future__ import annotations

from typing import Any

import librosa
import numpy as np

from src.features.segmentation import build_transition_boundary_plan
from src.features.spectral import SharedSpectrogramContext


def _extract_segment_summary(
    prefix: str,
    ctx: SharedSpectrogramContext,
    rms_frames: np.ndarray,
    spectral_frames: dict[str, np.ndarray],
    chroma_stft: np.ndarray,
    onset_env: np.ndarray,
    t_start: float,
    t_end: float,
    silence_rms_threshold: float,
) -> dict[str, float]:
    n_frames = min(
        ctx.frame_times.size,
        rms_frames.size,
        spectral_frames["centroid"].size,
        spectral_frames["flatness"].size,
        chroma_stft.shape[1],
        ctx.mfcc.shape[1],
    )
    mask = (ctx.frame_times[:n_frames] >= t_start) & (ctx.frame_times[:n_frames] <= t_end + 1e-6)
    if not np.any(mask):
        mask = np.ones(n_frames, dtype=bool)

    seg_rms = rms_frames[:n_frames][mask]
    seg_rms_db = 20.0 * np.log10(np.maximum(seg_rms, 1e-7))
    seg_cent = spectral_frames["centroid"][:n_frames][mask]
    seg_flat = spectral_frames["flatness"][:n_frames][mask]
    seg_mfcc = ctx.mfcc[:8, :n_frames][:, mask]
    seg_chroma = chroma_stft[:, :n_frames][:, mask]

    seg_onset = onset_env[:n_frames][mask] if onset_env.size >= n_frames else onset_env
    seg_dur = max(0.25, t_end - t_start)
    if seg_onset.size >= 4 and float(np.max(seg_onset)) > 1e-7:
        peaks = librosa.onset.onset_detect(
            onset_envelope=seg_onset, sr=ctx.sr, hop_length=ctx.hop_length, units="time"
        )
        onset_density = float(len(peaks) / seg_dur)
        tempo_val = librosa.feature.tempo(
            onset_envelope=seg_onset, sr=ctx.sr, hop_length=ctx.hop_length
        )
        seg_tempo = float(np.atleast_1d(tempo_val)[0]) if np.size(tempo_val) > 0 else 0.0
    else:
        onset_density = 0.0
        seg_tempo = 0.0

    summary: dict[str, float] = {
        f"{prefix}_rms_db_mean": float(np.mean(seg_rms_db)),
        f"{prefix}_rms_db_std": float(np.std(seg_rms_db)),
        f"{prefix}_silence_ratio": float(np.mean(seg_rms < silence_rms_threshold)),
        f"{prefix}_centroid_mean": float(np.mean(seg_cent)),
        f"{prefix}_flatness_mean": float(np.mean(seg_flat)),
        f"{prefix}_onset_density": onset_density,
        f"{prefix}_tempo_bpm": seg_tempo,
    }
    for i in range(seg_mfcc.shape[0]):
        summary[f"{prefix}_mfcc_{i + 1}_mean"] = float(np.mean(seg_mfcc[i]))
    for c in range(12):
        summary[f"{prefix}_chroma_{c + 1}_mean"] = float(np.mean(seg_chroma[c]))
    return summary


def extract_transition_boundary_features(
    *,
    research_track_id: str,
    recording_group_id: str,
    dataset_id: str,
    source_track_id: str,
    dataset_split: str,
    duration_seconds: float,
    ctx: SharedSpectrogramContext,
    rms_frames: np.ndarray,
    spectral_frames: dict[str, np.ndarray],
    boundary_seconds: float = 10.0,
    silence_rms_threshold: float = 0.0005,
    emotional_endpoints: dict[str, float | None] | None = None,
) -> dict[str, Any]:
    """
    Prepare opening and closing descriptors + boundary completeness provenance so Phase 6
    can evaluate song-ending-to-song-beginning continuity without computing an all-pairs matrix.
    """
    plan = build_transition_boundary_plan(
        dataset_id, source_track_id, duration_seconds, boundary_seconds=boundary_seconds
    )
    chroma_stft = librosa.feature.chroma_stft(S=ctx.stft_power, sr=ctx.sr)
    onset_env = librosa.onset.onset_strength(
        S=ctx.log_mel_db, sr=ctx.sr, hop_length=ctx.hop_length
    )

    opening = _extract_segment_summary(
        "opening",
        ctx,
        rms_frames,
        spectral_frames,
        chroma_stft,
        onset_env,
        plan.opening_start,
        plan.opening_end,
        silence_rms_threshold,
    )
    closing = _extract_segment_summary(
        "closing",
        ctx,
        rms_frames,
        spectral_frames,
        chroma_stft,
        onset_env,
        plan.closing_start,
        plan.closing_end,
        silence_rms_threshold,
    )

    ep = emotional_endpoints or {}
    row: dict[str, Any] = {
        "research_track_id": research_track_id,
        "recording_group_id": recording_group_id,
        "dataset_id": dataset_id,
        "dataset_split": dataset_split,
        "boundary_status": plan.boundary_status,
        "boundary_confidence": plan.boundary_confidence,
        "opening_start_seconds": plan.opening_start,
        "opening_end_seconds": plan.opening_end,
        "closing_start_seconds": plan.closing_start,
        "closing_end_seconds": plan.closing_end,
        "va_start_valence": ep.get("va_start_valence"),
        "va_start_arousal": ep.get("va_start_arousal"),
        "va_end_valence": ep.get("va_end_valence"),
        "va_end_arousal": ep.get("va_end_arousal"),
    }
    row.update(opening)
    row.update(closing)
    return row
