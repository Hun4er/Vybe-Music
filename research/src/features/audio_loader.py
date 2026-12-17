from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

from src.preprocessing.audio import compute_audio_sha256


@dataclass
class LoadedAudio:
    research_track_id: str
    audio_path: Path
    audio_checksum: str
    original_sample_rate: int
    analysis_sample_rate: int
    original_channels: int
    duration_seconds: float
    waveform: np.ndarray  # mono float32 at analysis_sample_rate, unnormalized amplitude
    stereo_width_ratio: float | None
    peak_amplitude: float
    is_silent: bool
    is_clipped: bool


def load_audio_for_analysis(
    file_path: str | Path,
    *,
    research_track_id: str = "",
    analysis_sample_rate: int = 22050,
    min_duration_seconds: float = 1.0,
    max_duration_seconds: float = 7200.0,
    silence_rms_threshold: float = 0.0005,
    clipping_threshold: float = 0.999,
    expected_checksum: str | None = None,
    verify_checksum: bool = False,
) -> LoadedAudio:
    """
    Decode a single authorized audio file safely using streaming block reads,
    preserve unnormalized amplitude dynamics and raw stereo width, and resample
    to analysis_sample_rate using soxr.
    """
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"Audio file missing: {path}")

    checksum = expected_checksum or compute_audio_sha256(path)
    if verify_checksum and expected_checksum:
        actual = compute_audio_sha256(path)
        if actual != expected_checksum:
            raise ValueError(
                f"Audio checksum mismatch for {path}: expected {expected_checksum[:12]}, got {actual[:12]}"
            )

    info = sf.info(str(path))
    orig_sr = int(info.samplerate)
    orig_channels = int(info.channels)
    if orig_sr <= 0 or orig_channels <= 0:
        raise ValueError(f"Invalid stream header (sr={orig_sr}, ch={orig_channels}) for {path}")

    # Stream in bounded blocks to keep peak decoding memory low even on long files.
    chunks: list[np.ndarray] = []
    with sf.SoundFile(str(path), "r") as reader:
        block_frames = max(8192, orig_sr * 2)
        while True:
            block = reader.read(block_frames, dtype="float32", always_2d=True)
            if block.size == 0:
                break
            chunks.append(block)

    if not chunks:
        raise ValueError(f"Decoded zero audio frames from {path}")

    raw_2d = np.vstack(chunks)
    if not np.all(np.isfinite(raw_2d)):
        raise ValueError(f"Non-finite (NaN/Inf) samples detected in {path}")

    total_frames = raw_2d.shape[0]
    duration = float(total_frames / orig_sr)
    if duration < min_duration_seconds or duration > max_duration_seconds:
        raise ValueError(
            f"Duration {duration:.3f}s outside bounds [{min_duration_seconds}, {max_duration_seconds}]"
        )

    peak_amp = float(np.max(np.abs(raw_2d)))
    clipped_ratio = float(np.mean(np.abs(raw_2d) >= clipping_threshold))

    stereo_width: float | None = None
    if orig_channels >= 2:
        left = raw_2d[:, 0]
        right = raw_2d[:, 1]
        mid = 0.5 * (left + right)
        side = 0.5 * (left - right)
        mid_rms = float(np.sqrt(np.mean(mid * mid)) + 1e-12)
        side_rms = float(np.sqrt(np.mean(side * side)))
        stereo_width = float(np.clip(side_rms / mid_rms, 0.0, 2.0))
        mono = mid.astype(np.float32, copy=False)
    else:
        mono = raw_2d[:, 0].astype(np.float32, copy=False)

    raw_rms = float(np.sqrt(np.mean(np.square(mono, dtype=np.float64))))
    is_silent = raw_rms < silence_rms_threshold
    is_clipped = clipped_ratio > 0.05

    if orig_sr != analysis_sample_rate:
        mono = librosa.resample(
            mono,
            orig_sr=orig_sr,
            target_sr=analysis_sample_rate,
            res_type="soxr_hq",
        ).astype(np.float32, copy=False)

    if not np.all(np.isfinite(mono)):
        raise ValueError(f"Non-finite samples produced after resampling {path}")

    return LoadedAudio(
        research_track_id=research_track_id,
        audio_path=path,
        audio_checksum=checksum,
        original_sample_rate=orig_sr,
        analysis_sample_rate=analysis_sample_rate,
        original_channels=orig_channels,
        duration_seconds=round(duration, 4),
        waveform=mono,
        stereo_width_ratio=round(stereo_width, 6) if stereo_width is not None else None,
        peak_amplitude=round(peak_amp, 6),
        is_silent=is_silent,
        is_clipped=is_clipped,
    )
