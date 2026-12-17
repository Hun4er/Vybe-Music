from __future__ import annotations

import librosa
import numpy as np

from src.features.spectral import SharedSpectrogramContext


def extract_dynamics_and_loudness_features(
    waveform: np.ndarray,
    ctx: SharedSpectrogramContext,
    *,
    peak_amplitude: float,
    stereo_width_ratio: float | None,
    silence_rms_threshold: float = 0.0005,
) -> tuple[dict[str, float], np.ndarray]:
    """
    Extract purely acoustic time-domain energy, dynamic range, ZCR, and silence descriptors.
    Never labels RMS/dB as perceptual LUFS or psychological arousal.
    """
    rms_frames = librosa.feature.rms(
        y=waveform, frame_length=ctx.n_fft, hop_length=ctx.hop_length
    )[0]
    zcr_frames = librosa.feature.zero_crossing_rate(
        y=waveform, frame_length=ctx.n_fft, hop_length=ctx.hop_length
    )[0]

    rms_mean = float(np.mean(rms_frames))
    rms_db_frames = 20.0 * np.log10(np.maximum(rms_frames, 1e-7))
    p10 = float(np.percentile(rms_frames, 10))
    p90 = float(np.percentile(rms_frames, 90))
    p95_db = float(np.percentile(rms_db_frames, 95))
    p10_db = float(np.percentile(rms_db_frames, 10))

    crest_linear = float(peak_amplitude / max(rms_mean, 1e-7))
    crest_db = float(20.0 * np.log10(max(crest_linear, 1e-7)))
    silence_ratio = float(np.mean(rms_frames < silence_rms_threshold))

    # Beginning vs ending RMS dB contrast (first 10% vs last 10% frames).
    k = max(1, rms_frames.size // 10)
    opening_rms_db = float(np.mean(rms_db_frames[:k]))
    closing_rms_db = float(np.mean(rms_db_frames[-k:]))

    feats: dict[str, float] = {
        "rms_mean": rms_mean,
        "rms_std": float(np.std(rms_frames)),
        "rms_median": float(np.median(rms_frames)),
        "rms_p10": p10,
        "rms_p90": p90,
        "rms_iqr": float(np.percentile(rms_frames, 75) - np.percentile(rms_frames, 25)),
        "rms_min": float(np.min(rms_frames)),
        "rms_max": float(np.max(rms_frames)),
        "rms_db_mean": float(np.mean(rms_db_frames)),
        "dynamic_range_db": float(max(0.0, p95_db - p10_db)),
        "peak_amplitude": float(peak_amplitude),
        "crest_factor_linear": crest_linear,
        "crest_factor_db": crest_db,
        "silence_ratio": silence_ratio,
        "opening_rms_db": opening_rms_db,
        "closing_rms_db": closing_rms_db,
        "ending_minus_opening_rms_db": float(closing_rms_db - opening_rms_db),
        "zero_crossing_rate_mean": float(np.mean(zcr_frames)),
        "zero_crossing_rate_std": float(np.std(zcr_frames)),
        "stereo_width_ratio": float(stereo_width_ratio) if stereo_width_ratio is not None else 0.0,
        "is_stereo_input": 1.0 if stereo_width_ratio is not None else 0.0,
    }
    return feats, rms_frames.astype(np.float32, copy=False)
