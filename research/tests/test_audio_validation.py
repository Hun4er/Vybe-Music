from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from src.preprocessing.audio import validate_audio_file


def test_audio_validation_valid_corrupt_missing_silent_and_clipped(tmp_path: Path) -> None:
    sr = 22050
    t = np.linspace(0, 1.5, int(sr * 1.5), endpoint=False, dtype=np.float32)
    sine = 0.25 * np.sin(2.0 * np.pi * 440.0 * t)
    valid_wav = tmp_path / "valid.wav"
    sf.write(valid_wav, sine, sr, subtype="PCM_16")

    res = validate_audio_file(valid_wav)
    assert res.valid is True
    assert res.audio_available is True
    assert res.audio_format == "wav"
    assert res.sample_rate == sr
    assert res.channels == 1
    assert res.duration_seconds and abs(res.duration_seconds - 1.5) < 0.05
    assert res.audio_checksum and len(res.audio_checksum) == 64
    assert res.is_silent is False
    assert res.is_excessively_clipped is False

    # Missing file
    missing_res = validate_audio_file(tmp_path / "does-not-exist.wav")
    assert missing_res.valid is False
    assert missing_res.audio_available is False

    # Corrupted file
    corrupt_wav = tmp_path / "corrupt.wav"
    corrupt_wav.write_bytes(b"NOT_A_REAL_RIFF_HEADER_1234567890")
    corrupt_res = validate_audio_file(corrupt_wav)
    assert corrupt_res.valid is False
    assert corrupt_res.error and "decode failure" in corrupt_res.error.lower()

    # Silent WAV diagnostic
    silent_wav = tmp_path / "silent.wav"
    sf.write(silent_wav, np.zeros(sr * 2, dtype=np.float32), sr)
    silent_res = validate_audio_file(silent_wav)
    assert silent_res.valid is True
    assert silent_res.is_silent is True

    # Clipped WAV diagnostic
    clipped_wav = tmp_path / "clipped.wav"
    sf.write(clipped_wav, np.ones(sr * 2, dtype=np.float32), sr)
    clipped_res = validate_audio_file(clipped_wav)
    assert clipped_res.valid is True
    assert clipped_res.is_excessively_clipped is True
