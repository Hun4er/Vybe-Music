from __future__ import annotations

from dataclasses import dataclass

import librosa
import numpy as np


@dataclass
class SharedSpectrogramContext:
    """Intermediate spectral matrices shared across feature extractors to avoid redundant STFTs."""

    sr: int
    n_fft: int
    hop_length: int
    stft_mag: np.ndarray
    stft_power: np.ndarray
    mel_power: np.ndarray
    log_mel_db: np.ndarray
    mfcc: np.ndarray
    mfcc_delta: np.ndarray
    frame_times: np.ndarray


def build_shared_spectrogram_context(
    waveform: np.ndarray,
    sr: int,
    *,
    n_fft: int = 2048,
    hop_length: int = 512,
    n_mels: int = 64,
    n_mfcc: int = 20,
) -> SharedSpectrogramContext:
    if waveform.size == 0:
        raise ValueError("Cannot compute spectrogram on empty waveform")

    stft_complex = librosa.stft(waveform, n_fft=n_fft, hop_length=hop_length)
    stft_mag = np.abs(stft_complex).astype(np.float32, copy=False)
    stft_power = np.square(stft_mag, dtype=np.float32)

    mel_power = librosa.feature.melspectrogram(
        S=stft_power,
        sr=sr,
        n_mels=n_mels,
        fmax=min(sr / 2.0, 11025.0),
    ).astype(np.float32, copy=False)
    log_mel_db = librosa.power_to_db(mel_power + 1e-10, ref=1.0).astype(np.float32, copy=False)

    mfcc = librosa.feature.mfcc(S=log_mel_db, sr=sr, n_mfcc=n_mfcc).astype(np.float32, copy=False)
    delta_width = min(9, mfcc.shape[1] if mfcc.shape[1] % 2 == 1 else max(3, mfcc.shape[1] - 1))
    if mfcc.shape[1] >= 3:
        mfcc_delta = librosa.feature.delta(mfcc, width=max(3, delta_width)).astype(
            np.float32, copy=False
        )
    else:
        mfcc_delta = np.zeros_like(mfcc, dtype=np.float32)

    frame_times = librosa.frames_to_time(
        np.arange(stft_mag.shape[1]), sr=sr, hop_length=hop_length
    ).astype(np.float64, copy=False)

    return SharedSpectrogramContext(
        sr=sr,
        n_fft=n_fft,
        hop_length=hop_length,
        stft_mag=stft_mag,
        stft_power=stft_power,
        mel_power=mel_power,
        log_mel_db=log_mel_db,
        mfcc=mfcc,
        mfcc_delta=mfcc_delta,
        frame_times=frame_times,
    )


def compute_spectral_flux(stft_mag: np.ndarray) -> np.ndarray:
    if stft_mag.shape[1] < 2:
        return np.zeros(max(1, stft_mag.shape[1]), dtype=np.float32)
    col_sums = np.sum(stft_mag, axis=0, keepdims=True) + 1e-8
    norm_mag = stft_mag / col_sums
    diffs = np.diff(norm_mag, axis=1)
    flux = np.sqrt(np.sum(diffs * diffs, axis=0))
    return np.concatenate([flux[:1], flux]).astype(np.float32, copy=False)


def extract_spectral_and_timbral_features(
    ctx: SharedSpectrogramContext,
    *,
    rolloff_percent: float = 0.85,
    n_contrast_bands: int = 6,
    mel_summary_groups: int = 8,
) -> tuple[dict[str, float], dict[str, np.ndarray]]:
    """
    Extract spectral, contrast, compact log-mel statistics, and MFCC mean/std/delta features
    from the shared STFT/mel context. Also returns per-frame arrays for downstream temporal aggregation.
    """
    centroid = librosa.feature.spectral_centroid(S=ctx.stft_mag, sr=ctx.sr)[0]
    bandwidth = librosa.feature.spectral_bandwidth(S=ctx.stft_mag, sr=ctx.sr)[0]
    rolloff = librosa.feature.spectral_rolloff(
        S=ctx.stft_mag, sr=ctx.sr, roll_percent=rolloff_percent
    )[0]
    flatness = librosa.feature.spectral_flatness(S=ctx.stft_power + 1e-10)[0]
    flux = compute_spectral_flux(ctx.stft_mag)
    contrast = librosa.feature.spectral_contrast(
        S=ctx.stft_mag, sr=ctx.sr, n_bands=n_contrast_bands
    )

    feats: dict[str, float] = {
        "spectral_centroid_mean": float(np.mean(centroid)),
        "spectral_centroid_std": float(np.std(centroid)),
        "spectral_centroid_median": float(np.median(centroid)),
        "spectral_bandwidth_mean": float(np.mean(bandwidth)),
        "spectral_bandwidth_std": float(np.std(bandwidth)),
        "spectral_rolloff_mean": float(np.mean(rolloff)),
        "spectral_rolloff_std": float(np.std(rolloff)),
        "spectral_flatness_mean": float(np.mean(flatness)),
        "spectral_flatness_std": float(np.std(flatness)),
        "spectral_flux_mean": float(np.mean(flux)),
        "spectral_flux_std": float(np.std(flux)),
        "spectral_flux_p90": float(np.percentile(flux, 90)),
    }

    for b in range(contrast.shape[0]):
        feats[f"spectral_contrast_mean_{b + 1}"] = float(np.mean(contrast[b]))
        feats[f"spectral_contrast_std_{b + 1}"] = float(np.std(contrast[b]))

    # Compact binned log-mel statistics instead of storing full-resolution spectrograms.
    mel_bins = np.array_split(ctx.log_mel_db, mel_summary_groups, axis=0)
    for g_idx, grp in enumerate(mel_bins):
        feats[f"log_mel_band_mean_{g_idx + 1}"] = float(np.mean(grp))
        feats[f"log_mel_band_std_{g_idx + 1}"] = float(np.std(grp))

    n_mfcc = ctx.mfcc.shape[0]
    for i in range(n_mfcc):
        feats[f"mfcc_mean_{i + 1}"] = float(np.mean(ctx.mfcc[i]))
        feats[f"mfcc_std_{i + 1}"] = float(np.std(ctx.mfcc[i]))
        feats[f"mfcc_delta_mean_{i + 1}"] = float(np.mean(ctx.mfcc_delta[i]))
        feats[f"mfcc_delta_std_{i + 1}"] = float(np.std(ctx.mfcc_delta[i]))

    frames = {
        "centroid": centroid.astype(np.float32, copy=False),
        "flatness": flatness.astype(np.float32, copy=False),
        "rolloff": rolloff.astype(np.float32, copy=False),
        "flux": flux.astype(np.float32, copy=False),
    }
    return feats, frames
