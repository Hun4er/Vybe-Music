from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.models.baselines import MeanEmotionBaseline
from src.models.emotion_dynamic import RAW_CAUSAL_COLS, build_causal_window_features
from src.models.model_registry import (
    UntrustedModelArtifactError,
    load_trusted_model_artifact,
    save_model_artifact,
)
from src.models.uncertainty import FeatureDistributionMonitor, estimate_prediction_uncertainty


def test_mean_baseline_and_trusted_model_registry_checksum_and_path_guards(tmp_path: Path) -> None:
    X_tr = np.array([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]])
    y_tr = np.array([-0.2, 0.0, 0.5])
    base = MeanEmotionBaseline().fit(X_tr, y_tr)
    preds = base.predict(np.zeros((4, 2)))
    assert np.allclose(preds, np.mean(y_tr))

    art_path, man_path = save_model_artifact(
        base_dir=tmp_path,
        model_id="test_ridge",
        model_version="0.6.0",
        target_name="valence",
        model_type="Ridge",
        bundle={"estimator": base, "feature_columns": ["f1", "f2"]},
        manifest_fields={"feature_schema_version": "1.0.0", "feature_column_order": ["f1", "f2"]},
    )
    loaded, man = load_trusted_model_artifact(
        base_dir=tmp_path,
        manifest_path=man_path,
        expected_feature_schema_version="1.0.0",
        expected_feature_order=["f1", "f2"],
    )
    assert man["model_id"] == "test_ridge"
    assert np.allclose(loaded["estimator"].predict(np.zeros((2, 2))), np.mean(y_tr))

    # Schema mismatch raises ValueError cleanly
    with pytest.raises(ValueError, match="Feature schema mismatch"):
        load_trusted_model_artifact(base_dir=tmp_path, manifest_path=man_path, expected_feature_schema_version="2.0.0")

    # Tampered model artifact bytes fail SHA-256 verification
    art_path.write_bytes(b"corrupted_bytes")
    with pytest.raises(UntrustedModelArtifactError, match="Checksum mismatch"):
        load_trusted_model_artifact(base_dir=tmp_path, manifest_path=man_path)

    # Path outside trusted models directory is blocked
    outside = tmp_path / "evil_manifest.json"
    outside.write_text(json.dumps({"artifact_relative_path": "../secret.joblib"}), encoding="utf-8")
    with pytest.raises(UntrustedModelArtifactError, match="not inside trusted models dir"):
        load_trusted_model_artifact(base_dir=tmp_path, manifest_path=outside)


def test_ood_monitor_uncertainty_tiers_and_causal_dynamic_no_future_leakage() -> None:
    rng = np.random.default_rng(42)
    X_train = rng.normal(0.0, 1.0, size=(100, 4))
    mon = FeatureDistributionMonitor.fit(X_train, ["a", "b", "c", "d"], ood_percentile=95.0)
    in_dist = float(mon.distance(np.zeros((1, 4)))[0])
    far_ood = float(mon.distance(np.full((1, 4), 5.0))[0])
    assert far_ood > mon.ood_threshold > in_dist

    u_high = estimate_prediction_uncertainty(
        validation_abs_p90=0.30,
        validation_rmse=0.20,
        ood_distance=in_dist,
        ood_threshold=mon.ood_threshold,
        quality_flags="clean",
        estimated_key_confidence=0.60,
    )
    u_low = estimate_prediction_uncertainty(
        validation_abs_p90=0.30,
        validation_rmse=0.20,
        ood_distance=far_ood,
        ood_threshold=mon.ood_threshold,
        quality_flags="unreliable_rhythm_weak_percussion",
        estimated_key_confidence=0.10,
    )
    assert u_high["reliability_tier"] == "high" and u_high["ood_warning"] is False
    assert u_low["reliability_tier"] == "low" and u_low["ood_warning"] is True
    assert u_low["estimated_abs_error_margin"] > u_high["estimated_abs_error_margin"]

    # Causal dynamic feature construction must never leak future timestamps into earlier frames
    base_rows = []
    for step, ts in enumerate([15.0, 15.5, 16.0]):
        r = {
            "annotation_id": f"a-{step}",
            "research_track_id": "deam:10",
            "recording_group_id": "g10",
            "dataset_split": "train",
            "time_offset_seconds": ts,
            "target_valence": 0.1 * step,
            "target_arousal": 0.2,
        }
        for c_i, c in enumerate(RAW_CAUSAL_COLS):
            r[c] = float(step + 1) * (c_i + 1)
        base_rows.append(r)

    df_orig = pd.DataFrame(base_rows)
    df_mutated_future = df_orig.copy()
    # Wildly change t=16.0 future row; t=15.0 & t=15.5 causal features must remain bitwise identical
    for c in RAW_CAUSAL_COLS:
        df_mutated_future.loc[2, c] = 9999.0

    c1, _, causal_cols = build_causal_window_features(df_orig)
    c2, _, _ = build_causal_window_features(df_mutated_future)
    assert np.allclose(
        c1.iloc[:2][causal_cols].to_numpy(dtype=np.float64),
        c2.iloc[:2][causal_cols].to_numpy(dtype=np.float64),
    )
