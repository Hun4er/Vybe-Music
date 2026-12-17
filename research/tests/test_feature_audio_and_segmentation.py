from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from src.features.audio_loader import load_audio_for_analysis
from src.features.segmentation import (
    build_emotion_aligned_window,
    build_sliding_windows,
    build_transition_boundary_plan,
    classify_boundary_status,
)


def test_audio_loader_handles_mono_stereo_resampling_silence_and_errors(tmp_path: Path) -> None:
    sr_in = 44100
    t = np.linspace(0, 1.5, int(sr_in * 1.5), endpoint=False, dtype=np.float32)

    # Stereo sine wave with mid/side separation
    left = 0.4 * np.sin(2.0 * np.pi * 440.0 * t)
    right = 0.2 * np.sin(2.0 * np.pi * 440.0 * t)
    stereo_path = tmp_path / "stereo_44k.wav"
    sf.write(str(stereo_path), np.column_stack([left, right]), sr_in, subtype="FLOAT")

    loaded = load_audio_for_analysis(
        stereo_path, research_track_id="test:stereo", analysis_sample_rate=22050
    )
    assert loaded.original_sample_rate == 44100
    assert loaded.analysis_sample_rate == 22050
    assert loaded.original_channels == 2
    assert loaded.stereo_width_ratio is not None and loaded.stereo_width_ratio > 0.0
    assert loaded.is_silent is False
    assert abs(loaded.duration_seconds - 1.5) < 0.01
    assert np.all(np.isfinite(loaded.waveform))

    # Near-silent WAV must retain amplitude & flag is_silent=True without gain normalization
    silent_path = tmp_path / "silent.wav"
    sf.write(str(silent_path), np.zeros(int(22050 * 1.5), dtype=np.float32), 22050)
    silent = load_audio_for_analysis(silent_path, analysis_sample_rate=22050)
    assert silent.is_silent is True
    assert silent.peak_amplitude == 0.0

    # Short recording rejected cleanly when below min_duration_seconds
    short_path = tmp_path / "short.wav"
    sf.write(str(short_path), np.ones(int(22050 * 0.4), dtype=np.float32) * 0.1, 22050)
    with pytest.raises(ValueError, match="outside bounds"):
        load_audio_for_analysis(short_path, min_duration_seconds=1.0)

    # Corrupt file raises ValueError / sf error cleanly
    corrupt_path = tmp_path / "corrupt.wav"
    corrupt_path.write_bytes(b"NOT_A_VALID_RIFF_WAVE")
    with pytest.raises(Exception):
        load_audio_for_analysis(corrupt_path)


def test_segmentation_windows_boundaries_and_emotion_alignment() -> None:
    # Short recording yields a single bounded window instead of overflow
    short_wins = build_sliding_windows(3.2, window_seconds=5.0, hop_seconds=2.5)
    assert len(short_wins) == 1
    assert short_wins[0].start_seconds == 0.0
    assert short_wins[0].end_seconds == 3.2

    # 12s recording yields overlapping 5s / 2.5s windows capped at 12.0s
    wins = build_sliding_windows(12.0, window_seconds=5.0, hop_seconds=2.5)
    assert wins[0].start_seconds == 0.0 and wins[0].end_seconds == 5.0
    assert wins[-1].end_seconds == 12.0

    # Boundary provenance distinguishes DEAM full songs vs FMA/DEAM excerpts vs synthetic
    assert classify_boundary_status("deam", "2005", 185.0)[0] == "true_boundary"
    assert classify_boundary_status("deam", "450", 45.0)[0] == "dataset_excerpt"
    assert classify_boundary_status("fma_small", "100", 30.0)[0] == "dataset_excerpt"
    assert classify_boundary_status("local_cc0_audio", "cc0_1", 12.0)[0] == "synthetic_test"

    plan = build_transition_boundary_plan("deam", "2005", 180.0, boundary_seconds=10.0)
    assert plan.opening_start == 0.0 and plan.opening_end == 10.0
    assert plan.closing_start == 170.0 and plan.closing_end == 180.0

    # Causal emotion alignment window never peeks past timestamp or extends past duration
    causal_win = build_emotion_aligned_window(15.0, 45.0, context_seconds=2.0, causal=True)
    assert causal_win == (13.0, 15.0)
    edge_win = build_emotion_aligned_window(0.5, 45.0, context_seconds=2.0, causal=True)
    assert edge_win == (0.0, 0.5)
    assert build_emotion_aligned_window(60.0, 45.0) is None
