from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.features.segmentation import build_emotion_aligned_window
from src.features.spectral import SharedSpectrogramContext


def _slope(t: np.ndarray, y: np.ndarray) -> float:
    if t.size < 2 or float(np.std(t)) < 1e-9:
        return 0.0
    t_c = t - np.mean(t)
    y_c = y - np.mean(y)
    return float(np.sum(t_c * y_c) / (np.sum(t_c * t_c) + 1e-12))


def summarize_track_emotion_trajectory(
    *,
    research_track_id: str,
    recording_group_id: str,
    dataset_id: str,
    dataset_split: str,
    static_valence: float | None,
    static_arousal: float | None,
    static_valence_raw: float | None,
    static_arousal_raw: float | None,
    dynamic_df: pd.DataFrame | None,
) -> dict[str, Any]:
    """
    Build clean emotional target & trajectory descriptors strictly from human annotations.
    Missing values remain None — never imputed to neutral 0.0 and never assigned to FMA.
    """
    has_static = (
        static_valence is not None
        and static_arousal is not None
        and pd.notna(static_valence)
        and pd.notna(static_arousal)
        and np.isfinite(float(static_valence))
        and np.isfinite(float(static_arousal))
    )
    has_v_raw = (
        static_valence_raw is not None
        and pd.notna(static_valence_raw)
        and np.isfinite(float(static_valence_raw))
    )
    has_a_raw = (
        static_arousal_raw is not None
        and pd.notna(static_arousal_raw)
        and np.isfinite(float(static_arousal_raw))
    )
    base: dict[str, Any] = {
        "research_track_id": research_track_id,
        "recording_group_id": recording_group_id,
        "dataset_id": dataset_id,
        "dataset_split": dataset_split,
        "annotation_namespace": "human_annotations" if has_static else "unavailable",
        "static_valence": float(static_valence) if has_static else None,
        "static_arousal": float(static_arousal) if has_static else None,
        "static_valence_raw": float(static_valence_raw) if has_v_raw else None,
        "static_arousal_raw": float(static_arousal_raw) if has_a_raw else None,
        "has_static_emotion": bool(has_static),
        "has_dynamic_emotion": False,
        "va_observation_count": 0,
        "va_start_time_seconds": None,
        "va_end_time_seconds": None,
        "va_mean_valence": None,
        "va_mean_arousal": None,
        "va_std_valence": None,
        "va_std_arousal": None,
        "va_slope_valence": None,
        "va_slope_arousal": None,
        "va_range_valence": None,
        "va_range_arousal": None,
        "va_start_valence": None,
        "va_start_arousal": None,
        "va_end_valence": None,
        "va_end_arousal": None,
        "va_path_length": None,
        "va_stability": None,
        "va_significant_shifts": 0,
    }

    if dynamic_df is None or dynamic_df.empty:
        return base

    sub = dynamic_df.dropna(subset=["valence", "arousal", "time_offset_seconds"]).sort_values(
        "time_offset_seconds"
    )
    if sub.empty:
        return base

    t = sub["time_offset_seconds"].to_numpy(dtype=np.float64)
    v = sub["valence"].to_numpy(dtype=np.float64)
    a = sub["arousal"].to_numpy(dtype=np.float64)

    dv = np.diff(v) if v.size >= 2 else np.array([], dtype=np.float64)
    da = np.diff(a) if a.size >= 2 else np.array([], dtype=np.float64)
    step_dists = np.sqrt(dv * dv + da * da) if dv.size > 0 else np.array([], dtype=np.float64)
    path_len = float(np.sum(step_dists))
    mean_step = float(np.mean(step_dists)) if step_dists.size > 0 else 0.0
    sig_shifts = int(np.sum(step_dists >= 0.05)) if step_dists.size > 0 else 0

    k_edge = max(1, min(4, v.size // 5 or 1))

    base.update(
        {
            "has_dynamic_emotion": True,
            "va_observation_count": int(sub.shape[0]),
            "va_start_time_seconds": float(t[0]),
            "va_end_time_seconds": float(t[-1]),
            "va_mean_valence": round(float(np.mean(v)), 6),
            "va_mean_arousal": round(float(np.mean(a)), 6),
            "va_std_valence": round(float(np.std(v)), 6),
            "va_std_arousal": round(float(np.std(a)), 6),
            "va_slope_valence": round(_slope(t, v), 6),
            "va_slope_arousal": round(_slope(t, a), 6),
            "va_range_valence": round(float(np.max(v) - np.min(v)), 6),
            "va_range_arousal": round(float(np.max(a) - np.min(a)), 6),
            "va_start_valence": round(float(np.mean(v[:k_edge])), 6),
            "va_start_arousal": round(float(np.mean(a[:k_edge])), 6),
            "va_end_valence": round(float(np.mean(v[-k_edge:])), 6),
            "va_end_arousal": round(float(np.mean(a[-k_edge:])), 6),
            "va_path_length": round(path_len, 6),
            "va_stability": round(float(1.0 / (1.0 + mean_step * 10.0)), 6),
            "va_significant_shifts": sig_shifts,
        }
    )
    return base


def extract_aligned_emotion_windows(
    *,
    research_track_id: str,
    recording_group_id: str,
    dataset_split: str,
    duration_seconds: float,
    ctx: SharedSpectrogramContext,
    rms_frames: np.ndarray,
    spectral_frames: dict[str, np.ndarray],
    dynamic_df: pd.DataFrame | None,
    context_seconds: float = 2.0,
    causal: bool = True,
) -> list[dict[str, Any]]:
    """
    Align valid DEAM dynamic timestamps to strictly bounded acoustic slices in the shared
    STFT/RMS arrays without recomputing STFTs or leaking future audio/cross-split data.
    """
    if dynamic_df is None or dynamic_df.empty:
        return []

    sub = dynamic_df.dropna(subset=["valence", "arousal", "time_offset_seconds"]).sort_values(
        "time_offset_seconds"
    )
    if sub.empty:
        return []

    n_frames = min(
        ctx.frame_times.size,
        rms_frames.size,
        spectral_frames["centroid"].size,
        spectral_frames["flatness"].size,
        spectral_frames["rolloff"].size,
        ctx.mfcc.shape[1],
    )
    frame_times = ctx.frame_times[:n_frames]
    rms_db = 20.0 * np.log10(np.maximum(rms_frames[:n_frames], 1e-7))
    centroid = spectral_frames["centroid"][:n_frames]
    flatness = spectral_frames["flatness"][:n_frames]
    rolloff = spectral_frames["rolloff"][:n_frames]

    rows: list[dict[str, Any]] = []
    for rec in sub.itertuples(index=False):
        ts = float(rec.time_offset_seconds)
        bounds = build_emotion_aligned_window(
            ts, duration_seconds, context_seconds=context_seconds, causal=causal
        )
        if bounds is None:
            continue
        w_start, w_end = bounds
        i_start = int(np.searchsorted(frame_times, w_start, side="left"))
        i_end = int(np.searchsorted(frame_times, w_end, side="right"))
        if i_end <= i_start:
            i_start = max(0, min(n_frames - 1, i_start))
            i_end = i_start + 1

        row: dict[str, Any] = {
            "annotation_id": str(rec.annotation_id),
            "research_track_id": research_track_id,
            "recording_group_id": recording_group_id,
            "dataset_split": dataset_split,
            "time_offset_seconds": ts,
            "window_start_seconds": w_start,
            "window_end_seconds": w_end,
            "causal_window": bool(causal),
            "target_valence": float(rec.valence),
            "target_arousal": float(rec.arousal),
            "target_valence_raw": float(rec.valence_raw) if pd.notna(rec.valence_raw) else None,
            "target_arousal_raw": float(rec.arousal_raw) if pd.notna(rec.arousal_raw) else None,
            "window_rms_db_mean": round(float(np.mean(rms_db[i_start:i_end])), 5),
            "window_centroid_mean": round(float(np.mean(centroid[i_start:i_end])), 4),
            "window_flatness_mean": round(float(np.mean(flatness[i_start:i_end])), 6),
            "window_rolloff_mean": round(float(np.mean(rolloff[i_start:i_end])), 4),
        }
        for m in range(5):
            row[f"window_mfcc_mean_{m + 1}"] = round(
                float(np.mean(ctx.mfcc[m, i_start:i_end])), 5
            )
        rows.append(row)
    return rows
