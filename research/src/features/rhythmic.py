from __future__ import annotations

import librosa
import numpy as np

from src.features.spectral import SharedSpectrogramContext


def extract_rhythmic_features(
    ctx: SharedSpectrogramContext,
    *,
    duration_seconds: float,
    percussive_energy_ratio: float,
    weak_percussion_threshold: float = 0.15,
    min_beats_reliable: int = 3,
) -> tuple[dict[str, float], bool]:
    """
    Extract onset strength, onset density, tempo estimate, inter-beat interval variability,
    and tempo stability using the shared log-mel representation.
    Returns (features, rhythmic_unreliable_flag).
    """
    onset_env = librosa.onset.onset_strength(
        S=ctx.log_mel_db,
        sr=ctx.sr,
        hop_length=ctx.hop_length,
    )
    if onset_env.size < 4 or float(np.max(onset_env)) <= 1e-7:
        return (
            {
                "tempo_bpm": 0.0,
                "onset_strength_mean": 0.0,
                "onset_strength_std": 0.0,
                "onset_strength_max": 0.0,
                "onset_density_per_sec": 0.0,
                "beat_count": 0.0,
                "beat_interval_mean": 0.0,
                "beat_interval_std": 0.0,
                "rhythmic_regularity": 0.0,
                "tempo_stability": 0.0,
            },
            True,
        )

    onsets = librosa.onset.onset_detect(
        onset_envelope=onset_env,
        sr=ctx.sr,
        hop_length=ctx.hop_length,
        units="time",
    )
    onset_density = float(len(onsets) / max(0.5, duration_seconds))

    tempo_raw, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env,
        sr=ctx.sr,
        hop_length=ctx.hop_length,
    )
    tempo_bpm = float(np.atleast_1d(tempo_raw)[0]) if np.size(tempo_raw) > 0 else 0.0

    beat_times = librosa.frames_to_time(beat_frames, sr=ctx.sr, hop_length=ctx.hop_length)
    beat_count = int(beat_times.size)

    if beat_count >= 2:
        ibis = np.diff(beat_times)
        ibi_mean = float(np.mean(ibis))
        ibi_std = float(np.std(ibis))
        cv_ibi = ibi_std / max(1e-6, ibi_mean)
        rhythmic_regularity = float(1.0 / (1.0 + cv_ibi))
    else:
        ibi_mean = 0.0
        ibi_std = 0.0
        rhythmic_regularity = 0.0

    # Local windowed tempo estimates quantify tempo stability over time.
    local_tempos = librosa.feature.tempo(
        onset_envelope=onset_env,
        sr=ctx.sr,
        hop_length=ctx.hop_length,
        aggregate=None,
    )
    if local_tempos.size >= 4:
        iqr_tempo = float(np.percentile(local_tempos, 75) - np.percentile(local_tempos, 25))
        tempo_stability = float(1.0 / (1.0 + iqr_tempo / max(30.0, tempo_bpm)))
    else:
        tempo_stability = 0.5 if tempo_bpm > 0 else 0.0

    unreliable = (
        percussive_energy_ratio < weak_percussion_threshold
        or beat_count < min_beats_reliable
        or tempo_bpm <= 0.0
    )

    feats = {
        "tempo_bpm": round(tempo_bpm, 4),
        "onset_strength_mean": float(np.mean(onset_env)),
        "onset_strength_std": float(np.std(onset_env)),
        "onset_strength_max": float(np.max(onset_env)),
        "onset_density_per_sec": float(onset_density),
        "beat_count": float(beat_count),
        "beat_interval_mean": float(ibi_mean),
        "beat_interval_std": float(ibi_std),
        "rhythmic_regularity": float(rhythmic_regularity),
        "tempo_stability": float(tempo_stability),
    }
    return feats, unreliable
