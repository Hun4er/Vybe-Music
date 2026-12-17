from __future__ import annotations

from typing import Any

import numpy as np

from src.features.segmentation import build_sliding_windows
from src.features.spectral import SharedSpectrogramContext


def _linear_slope(values: np.ndarray) -> float:
    if values.size < 2 or float(np.std(values)) < 1e-12:
        return 0.0
    x = np.arange(values.size, dtype=np.float64)
    x_mean = float(np.mean(x))
    y_mean = float(np.mean(values))
    denom = float(np.sum((x - x_mean) ** 2))
    if denom <= 1e-12:
        return 0.0
    return float(np.sum((x - x_mean) * (values - y_mean)) / denom)


def extract_temporal_features(
    ctx: SharedSpectrogramContext,
    *,
    rms_frames: np.ndarray,
    spectral_frames: dict[str, np.ndarray],
    chroma_entropy_frames: np.ndarray,
    duration_seconds: float,
    window_seconds: float = 5.0,
    hop_seconds: float = 2.5,
) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """
    Compute window-level (5s / 2.5s) musical progression descriptors and third-of-track
    evolution deltas using already-computed frame arrays rather than storing frame matrices.
    """
    windows = build_sliding_windows(
        duration_seconds, window_seconds=window_seconds, hop_seconds=hop_seconds
    )
    frame_times = ctx.frame_times
    centroid = spectral_frames["centroid"]
    flatness = spectral_frames["flatness"]
    flux = spectral_frames["flux"]

    window_records: list[dict[str, Any]] = []
    win_rms_db: list[float] = []
    win_centroid: list[float] = []
    win_flatness: list[float] = []
    win_flux: list[float] = []

    n_frames = min(frame_times.size, rms_frames.size, centroid.size, flatness.size, flux.size)
    rms_db = 20.0 * np.log10(np.maximum(rms_frames[:n_frames], 1e-7))

    for win in windows:
        mask = (frame_times[:n_frames] >= win.start_seconds) & (
            frame_times[:n_frames] <= win.end_seconds + 1e-6
        )
        if not np.any(mask):
            nearest = int(np.argmin(np.abs(frame_times[:n_frames] - win.start_seconds)))
            mask = np.zeros(n_frames, dtype=bool)
            mask[nearest] = True

        w_rms = float(np.mean(rms_db[mask]))
        w_cent = float(np.mean(centroid[:n_frames][mask]))
        w_flat = float(np.mean(flatness[:n_frames][mask]))
        w_flux = float(np.mean(flux[:n_frames][mask]))
        w_cent_ent = float(np.mean(chroma_entropy_frames[:n_frames][mask]))

        win_rms_db.append(w_rms)
        win_centroid.append(w_cent)
        win_flatness.append(w_flat)
        win_flux.append(w_flux)

        window_records.append(
            {
                "window_index": win.index,
                "start_seconds": win.start_seconds,
                "end_seconds": win.end_seconds,
                "rms_db_mean": round(w_rms, 4),
                "centroid_mean": round(w_cent, 4),
                "flatness_mean": round(w_flat, 6),
                "flux_mean": round(w_flux, 6),
                "chroma_entropy_mean": round(w_cent_ent, 6),
            }
        )

    arr_rms = np.array(win_rms_db, dtype=np.float64)
    arr_cent = np.array(win_centroid, dtype=np.float64)
    arr_flat = np.array(win_flatness, dtype=np.float64)
    arr_flux = np.array(win_flux, dtype=np.float64)

    # First-third vs Final-third contrasts preserve macro arc without saving large tensors.
    t_len = max(1, n_frames // 3)
    start_rms = float(np.mean(rms_db[:t_len]))
    mid_rms = float(np.mean(rms_db[t_len : max(t_len + 1, 2 * t_len)]))
    end_rms = float(np.mean(rms_db[-t_len:]))

    start_cent = float(np.mean(centroid[:t_len]))
    end_cent = float(np.mean(centroid[-t_len:]))
    start_flat = float(np.mean(flatness[:t_len]))
    end_flat = float(np.mean(flatness[-t_len:]))
    start_ent = float(np.mean(chroma_entropy_frames[:t_len]))
    end_ent = float(np.mean(chroma_entropy_frames[-t_len:]))

    feats: dict[str, float] = {
        "temporal_window_count": float(len(window_records)),
        "temporal_rms_db_std": float(np.std(arr_rms)) if arr_rms.size else 0.0,
        "temporal_rms_db_range": float(np.max(arr_rms) - np.min(arr_rms)) if arr_rms.size else 0.0,
        "temporal_rms_db_slope": _linear_slope(arr_rms),
        "temporal_centroid_std": float(np.std(arr_cent)) if arr_cent.size else 0.0,
        "temporal_centroid_slope": _linear_slope(arr_cent),
        "temporal_flatness_slope": _linear_slope(arr_flat),
        "temporal_flux_window_p90": float(np.percentile(arr_flux, 90)) if arr_flux.size else 0.0,
        "third_rms_db_start": start_rms,
        "third_rms_db_mid": mid_rms,
        "third_rms_db_end": end_rms,
        "third_rms_db_end_minus_start": float(end_rms - start_rms),
        "third_centroid_end_minus_start": float(end_cent - start_cent),
        "third_flatness_end_minus_start": float(end_flat - start_flat),
        "third_chroma_entropy_end_minus_start": float(end_ent - start_ent),
    }
    return feats, window_records
