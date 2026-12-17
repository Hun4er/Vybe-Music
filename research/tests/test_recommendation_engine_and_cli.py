from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd

from src.cli import main
from src.features.normalization import get_ordered_feature_columns
from src.recommendation.contracts import RecommendationRequest, RecommendationResponse, UnsupportedSeedResponse
from src.recommendation.engine import RecommendationEngine
from src.utils.config import RESEARCH_ROOT, load_pipeline_configs


def _build_synthetic_phase5_store(base_dir: Path) -> None:
    shutil.copytree(RESEARCH_ROOT / "configs", base_dir / "configs")
    froot = base_dir / "data" / "features"
    for sub in ("acoustic", "emotional", "temporal", "transitions", "embeddings", "unified", "manifests"):
        (froot / sub).mkdir(parents=True, exist_ok=True)
    (base_dir / "data" / "processed").mkdir(parents=True, exist_ok=True)
    (base_dir / "data" / "manifests").mkdir(parents=True, exist_ok=True)

    # Pull actual 212 feature column names from normalization rules + minimal realistic rows
    from src.features.emotional import summarize_track_emotion_trajectory

    rng = np.random.default_rng(7)
    # Build canonical track schema stub with 212 acoustic columns (matching extraction column names)
    cols_base = [
        "rms_mean", "rms_std", "rms_median", "rms_p10", "rms_p90", "rms_iqr", "rms_min", "rms_max",
        "rms_db_mean", "dynamic_range_db", "peak_amplitude", "crest_factor_linear", "crest_factor_db",
        "silence_ratio", "opening_rms_db", "closing_rms_db", "ending_minus_opening_rms_db",
        "zero_crossing_rate_mean", "zero_crossing_rate_std", "stereo_width_ratio", "is_stereo_input",
        "spectral_centroid_mean", "spectral_centroid_std", "spectral_centroid_median",
        "spectral_bandwidth_mean", "spectral_bandwidth_std", "spectral_rolloff_mean", "spectral_rolloff_std",
        "spectral_flatness_mean", "spectral_flatness_std", "spectral_flux_mean", "spectral_flux_std", "spectral_flux_p90",
        "harmonic_energy_ratio", "percussive_energy_ratio", "harmonic_to_percussive_ratio",
        "chroma_entropy_mean", "chroma_entropy_std", "estimated_key_index", "estimated_mode_major", "estimated_key_confidence",
        "tempo_bpm", "onset_strength_mean", "onset_strength_std", "onset_strength_max", "onset_density_per_sec",
        "beat_count", "beat_interval_mean", "beat_interval_std", "rhythmic_regularity", "tempo_stability",
        "temporal_window_count", "temporal_rms_db_std", "temporal_rms_db_range", "temporal_rms_db_slope",
        "temporal_centroid_std", "temporal_centroid_slope", "temporal_flatness_slope", "temporal_flux_window_p90",
        "third_rms_db_start", "third_rms_db_mid", "third_rms_db_end", "third_rms_db_end_minus_start",
        "third_centroid_end_minus_start", "third_flatness_end_minus_start", "third_chroma_entropy_end_minus_start",
    ]
    for b in range(7):
        cols_base.extend([f"spectral_contrast_mean_{b+1}", f"spectral_contrast_std_{b+1}"])
    for g in range(8):
        cols_base.extend([f"log_mel_band_mean_{g+1}", f"log_mel_band_std_{g+1}"])
    for m in range(20):
        cols_base.extend([f"mfcc_mean_{m+1}", f"mfcc_std_{m+1}", f"mfcc_delta_mean_{m+1}", f"mfcc_delta_std_{m+1}"])
    for c in range(12):
        cols_base.extend([f"chroma_mean_{c+1}", f"chroma_std_{c+1}"])
    for t in range(6):
        cols_base.extend([f"tonnetz_mean_{t+1}", f"tonnetz_std_{t+1}"])

    feat_cols = sorted(cols_base)
    assert len(feat_cols) == 212

    n_deam = 24
    n_fma = 6
    specs = []
    for i in range(n_deam):
        sp = "train" if i < 12 else ("validation" if i < 18 else "test")
        grp = "grp_dup_0" if i in (0, 1) else f"grp_d_{i}"
        specs.append((f"deam:{100 + i}", grp, "deam", sp, True))
    for i in range(n_fma):
        sp = "train" if i < 3 else ("validation" if i == 3 else "test")
        specs.append((f"fma_small:{200 + i}", f"grp_f_{i}", "fma_small", sp, False))

    ac_rows, nm_rows, tr_rows, em_rows, emb_rows, canon_rows = [], [], [], [], [], []
    for idx, (tid, grp, ds, sp, has_em) in enumerate(specs):
        signal_factor = (idx % 6) / 5.0
        raw_feats = {c: float(rng.normal(0.0, 0.2) + signal_factor * 0.5) for c in feat_cols}
        raw_feats["estimated_key_index"] = float(idx % 12)
        raw_feats["estimated_mode_major"] = float(idx % 2)
        raw_feats["estimated_key_confidence"] = 0.65 if idx % 3 != 0 else 0.15
        raw_feats["tempo_bpm"] = 100.0 + (idx % 5) * 10.0
        raw_feats["rhythmic_regularity"] = 0.8
        raw_feats["tempo_stability"] = 0.85
        raw_feats["rms_db_mean"] = -20.0 + signal_factor * 6.0
        for c in range(12):
            raw_feats[f"chroma_mean_{c+1}"] = float((idx + c) % 12) / 12.0

        meta = {
            "research_track_id": tid,
            "recording_group_id": grp,
            "dataset_id": ds,
            "dataset_version": "1.0",
            "source_track_id": tid.split(":")[1],
            "audio_checksum": f"chk_{idx}",
            "audio_duration": 45.0,
            "original_sample_rate": 44100,
            "analysis_sample_rate": 22050,
            "channel_count": 2,
            "dataset_split": sp,
            "feature_schema_version": "1.0.0",
            "extraction_pipeline_version": "0.5.0",
            "extraction_configuration_hash": "synhash",
            "processing_status": "valid",
            "feature_quality_flags": "clean" if idx % 4 != 0 else "low_key_confidence",
            "extraction_duration_seconds": 0.1,
            "created_at": "2026-12-17T00:00:00Z",
        }
        ac_rows.append({**meta, **raw_feats})
        nm_rows.append(
            {
                "research_track_id": tid,
                "recording_group_id": grp,
                "dataset_id": ds,
                "dataset_split": sp,
                "processing_status": "valid",
                "feature_schema_version": "1.0.0",
                **raw_feats,
            }
        )
        tr_row = {
            "research_track_id": tid,
            "recording_group_id": grp,
            "dataset_id": ds,
            "dataset_split": sp,
            "boundary_status": "true_boundary" if idx % 5 == 0 else "dataset_excerpt",
            "boundary_confidence": 0.95 if idx % 5 == 0 else 0.35,
            "opening_start_seconds": 0.0,
            "opening_end_seconds": 10.0,
            "closing_start_seconds": 35.0,
            "closing_end_seconds": 45.0,
            "va_start_valence": float(signal_factor - 0.5) if has_em else None,
            "va_start_arousal": float(signal_factor - 0.4) if has_em else None,
            "va_end_valence": float(signal_factor - 0.4) if has_em else None,
            "va_end_arousal": float(signal_factor - 0.3) if has_em else None,
        }
        for pre in ("opening", "closing"):
            tr_row[f"{pre}_rms_db_mean"] = -18.0 + signal_factor
            tr_row[f"{pre}_rms_db_std"] = 2.0
            tr_row[f"{pre}_silence_ratio"] = 0.05
            tr_row[f"{pre}_centroid_mean"] = 1800.0
            tr_row[f"{pre}_flatness_mean"] = 0.1
            tr_row[f"{pre}_onset_density"] = 2.5
            tr_row[f"{pre}_tempo_bpm"] = 110.0 + (idx % 3) * 10.0
            for m in range(8):
                tr_row[f"{pre}_mfcc_{m+1}_mean"] = float(signal_factor * (m + 1))
            for c in range(12):
                tr_row[f"{pre}_chroma_{c+1}_mean"] = float((c + idx) % 12) / 12.0
        tr_rows.append(tr_row)

        em_rows.append(
            summarize_track_emotion_trajectory(
                research_track_id=tid,
                recording_group_id=grp,
                dataset_id=ds,
                dataset_split=sp,
                static_valence=float(signal_factor * 1.4 - 0.7) if has_em else None,
                static_arousal=float(signal_factor * 1.2 - 0.6) if has_em else None,
                static_valence_raw=None,
                static_arousal_raw=None,
                dynamic_df=None,
            )
        )
        pca_vals = {f"emb_pca_{p+1}": float(rng.normal(0.0, 1.0)) for p in range(32)}
        emb_rows.append(
            {
                "research_track_id": tid,
                "recording_group_id": grp,
                "dataset_id": ds,
                "dataset_split": sp,
                "embedding_model_version": "engineered_pca_v1",
                "is_pretrained_neural": False,
                **pca_vals,
            }
        )
        canon_rows.append(
            {
                "research_track_id": tid,
                "title": f"Synth Track {idx}",
                "artists": [f"Artist {idx % 4}"],
                "genres": ["Electronic" if idx % 2 == 0 else "Rock"],
                "language": "en",
                "duration_seconds": 45.0,
            }
        )

    # Dynamic aligned windows for DEAM tracks
    al_rows = []
    for idx, (tid, grp, ds, sp, has_em) in enumerate(specs):
        if not has_em:
            continue
        for t_step in range(3):
            al_rows.append(
                {
                    "annotation_id": f"dyn_{idx}_{t_step}",
                    "research_track_id": tid,
                    "recording_group_id": grp,
                    "dataset_split": sp,
                    "time_offset_seconds": 15.0 + t_step * 0.5,
                    "window_start_seconds": 13.0 + t_step * 0.5,
                    "window_end_seconds": 15.0 + t_step * 0.5,
                    "causal_window": True,
                    "target_valence": 0.2,
                    "target_arousal": 0.1,
                    "target_valence_raw": 5.8,
                    "target_arousal_raw": 5.4,
                    "window_rms_db_mean": -18.0 + t_step,
                    "window_centroid_mean": 1700.0,
                    "window_flatness_mean": 0.1,
                    "window_rolloff_mean": 3400.0,
                    "window_mfcc_mean_1": -100.0,
                    "window_mfcc_mean_2": 80.0,
                    "window_mfcc_mean_3": 10.0,
                    "window_mfcc_mean_4": 5.0,
                    "window_mfcc_mean_5": 2.0,
                }
            )

    pd.DataFrame(ac_rows).to_parquet(froot / "acoustic" / "acoustic_features.parquet", index=False)
    pd.DataFrame(nm_rows).to_parquet(froot / "acoustic" / "normalized_features.parquet", index=False)
    pd.DataFrame(tr_rows).to_parquet(froot / "transitions" / "transition_features.parquet", index=False)
    pd.DataFrame(em_rows).to_parquet(froot / "emotional" / "emotional_trajectories.parquet", index=False)
    pd.DataFrame(al_rows).to_parquet(froot / "emotional" / "aligned_emotion_windows.parquet", index=False)
    pd.DataFrame(emb_rows).to_parquet(froot / "embeddings" / "baseline_pca_v1.parquet", index=False)
    pd.DataFrame(ac_rows)[["research_track_id"]].to_parquet(froot / "unified" / "phase6_feature_inputs.parquet", index=False)
    pd.DataFrame(canon_rows).to_parquet(base_dir / "data" / "processed" / "canonical_tracks.parquet", index=False)

    norm_params = {
        "feature_order": feat_cols,
        "normalization_version": "1.0.0",
    }
    (froot / "manifests" / "normalization_params.json").write_text(json.dumps(norm_params), encoding="utf-8")


