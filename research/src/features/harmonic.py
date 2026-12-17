from __future__ import annotations

import librosa
import numpy as np

from src.features.spectral import SharedSpectrogramContext

# Krumhansl-Schmuckler major & minor pitch-class key profiles (C=0 .. B=11).
_MAJOR_PROFILE = np.array(
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    dtype=np.float64,
)
_MINOR_PROFILE = np.array(
    [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
    dtype=np.float64,
)


def _estimate_key_krumhansl(chroma_mean: np.ndarray) -> tuple[int, int, float]:
    """
    Estimate pitch center (0..11) and mode (1=major, 0=minor) with heuristic confidence.
    Explicitly treated as an unverified DSP estimate, never ground-truth metadata.
    """
    chroma_vec = chroma_mean.astype(np.float64)
    if np.std(chroma_vec) < 1e-8:
        return 0, 1, 0.0

    scores: list[tuple[float, int, int]] = []
    for shift in range(12):
        maj_rot = np.roll(_MAJOR_PROFILE, shift)
        min_rot = np.roll(_MINOR_PROFILE, shift)
        corr_maj = float(np.corrcoef(chroma_vec, maj_rot)[0, 1])
        corr_min = float(np.corrcoef(chroma_vec, min_rot)[0, 1])
        scores.append((corr_maj if np.isfinite(corr_maj) else -1.0, shift, 1))
        scores.append((corr_min if np.isfinite(corr_min) else -1.0, shift, 0))

    scores.sort(key=lambda item: item[0], reverse=True)
    best_corr, best_key, best_mode = scores[0]
    second_corr = scores[1][0]
    margin = max(0.0, best_corr - second_corr)
    confidence = float(np.clip(max(0.0, best_corr) * min(1.0, margin * 4.0 + 0.25), 0.0, 1.0))
    return int(best_key), int(best_mode), round(confidence, 6)


def extract_harmonic_features(
    ctx: SharedSpectrogramContext,
) -> tuple[dict[str, float], np.ndarray]:
    """
    Extract harmonic/percussive energy separation directly from shared STFT magnitude S,
    plus chroma, tonnetz, chroma entropy, and unverified key/mode estimate.
    """
    h_mag, p_mag = librosa.decompose.hpss(ctx.stft_mag)
    h_energy = float(np.sum(np.square(h_mag, dtype=np.float64)))
    p_energy = float(np.sum(np.square(p_mag, dtype=np.float64)))
    total_hp = h_energy + p_energy + 1e-12
    harmonic_ratio = float(h_energy / total_hp)
    percussive_ratio = float(p_energy / total_hp)

    chroma = librosa.feature.chroma_stft(S=ctx.stft_power, sr=ctx.sr)
    chroma_mean = np.mean(chroma, axis=1)
    chroma_std = np.std(chroma, axis=1)

    # Frame-wise chroma entropy measures harmonic complexity / tonal ambiguity.
    chroma_prob = chroma / (np.sum(chroma, axis=0, keepdims=True) + 1e-8)
    chroma_entropy_frames = -np.sum(
        chroma_prob * np.log2(np.maximum(chroma_prob, 1e-8)), axis=0
    ) / np.log2(12.0)

    tonnetz = librosa.feature.tonnetz(chroma=chroma)
    key_idx, mode_flag, key_conf = _estimate_key_krumhansl(chroma_mean)

    feats: dict[str, float] = {
        "harmonic_energy_ratio": harmonic_ratio,
        "percussive_energy_ratio": percussive_ratio,
        "harmonic_to_percussive_ratio": float(h_energy / (p_energy + 1e-8)),
        "chroma_entropy_mean": float(np.mean(chroma_entropy_frames)),
        "chroma_entropy_std": float(np.std(chroma_entropy_frames)),
        "estimated_key_index": float(key_idx),
        "estimated_mode_major": float(mode_flag),
        "estimated_key_confidence": float(key_conf),
    }

    for c in range(12):
        feats[f"chroma_mean_{c + 1}"] = float(chroma_mean[c])
        feats[f"chroma_std_{c + 1}"] = float(chroma_std[c])

    for t in range(tonnetz.shape[0]):
        feats[f"tonnetz_mean_{t + 1}"] = float(np.mean(tonnetz[t]))
        feats[f"tonnetz_std_{t + 1}"] = float(np.std(tonnetz[t]))

    return feats, chroma_entropy_frames.astype(np.float32, copy=False)
