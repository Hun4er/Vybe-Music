from __future__ import annotations

import csv
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd


def classify_acoustic_feature_group(col: str) -> str:
    if col.startswith(
        (
            "rms_",
            "dynamic_range_",
            "peak_amplitude",
            "crest_factor_",
            "silence_ratio",
            "opening_rms",
            "closing_rms",
            "ending_minus_opening",
            "zero_crossing_",
            "stereo_width",
            "is_stereo",
        )
    ):
        return "dynamics"
    if col.startswith(("tempo_", "onset_", "beat_", "rhythmic_")):
        return "rhythm"
    if col.startswith(("spectral_", "log_mel_", "mfcc_")):
        return "spectral_timbral"
    if col.startswith(
        (
            "harmonic_",
            "percussive_",
            "chroma_",
            "tonnetz_",
            "estimated_key",
            "estimated_mode",
        )
    ):
        return "harmonic"
    if col.startswith(("temporal_", "third_")):
        return "temporal"
    return "other"


@dataclass
class FeatureRepository:
    """
    In-memory vectorized read-only feature & prediction store keyed by research_track_id.
    Loads Parquet feature tables, transition boundaries, static emotion predictions, metadata,
    and provider mappings ONCE so warm recommendation queries decode zero audio.
    """

    track_ids: list[str]
    id_to_idx: dict[str, int]
    recording_group_ids: list[str]
    dataset_ids: list[str]
    dataset_splits: list[str]
    processing_statuses: list[str]
    quality_flags: list[str]
    boundary_statuses: list[str]
    boundary_confidences: np.ndarray
    feature_schema_version: str

    feature_order: list[str]
    group_indices: dict[str, np.ndarray]
    norm_matrix: np.ndarray  # (N, 212)
    pca_matrix: np.ndarray  # (N, 32)
    chroma_matrix: np.ndarray  # (N, 12) raw
    tonnetz_matrix: np.ndarray  # (N, 6) raw
    estimated_key_indices: np.ndarray  # (N,) int
    estimated_modes: np.ndarray  # (N,) int
    estimated_key_confs: np.ndarray  # (N,) float
    tempo_bpms: np.ndarray  # (N,) float
    rhythmic_regularities: np.ndarray  # (N,) float
    onset_densities: np.ndarray  # (N,) float
    tempo_stabilities: np.ndarray  # (N,) float
    rms_db_means: np.ndarray  # (N,) float

    # Directional transition raw opening/closing matrices (N, 27) + DEAM endpoints (N, 2)
    closing_vectors: np.ndarray
    opening_vectors: np.ndarray
    closing_silence: np.ndarray
    opening_silence: np.ndarray
    closing_tempo: np.ndarray
    opening_tempo: np.ndarray
    closing_emo: np.ndarray  # (N, 2) [end_v, end_a] or NaN
    opening_emo: np.ndarray  # (N, 2) [start_v, start_a] or NaN

    # Emotion representations
    pred_valence: np.ndarray
    pred_arousal: np.ndarray
    has_pred_emotion: np.ndarray
    ood_warnings: np.ndarray
    reliability_tiers: list[str]
    uncertainty_val_margins: np.ndarray
    uncertainty_aro_margins: np.ndarray
    emotion_model_version: str
    human_valence: np.ndarray
    human_arousal: np.ndarray
    has_human_emotion: np.ndarray

    metadata_by_id: dict[str, dict[str, Any]]
    provider_status_by_id: dict[str, str]
    ambiguous_track_ids: set[str]
    all_canonical_ids: set[str]

    @classmethod
    def load(cls, base_dir: Path) -> "FeatureRepository":
        root = Path(base_dir)
        froot = root / "data" / "features"
        unified_path = froot / "unified" / "phase6_feature_inputs.parquet"
        ac_path = froot / "acoustic" / "acoustic_features.parquet"
        nm_path = froot / "acoustic" / "normalized_features.parquet"
        tr_path = froot / "transitions" / "transition_features.parquet"
        emb_path = froot / "embeddings" / "baseline_pca_v1.parquet"
        norm_params_path = froot / "manifests" / "normalization_params.json"
        pred_path = root / "data" / "predictions" / "static_emotion_predictions.parquet"

        for p in (unified_path, ac_path, nm_path, tr_path, emb_path, norm_params_path):
            if not p.exists():
                raise FileNotFoundError(f"Required Phase 5 artifact missing: {p}")

        norm_params = json.loads(norm_params_path.read_text(encoding="utf-8"))
        feature_order: list[str] = list(norm_params["feature_order"])

        ac_df = pd.read_parquet(ac_path).sort_values("research_track_id").reset_index(drop=True)
        track_ids = ac_df["research_track_id"].astype(str).tolist()
        id_to_idx = {tid: idx for idx, tid in enumerate(track_ids)}

        nm_df = pd.read_parquet(nm_path).set_index("research_track_id").loc[track_ids].reset_index()
        tr_df = pd.read_parquet(tr_path).set_index("research_track_id").loc[track_ids].reset_index()
        emb_df = pd.read_parquet(emb_path).set_index("research_track_id").loc[track_ids].reset_index()
        em_df = pd.read_parquet(froot / "emotional" / "emotional_trajectories.parquet").set_index("research_track_id").loc[track_ids].reset_index()

        # Optional Phase 4 canonical metadata (title/artists/genres/duration) & provider mapping status
        canon_path = root / "data" / "processed" / "canonical_tracks.parquet"
        metadata_by_id: dict[str, dict[str, Any]] = {}
        all_canonical_ids: set[str] = set()
        if canon_path.exists():
            import pyarrow.parquet as pq

            avail_cols = set(pq.read_schema(canon_path).names)
            want_cols = [
                "research_track_id",
                "title",
                "artists",
                "genres",
                "language",
                "duration_seconds",
                "album",
                "audio_path",
                "license",
                "source_url",
            ]
            read_cols = [c for c in want_cols if c in avail_cols]
            cdf = pd.read_parquet(canon_path, columns=read_cols)
            all_canonical_ids = set(cdf["research_track_id"].astype(str))
            for rec in cdf.itertuples(index=False):
                tid = str(rec.research_track_id)
                artists_val = getattr(rec, "artists", None)
                genres_val = getattr(rec, "genres", None)
                artists = list(artists_val) if artists_val is not None else []
                genres = list(genres_val) if genres_val is not None else []
                lang_val = getattr(rec, "language", None)
                dur_val = getattr(rec, "duration_seconds", None)
                alb_val = getattr(rec, "album", None)
                ap_val = getattr(rec, "audio_path", None)
                lic_val = getattr(rec, "license", None)
                url_val = getattr(rec, "source_url", None)
                metadata_by_id[tid] = {
                    "title": str(getattr(rec, "title", tid)),
                    "artists": [str(a) for a in artists],
                    "album": str(alb_val) if alb_val is not None and pd.notna(alb_val) else None,
                    "genres": [str(g) for g in genres],
                    "language": str(lang_val) if lang_val is not None and pd.notna(lang_val) else None,
                    "duration_seconds": float(dur_val) if dur_val is not None and pd.notna(dur_val) else None,
                    "audio_path": str(ap_val) if ap_val is not None and pd.notna(ap_val) else None,
                    "license": str(lic_val) if lic_val is not None and pd.notna(lic_val) else None,
                    "source_url": str(url_val) if url_val is not None and pd.notna(url_val) else None,
                }

        provider_status_by_id: dict[str, str] = {}
        pm_path = root / "data" / "manifests" / "provider_mappings.json"
        if pm_path.exists():
            raw_pm = json.loads(pm_path.read_text(encoding="utf-8"))
            if isinstance(raw_pm, list):
                for entry in raw_pm:
                    tid = str(entry.get("research_track_id") or "")
                    if tid:
                        prov = entry.get("provider", "research_dataset")
                        st = entry.get("match_status", "verified")
                        provider_status_by_id[tid] = f"{prov}:{st}"

        ambiguous_ids: set[str] = set()
        unc_path = root / "data" / "manifests" / "uncertain_matches.csv"
        if unc_path.exists():
            with unc_path.open("r", encoding="utf-8") as fh:
                for row in csv.DictReader(fh):
                    if row.get("track_a"):
                        ambiguous_ids.add(row["track_a"])
                    if row.get("track_b"):
                        ambiguous_ids.add(row["track_b"])

        # Group indices
        group_buckets: dict[str, list[int]] = {
            "spectral_timbral": [],
            "dynamics": [],
            "harmonic": [],
            "rhythm": [],
            "temporal": [],
        }
        for col_i, col_name in enumerate(feature_order):
            grp = classify_acoustic_feature_group(col_name)
            if grp in group_buckets:
                group_buckets[grp].append(col_i)
        group_indices = {k: np.array(v, dtype=np.int64) for k, v in group_buckets.items()}

        norm_matrix = nm_df[feature_order].to_numpy(dtype=np.float64)
        pca_cols = sorted(
            [c for c in emb_df.columns if c.startswith("emb_pca_")],
            key=lambda s: int(s.split("_")[-1]),
        )
        pca_matrix = emb_df[pca_cols].to_numpy(dtype=np.float64)

        chroma_cols = [f"chroma_mean_{i + 1}" for i in range(12)]
        tonnetz_cols = [f"tonnetz_mean_{i + 1}" for i in range(6)]
        chroma_matrix = ac_df[chroma_cols].to_numpy(dtype=np.float64)
        tonnetz_matrix = ac_df[tonnetz_cols].to_numpy(dtype=np.float64)

        # Transition directional matrices (25 continuous + 2 separate tempo/silence)
        base_trans_suffixes = (
            ["rms_db_mean", "rms_db_std", "centroid_mean", "flatness_mean", "onset_density"]
            + [f"mfcc_{i + 1}_mean" for i in range(8)]
            + [f"chroma_{i + 1}_mean" for i in range(12)]
        )
        open_cols = [f"opening_{s}" for s in base_trans_suffixes]
        close_cols = [f"closing_{s}" for s in base_trans_suffixes]
        open_raw = tr_df[open_cols].to_numpy(dtype=np.float64)
        close_raw = tr_df[close_cols].to_numpy(dtype=np.float64)
        # Standardize across combined boundary pool purely for metric scale balance
        comb = np.vstack([open_raw, close_raw])
        tr_mean = np.mean(comb, axis=0)
        tr_std = np.where(np.std(comb, axis=0) < 1e-8, 1.0, np.std(comb, axis=0))
        opening_vectors = (open_raw - tr_mean) / tr_std
        closing_vectors = (close_raw - tr_mean) / tr_std

        opening_emo = tr_df[["va_start_valence", "va_start_arousal"]].to_numpy(dtype=np.float64)
        closing_emo = tr_df[["va_end_valence", "va_end_arousal"]].to_numpy(dtype=np.float64)

        n = len(track_ids)
        if pred_path.exists():
            pr_df = pd.read_parquet(pred_path).set_index("research_track_id").loc[track_ids].reset_index()
            pred_valence = pr_df["predicted_valence"].to_numpy(dtype=np.float64)
            pred_arousal = pr_df["predicted_arousal"].to_numpy(dtype=np.float64)
            has_pred_emotion = np.isfinite(pred_valence) & np.isfinite(pred_arousal)
            ood_warnings = pr_df["ood_warning"].astype(bool).to_numpy()
            reliability_tiers = pr_df["reliability_tier"].astype(str).tolist()
            unc_v = pr_df["uncertainty_valence_margin"].to_numpy(dtype=np.float64)
            unc_a = pr_df["uncertainty_arousal_margin"].to_numpy(dtype=np.float64)
            em_ver = str(pr_df["valence_model_version"].iloc[0]) if n else "none"
        else:
            pred_valence = np.full(n, np.nan, dtype=np.float64)
            pred_arousal = np.full(n, np.nan, dtype=np.float64)
            has_pred_emotion = np.zeros(n, dtype=bool)
            ood_warnings = np.ones(n, dtype=bool)
            reliability_tiers = ["unavailable"] * n
            unc_v = np.full(n, 1.0, dtype=np.float64)
            unc_a = np.full(n, 1.0, dtype=np.float64)
            em_ver = "unavailable"

        h_val = em_df["static_valence"].to_numpy(dtype=np.float64)
        h_aro = em_df["static_arousal"].to_numpy(dtype=np.float64)
        has_human = np.isfinite(h_val) & np.isfinite(h_aro)

        return cls(
            track_ids=track_ids,
            id_to_idx=id_to_idx,
            recording_group_ids=ac_df["recording_group_id"].astype(str).tolist(),
            dataset_ids=ac_df["dataset_id"].astype(str).tolist(),
            dataset_splits=ac_df["dataset_split"].astype(str).tolist(),
            processing_statuses=ac_df["processing_status"].astype(str).tolist(),
            quality_flags=ac_df["feature_quality_flags"].astype(str).tolist(),
            boundary_statuses=tr_df["boundary_status"].astype(str).tolist(),
            boundary_confidences=tr_df["boundary_confidence"].to_numpy(dtype=np.float64),
            feature_schema_version=str(ac_df["feature_schema_version"].iloc[0]) if n else "1.0.0",
            feature_order=feature_order,
            group_indices=group_indices,
            norm_matrix=norm_matrix,
            pca_matrix=pca_matrix,
            chroma_matrix=chroma_matrix,
            tonnetz_matrix=tonnetz_matrix,
            estimated_key_indices=ac_df["estimated_key_index"].to_numpy(dtype=np.int64),
            estimated_modes=ac_df["estimated_mode_major"].to_numpy(dtype=np.int64),
            estimated_key_confs=ac_df["estimated_key_confidence"].to_numpy(dtype=np.float64),
            tempo_bpms=ac_df["tempo_bpm"].to_numpy(dtype=np.float64),
            rhythmic_regularities=ac_df["rhythmic_regularity"].to_numpy(dtype=np.float64),
            onset_densities=ac_df["onset_density_per_sec"].to_numpy(dtype=np.float64),
            tempo_stabilities=ac_df["tempo_stability"].to_numpy(dtype=np.float64),
            rms_db_means=ac_df["rms_db_mean"].to_numpy(dtype=np.float64),
            closing_vectors=closing_vectors,
            opening_vectors=opening_vectors,
            closing_silence=tr_df["closing_silence_ratio"].to_numpy(dtype=np.float64),
            opening_silence=tr_df["opening_silence_ratio"].to_numpy(dtype=np.float64),
            closing_tempo=tr_df["closing_tempo_bpm"].to_numpy(dtype=np.float64),
            opening_tempo=tr_df["opening_tempo_bpm"].to_numpy(dtype=np.float64),
            closing_emo=closing_emo,
            opening_emo=opening_emo,
            pred_valence=pred_valence,
            pred_arousal=pred_arousal,
            has_pred_emotion=has_pred_emotion,
            ood_warnings=ood_warnings,
            reliability_tiers=reliability_tiers,
            uncertainty_val_margins=unc_v,
            uncertainty_aro_margins=unc_a,
            emotion_model_version=em_ver,
            human_valence=h_val,
            human_arousal=h_aro,
            has_human_emotion=has_human,
            metadata_by_id=metadata_by_id,
            provider_status_by_id=provider_status_by_id,
            ambiguous_track_ids=ambiguous_ids,
            all_canonical_ids=all_canonical_ids,
        )
