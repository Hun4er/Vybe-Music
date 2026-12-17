from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import soundfile as sf

from src.cli import main
from src.features.normalization import fit_and_apply_normalization
from src.features.validation import validate_feature_store_tables
from src.utils.config import RESEARCH_ROOT


def _write_synthetic_track_wav(path: Path, freq_hz: float, amp: float, dur: float = 4.0) -> None:
    sr = 22050
    t = np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
    # Mix harmonic sine + mild beat transient every 0.5s so beat_track finds beats cleanly
    y = amp * np.sin(2.0 * np.pi * freq_hz * t)
    for step in np.arange(0.0, dur, 0.5):
        idx = int(step * sr)
        y[idx : idx + 200] += 0.35 * amp
    sf.write(str(path), y.astype(np.float32), sr)


def test_train_only_normalization_and_validation_leakage_guards(tmp_path: Path) -> None:
    # Build synthetic multi-split raw feature DataFrame with distinct train vs extreme test scale
    df = pd.DataFrame(
        [
            {
                "research_track_id": "deam:1",
                "recording_group_id": "g1",
                "dataset_id": "deam",
                "dataset_split": "train",
                "processing_status": "valid",
                "feature_schema_version": "1.0.0",
                "rms_mean": 0.1,
                "constant_feat": 5.0,
                "static_valence": 0.4,  # Must be stripped from normalization inputs
            },
            {
                "research_track_id": "deam:2",
                "recording_group_id": "g2",
                "dataset_id": "deam",
                "dataset_split": "train",
                "processing_status": "valid",
                "feature_schema_version": "1.0.0",
                "rms_mean": 0.3,
                "constant_feat": 5.0,
                "static_valence": -0.2,
            },
            {
                "research_track_id": "fma_small:99",
                "recording_group_id": "g99",
                "dataset_id": "fma_small",
                "dataset_split": "test",
                "processing_status": "valid",
                "feature_schema_version": "1.0.0",
                "rms_mean": 100.0,  # Huge outlier in test split must NOT influence train mean/std
                "constant_feat": 5.0,
                "static_valence": None,
            },
        ]
    )

    norm_df, params = fit_and_apply_normalization(
        df,
        norm_cfg={"method": "standard", "log_transform_skewed": False, "fit_splits": ["train"]},
        params_out_path=tmp_path / "norm_params.json",
    )
    assert "static_valence" not in norm_df.columns
    assert "constant_feat" in params["constant_columns"]
    assert abs(params["means"]["rms_mean"] - 0.2) < 1e-6
    assert abs(params["stds"]["rms_mean"] - 0.1) < 1e-6
    assert abs(norm_df.loc[norm_df["research_track_id"] == "deam:1", "constant_feat"].iloc[0]) == 0.0

    # Validation detects silent zeroed failed rows
    bad_df = df.copy()
    bad_df.loc[2, "processing_status"] = "failed"
    p5_stub = pd.DataFrame(
        [
            {"research_track_id": "deam:1", "recording_group_id": "g1", "split": "train", "dataset_id": "deam"},
            {"research_track_id": "deam:2", "recording_group_id": "g2", "split": "train", "dataset_id": "deam"},
            {"research_track_id": "fma_small:99", "recording_group_id": "g99", "split": "test", "dataset_id": "fma_small"},
        ]
    )
    val_report = validate_feature_store_tables(phase5_inputs_df=p5_stub, acoustic_df=bad_df, normalized_df=norm_df)
    assert val_report["passed"] is False
    assert any("Failed rows contain" in e for e in val_report["errors"])


def test_end_to_end_phase5_cli_checkpoint_resume_and_contract(tmp_path: Path) -> None:
    base_dir = tmp_path / "research_p5"
    shutil.copytree(RESEARCH_ROOT / "configs", base_dir / "configs")
    (base_dir / "data" / "processed").mkdir(parents=True)

    wavs = []
    for i, (freq, split) in enumerate([(220.0, "train"), (330.0, "train"), (440.0, "validation"), (550.0, "test")]):
        w = tmp_path / f"track_{i}.wav"
        _write_synthetic_track_wav(w, freq, 0.2 + 0.05 * i)
        wavs.append((i, w, split))

    p5_rows = []
    canon_rows = []
    for i, w, split in wavs:
        tid = f"fma_small:{1000 + i}"
        p5_rows.append(
            {
                "research_track_id": tid,
                "recording_group_id": f"grp_{i}",
                "audio_path": str(w),
                "duration_seconds": 4.0,
                "sample_rate": 22050,
                "audio_format": "wav",
                "dataset_id": "fma_small",
                "license": "CC-BY",
                "has_static_emotion": False,
                "has_dynamic_emotion": False,
                "has_mood_tags": False,
                "has_cultural_metadata": False,
                "split": split,
                "processing_version": "0.4.0",
            }
        )
        canon_rows.append(
            {
                "research_track_id": tid,
                "dataset_version": "1.0",
                "source_track_id": str(1000 + i),
                "channels": 1,
                "audio_checksum": None,
                "valence": None,
                "arousal": None,
                "valence_raw": None,
                "arousal_raw": None,
            }
        )

    pd.DataFrame(p5_rows).to_parquet(base_dir / "data" / "processed" / "phase5_feature_inputs.parquet", index=False)
    pd.DataFrame(canon_rows).to_parquet(base_dir / "data" / "processed" / "canonical_tracks.parquet", index=False)

    assert main(["--base-dir", str(base_dir), "features", "inspect"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "extract", "--limit", "2", "--batch-size", "1"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "extract", "--resume", "--batch-size", "2"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "normalize"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "validate"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "report", "--label", "unit_test"]) == 0
    assert main(["--base-dir", str(base_dir), "features", "export"]) == 0

    contract_path = base_dir / "data" / "features" / "manifests" / "phase6_feature_input_contract.json"
    contract = json.loads(contract_path.read_text(encoding="utf-8"))
    assert contract["counts"]["total_unified_rows"] == 4
    assert contract["neural_embeddings"]["is_pretrained_neural"] is False
    assert (base_dir / "data" / "features" / "unified" / "phase6_feature_inputs.parquet").exists()
    assert (base_dir / "reports" / "feature_eda_summary.json").exists()