def test_end_to_end_phase6_models_recommend_parity_duplicate_exclusion_and_cli(tmp_path: Path) -> None:
    base_dir = tmp_path / "research_p6"
    _build_synthetic_phase5_store(base_dir)

    assert main(["--base-dir", str(base_dir), "models", "inspect"]) == 0
    assert main(["--base-dir", str(base_dir), "models", "train-static"]) == 0
    assert main(["--base-dir", str(base_dir), "models", "train-dynamic"]) == 0
    assert main(["--base-dir", str(base_dir), "models", "evaluate"]) == 0
    assert main(["--base-dir", str(base_dir), "models", "predict"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "inspect"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "build-index"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "evaluate"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "benchmark"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "export"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "query", "--seed", "deam:100", "--top-k", "5"]) == 0
    assert main(["--base-dir", str(base_dir), "recommend", "query", "--seed", "unknown:999"]) == 2

    cfg = load_pipeline_configs(
        datasets_path=base_dir / "configs" / "datasets.yaml",
        preprocessing_path=base_dir / "configs" / "preprocessing.yaml",
        taxonomy_path=base_dir / "configs" / "mood_taxonomy.yaml",
        features_path=base_dir / "configs" / "features.yaml",
        embeddings_path=base_dir / "configs" / "embeddings.yaml",
        emotion_models_path=base_dir / "configs" / "emotion_models.yaml",
        similarity_path=base_dir / "configs" / "similarity.yaml",
        recommendation_path=base_dir / "configs" / "recommendation.yaml",
        evaluation_path=base_dir / "configs" / "evaluation.yaml",
    )
    engine = RecommendationEngine.from_base_dir(base_dir, cfg)

    # Seed `deam:100` shares `grp_dup_0` with `deam:101` -> duplicate recording group must be excluded
    resp = engine.query(RecommendationRequest(seed_recording_id="deam:100", top_k=5))
    assert isinstance(resp, RecommendationResponse)
    rec_ids = [c.candidate_recording_id for c in resp.recommendations]
    assert "deam:100" not in rec_ids
    assert "deam:101" not in rec_ids

    # Deterministic repeat ordering & exact vectorized vs single-pair parity
    resp2 = engine.query(RecommendationRequest(seed_recording_id="deam:100", top_k=5))
    assert isinstance(resp2, RecommendationResponse)
    assert [c.candidate_recording_id for c in resp2.recommendations] == rec_ids
    top1 = resp.recommendations[0]
    pair_cmp = engine.compare_pair(seed_id="deam:100", candidate_id=top1.candidate_recording_id)
    assert abs(top1.overall_compatibility_score - pair_cmp["forward"]["overall_compatibility_score"]) < 1e-6

    # Unknown seed returns structured unsupported payload
    unk = engine.query(RecommendationRequest(seed_recording_id="youtube:abc"))
    assert isinstance(unk, UnsupportedSeedResponse)
    assert unk.reason_code == "UNSUPPORTED_SEED_UNKNOWN_ID"
