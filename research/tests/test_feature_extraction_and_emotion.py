from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import soundfile as sf

from src.features.acoustic import extract_single_track_features
from src.features.emotional import summarize_track_emotion_trajectory
from src.utils.config import load_yaml


def _features_cfg() -> dict:
    return load_yaml(Path(__file__).resolve().parents[1] / "configs" / "features.yaml")


def test_acoustic_extraction_determinism_and_known_signal_properties(tmp_path: Path) -> None:
    sr = 22050
    dur = 8.0
    t = np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=np.float32)

    # 1) Pure sustained 440 Hz tone (harmonic, minimal percussion, quiet amplitude)
    tone_quiet = 0.05 * np.sin(2.0 * np.pi * 440.0 * t)
    tone_path = tmp_path / "tone_440.wav"
    sf.write(str(tone_path), tone_quiet, sr)

    # 2) Loud percussive click pulse at 120 BPM (2 beats/sec) + broadband noise bursts
    rng = np.random.default_rng(42)
    pulse = np.zeros_like(t)
    for beat_sec in np.arange(0.0, dur, 0.5):
        idx = int(beat_sec * sr)
        burst_len = int(0.04 * sr)
        pulse[idx : idx + burst_len] = 0.65 * rng.normal(0.0, 1.0, size=min(burst_len, pulse.size - idx))
    pulse_path = tmp_path / "perc_120bpm.wav"
    sf.write(str(pulse_path), pulse, sr)

    cfg = _features_cfg()
    meta_tone = {
        "research_track_id": "synth:tone",
        "recording_group_id": "grp_tone",
        "dataset_id": "local_cc0_audio",
        "dataset_version": "0.1",
        "source_track_id": "tone",
        "split": "train",
        "audio_path": str(tone_path),
    }
    meta_pulse = {
        "research_track_id": "synth:pulse",
        "recording_group_id": "grp_pulse",
        "dataset_id": "fma_small",
        "dataset_version": "1.0",
        "source_track_id": "pulse",
        "split": "train",
        "audio_path": str(pulse_path),
    }

    out1 = extract_single_track_features(meta_tone, features_cfg=cfg, config_hash="h1")
    out1_repeat = extract_single_track_features(meta_tone, features_cfg=cfg, config_hash="h1")
    out2 = extract_single_track_features(meta_pulse, features_cfg=cfg, config_hash="h1")

    # Deterministic numerical reproducibility
    for k, v in out1.acoustic_row.items():
        if k in ("created_at", "extraction_duration_seconds"):
            continue
        assert out1_repeat.acoustic_row[k] == v

    # Physical signal comparisons: pulse has higher peak/max RMS & dynamic range + beat onset density;
    # pure sustained tone has higher harmonic energy ratio and stable centroid near 440 Hz.
    assert out2.acoustic_row["rms_max"] > out1.acoustic_row["rms_max"]
    assert out2.acoustic_row["dynamic_range_db"] > out1.acoustic_row["dynamic_range_db"]
    assert out1.acoustic_row["harmonic_energy_ratio"] > out2.acoustic_row["harmonic_energy_ratio"]
    assert out2.acoustic_row["onset_density_per_sec"] > out1.acoustic_row["onset_density_per_sec"]
    assert abs(out1.acoustic_row["spectral_centroid_mean"] - 440.0) < 120.0
    assert 90.0 <= out2.acoustic_row["tempo_bpm"] <= 150.0  # 120 BPM pulse within octave tolerance
    assert out1.acoustic_row["processing_status"] == "partial"  # pure tone lacks percussion -> honest partial flag
    assert out2.acoustic_row["processing_status"] == "valid"
    assert out1.transition_row is not None and out2.transition_row is not None
    assert out2.transition_row["boundary_status"] == "dataset_excerpt"


def test_emotion_trajectory_and_causal_alignment_preserve_splits(tmp_path: Path) -> None:
    sr = 22050
    dur = 10.0
    t = np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
    sig = 0.25 * np.sin(2.0 * np.pi * 220.0 * t)
    wav_path = tmp_path / "deam_mock.wav"
    sf.write(str(wav_path), sig, sr)

    dyn_df = pd.DataFrame(
        [
            {
                "annotation_id": f"a-{i}",
                "research_track_id": "deam:2005",
                "dataset_id": "deam",
                "source_track_id": "2005",
                "time_offset_seconds": float(15.0 + i * 0.5) if False else float(1.0 + i * 2.0),
                "valence": round(-0.2 + 0.15 * i, 3),
                "arousal": round(0.1 + 0.1 * i, 3),
                "valence_raw": 4.2 + 0.6 * i,
                "arousal_raw": 5.4 + 0.4 * i,
            }
            for i in range(4)
        ]
    )

    out = extract_single_track_features(
        {
            "research_track_id": "deam:2005",
            "recording_group_id": "grp_2005",
            "dataset_id": "deam",
            "dataset_version": "2017",
            "source_track_id": "2005",
            "split": "validation",
            "audio_path": str(wav_path),
            "valence": 0.1,
            "arousal": 0.25,
            "valence_raw": 5.4,
            "arousal_raw": 6.0,
        },
        features_cfg=_features_cfg(),
        config_hash="cfg",
        dynamic_df=dyn_df,
    )
    em = out.emotional_row
    assert em["has_static_emotion"] is True
    assert em["has_dynamic_emotion"] is True
    assert em["va_observation_count"] == 4
    assert em["va_slope_valence"] > 0.0
    assert em["va_slope_arousal"] > 0.0
    assert len(out.aligned_emotion_rows) == 4
    for row in out.aligned_emotion_rows:
        assert row["dataset_split"] == "validation"
        assert row["causal_window"] is True
        assert row["window_end_seconds"] <= row["time_offset_seconds"]

    # Missing annotation (including pandas float NaN) stays None (no zero neutral fill)
    no_em = summarize_track_emotion_trajectory(
        research_track_id="fma_small:10",
        recording_group_id="grp_fma_10",
        dataset_id="fma_small",
        dataset_split="train",
        static_valence=float("nan"),
        static_arousal=float("nan"),
        static_valence_raw=float("nan"),
        static_arousal_raw=float("nan"),
        dynamic_df=None,
    )
    assert no_em["static_valence"] is None
    assert no_em["static_arousal"] is None
    assert no_em["has_static_emotion"] is False
    assert no_em["annotation_namespace"] == "unavailable"
