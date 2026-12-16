from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf


@dataclass(frozen=True)
class AudioValidationResult:
    valid: bool
    audio_available: bool
    audio_format: str | None = None
    duration_seconds: float | None = None
    sample_rate: int | None = None
    channels: int | None = None
    audio_checksum: str | None = None
    rms_energy: float | None = None
    clipping_ratio: float | None = None
    is_silent: bool = False
    is_excessively_clipped: bool = False
    error: str | None = None


def compute_audio_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def validate_audio_file(
    file_path: str | Path | None,
    *,
    min_duration_seconds: float = 0.5,
    max_duration_seconds: float = 7200.0,
    silence_rms_threshold: float = 0.0005,
    clipping_amplitude_threshold: float = 0.999,
    max_clipping_ratio: float = 0.05,
) -> AudioValidationResult:
    """
    Validate a single audio file using streaming block reads so large files or
    large collections never load simultaneously into memory.
    Original files are read-only and never modified.
    """
    if not file_path:
        return AudioValidationResult(
            valid=False,
            audio_available=False,
            error="No audio path provided",
        )

    path = Path(file_path)
    if not path.exists() or not path.is_file():
        return AudioValidationResult(
            valid=False,
            audio_available=False,
            error=f"Audio file missing: {path}",
        )

    try:
        info = sf.info(str(path))
        duration = float(info.duration)
        sample_rate = int(info.samplerate)
        channels = int(info.channels)
        audio_format = str(info.format or path.suffix.lstrip(".")).lower()

        if duration < min_duration_seconds or duration > max_duration_seconds:
            return AudioValidationResult(
                valid=False,
                audio_available=False,
                audio_format=audio_format,
                duration_seconds=round(duration, 3),
                sample_rate=sample_rate,
                channels=channels,
                error=f"Audio duration {duration:.2f}s outside bounds [{min_duration_seconds}, {max_duration_seconds}]",
            )

        total_frames = 0
        sum_sq = 0.0
        clipped_samples = 0
        total_samples = 0

        with sf.SoundFile(str(path), "r") as reader:
            block_size = max(4096, sample_rate)
            while True:
                block = reader.read(block_size, dtype="float32", always_2d=True)
                if block.size == 0:
                    break
                total_frames += block.shape[0]
                total_samples += block.size
                sum_sq += float(np.sum(np.square(block, dtype=np.float64)))
                clipped_samples += int(
                    np.sum(np.abs(block) >= clipping_amplitude_threshold)
                )

        if total_frames == 0 or total_samples == 0:
            return AudioValidationResult(
                valid=False,
                audio_available=False,
                audio_format=audio_format,
                error="Decoded zero audio frames",
            )

        rms = float(np.sqrt(sum_sq / total_samples))
        clip_ratio = float(clipped_samples / total_samples)
        checksum = compute_audio_sha256(path)

        return AudioValidationResult(
            valid=True,
            audio_available=True,
            audio_format=audio_format,
            duration_seconds=round(duration, 3),
            sample_rate=sample_rate,
            channels=channels,
            audio_checksum=checksum,
            rms_energy=round(rms, 6),
            clipping_ratio=round(clip_ratio, 6),
            is_silent=rms < silence_rms_threshold,
            is_excessively_clipped=clip_ratio > max_clipping_ratio,
        )
    except Exception as exc:
        return AudioValidationResult(
            valid=False,
            audio_available=False,
            error=f"Audio decode failure: {exc}",
        )
