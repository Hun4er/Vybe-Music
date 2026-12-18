from __future__ import annotations

import csv
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.storage.dynamic_repository import DynamicCatalogError, DynamicFeatureStore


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
class BaselineRepositorySnapshot:
    """Immutable cached Phase 5/6 baseline data used for fast atomic catalog refreshes."""

    base_dir_resolved: str
    baseline_count: int
    feature_schema_version: str
    feature_order: list[str]
    group_indices: dict[str, np.ndarray]
    track_ids: list[str]
    rec_groups: list[str]
    ds_ids: list[str]
    ds_splits: list[str]
    proc_statuses: list[str]
    q_flags: list[str]
    b_statuses: list[str]
    b_confs: np.ndarray
    norm_matrix: np.ndarray
    pca_matrix: np.ndarray
    chroma_matrix: np.ndarray
    tonnetz_matrix: np.ndarray
    est_key_idx: np.ndarray
    est_modes: np.ndarray
    est_key_confs: np.ndarray
    tempo_bpms: np.ndarray
    rhythm_regs: np.ndarray
    onset_dens: np.ndarray
    tempo_stabs: np.ndarray
    rms_means: np.ndarray
    tr_mean: np.ndarray
    tr_std: np.ndarray
    opening_vectors: np.ndarray
    closing_vectors: np.ndarray
    opening_sil: np.ndarray
    closing_sil: np.ndarray
    opening_tmp: np.ndarray
    closing_tmp: np.ndarray
    opening_emo: np.ndarray
    closing_emo: np.ndarray
    pred_valence: np.ndarray
    pred_arousal: np.ndarray
    has_pred_emotion: np.ndarray
    ood_warnings: np.ndarray
    reliability_tiers: list[str]
    unc_v: np.ndarray
    unc_a: np.ndarray
    em_ver: str
    h_val: np.ndarray
    h_aro: np.ndarray
    has_human: np.ndarray
    metadata_by_id: dict[str, dict[str, Any]]
    provider_status_by_id: dict[str, str]
    ambiguous_ids: set[str]
    all_canonical_ids: set[str]
    open_cols: list[str]
    close_cols: list[str]
    chroma_cols: list[str]
    tonnetz_cols: list[str]
    pca_cols: list[str]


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
    catalog_version: str = "baseline_v1"
    baseline_count: int = 0
    dynamic_count: int = 0
    partition_by_id: dict[str, str] = field(default_factory=dict)
    baseline_snapshot: BaselineRepositorySnapshot | None = field(default=None, repr=False)

    @classmethod
    def load(
        cls,
        base_dir: Path,
        *,
        baseline_snapshot: BaselineRepositorySnapshot | None = None,
    ) -> "FeatureRepository":
        root = Path(base_dir).resolve()
        snap = baseline_snapshot if (baseline_snapshot and baseline_snapshot.base_dir_resolved == str(root)) else None

        if snap is not None:
            feature_order = list(snap.feature_order)
            group_indices = snap.group_indices
            track_ids = list(snap.track_ids)
            id_to_idx = {tid: idx for idx, tid in enumerate(track_ids)}
            rec_groups = list(snap.rec_groups)
            ds_ids = list(snap.ds_ids)
            ds_splits = list(snap.ds_splits)
            proc_statuses = list(snap.proc_statuses)
            q_flags = list(snap.q_flags)
            b_statuses = list(snap.b_statuses)
            b_confs = snap.b_confs
            base_schema_ver = snap.feature_schema_version
            baseline_count = snap.baseline_count
            partition_by_id = {tid: "baseline" for tid in track_ids}

            norm_matrix = snap.norm_matrix
            pca_matrix = snap.pca_matrix
            chroma_matrix = snap.chroma_matrix
            tonnetz_matrix = snap.tonnetz_matrix
            est_key_idx = snap.est_key_idx
            est_modes = snap.est_modes
            est_key_confs = snap.est_key_confs
            tempo_bpms = snap.tempo_bpms
            rhythm_regs = snap.rhythm_regs
            onset_dens = snap.onset_dens
            tempo_stabs = snap.tempo_stabs
            rms_means = snap.rms_means
            tr_mean = snap.tr_mean
            tr_std = snap.tr_std
            opening_vectors = snap.opening_vectors
            closing_vectors = snap.closing_vectors
            opening_sil = snap.opening_sil
            closing_sil = snap.closing_sil
            opening_tmp = snap.opening_tmp
            closing_tmp = snap.closing_tmp
            opening_emo = snap.opening_emo
            closing_emo = snap.closing_emo
            pred_valence = snap.pred_valence
            pred_arousal = snap.pred_arousal
            has_pred_emotion = snap.has_pred_emotion
            ood_warnings = snap.ood_warnings
            reliability_tiers = list(snap.reliability_tiers)
            unc_v = snap.unc_v
            unc_a = snap.unc_a
            em_ver = snap.em_ver
            h_val = snap.h_val
            h_aro = snap.h_aro
            has_human = snap.has_human
            metadata_by_id = {k: dict(v) for k, v in snap.metadata_by_id.items()}
            provider_status_by_id = dict(snap.provider_status_by_id)
            ambiguous_ids = set(snap.ambiguous_ids)
            all_canonical_ids = set(snap.all_canonical_ids)
            open_cols = snap.open_cols
            close_cols = snap.close_cols
            chroma_cols = snap.chroma_cols
            tonnetz_cols = snap.tonnetz_cols
            pca_cols = snap.pca_cols
        else:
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
            feature_order = list(norm_params["feature_order"])

            ac_df = pd.read_parquet(ac_path).sort_values("research_track_id").reset_index(drop=True)
            track_ids = ac_df["research_track_id"].astype(str).tolist()
            id_to_idx = {tid: idx for idx, tid in enumerate(track_ids)}

            nm_df = pd.read_parquet(nm_path).set_index("research_track_id").loc[track_ids].reset_index()
            tr_df = pd.read_parquet(tr_path).set_index("research_track_id").loc[track_ids].reset_index()
            emb_df = pd.read_parquet(emb_path).set_index("research_track_id").loc[track_ids].reset_index()
            em_df = pd.read_parquet(froot / "emotional" / "emotional_trajectories.parquet").set_index("research_track_id").loc[track_ids].reset_index()

            canon_path = root / "data" / "processed" / "canonical_tracks.parquet"
            metadata_by_id = {}
            all_canonical_ids = set()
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

            provider_status_by_id = {}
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

            ambiguous_ids = set()
            unc_path = root / "data" / "manifests" / "uncertain_matches.csv"
            if unc_path.exists():
                with unc_path.open("r", encoding="utf-8") as fh:
                    for row in csv.DictReader(fh):
                        if row.get("track_a"):
                            ambiguous_ids.add(row["track_a"])
                        if row.get("track_b"):
                            ambiguous_ids.add(row["track_b"])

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

            base_trans_suffixes = (
                ["rms_db_mean", "rms_db_std", "centroid_mean", "flatness_mean", "onset_density"]
                + [f"mfcc_{i + 1}_mean" for i in range(8)]
                + [f"chroma_{i + 1}_mean" for i in range(12)]
            )
            open_cols = [f"opening_{s}" for s in base_trans_suffixes]
            close_cols = [f"closing_{s}" for s in base_trans_suffixes]
            open_raw = tr_df[open_cols].to_numpy(dtype=np.float64)
            close_raw = tr_df[close_cols].to_numpy(dtype=np.float64)
            comb = np.vstack([open_raw, close_raw])
            tr_mean = np.mean(comb, axis=0)
            tr_std = np.where(np.std(comb, axis=0) < 1e-8, 1.0, np.std(comb, axis=0))
            opening_vectors = (open_raw - tr_mean) / tr_std
            closing_vectors = (close_raw - tr_mean) / tr_std

            opening_emo = tr_df[["va_start_valence", "va_start_arousal"]].to_numpy(dtype=np.float64)
            closing_emo = tr_df[["va_end_valence", "va_end_arousal"]].to_numpy(dtype=np.float64)

            n = len(track_ids)
            baseline_count = n
            partition_by_id = {tid: "baseline" for tid in track_ids}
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

            rec_groups = ac_df["recording_group_id"].astype(str).tolist()
            ds_ids = ac_df["dataset_id"].astype(str).tolist()
            ds_splits = ac_df["dataset_split"].astype(str).tolist()
            proc_statuses = ac_df["processing_status"].astype(str).tolist()
            q_flags = ac_df["feature_quality_flags"].astype(str).tolist()
            b_statuses = tr_df["boundary_status"].astype(str).tolist()
            b_confs = tr_df["boundary_confidence"].to_numpy(dtype=np.float64)
            base_schema_ver = str(ac_df["feature_schema_version"].iloc[0]) if n else "1.0.0"

            est_key_idx = ac_df["estimated_key_index"].to_numpy(dtype=np.int64)
            est_modes = ac_df["estimated_mode_major"].to_numpy(dtype=np.int64)
            est_key_confs = ac_df["estimated_key_confidence"].to_numpy(dtype=np.float64)
            tempo_bpms = ac_df["tempo_bpm"].to_numpy(dtype=np.float64)
            rhythm_regs = ac_df["rhythmic_regularity"].to_numpy(dtype=np.float64)
            onset_dens = ac_df["onset_density_per_sec"].to_numpy(dtype=np.float64)
            tempo_stabs = ac_df["tempo_stability"].to_numpy(dtype=np.float64)
            rms_means = ac_df["rms_db_mean"].to_numpy(dtype=np.float64)
            closing_sil = tr_df["closing_silence_ratio"].to_numpy(dtype=np.float64)
            opening_sil = tr_df["opening_silence_ratio"].to_numpy(dtype=np.float64)
            closing_tmp = tr_df["closing_tempo_bpm"].to_numpy(dtype=np.float64)
            opening_tmp = tr_df["opening_tempo_bpm"].to_numpy(dtype=np.float64)

            snap = BaselineRepositorySnapshot(
                base_dir_resolved=str(root),
                baseline_count=baseline_count,
                feature_schema_version=base_schema_ver,
                feature_order=list(feature_order),
                group_indices=group_indices,
                track_ids=list(track_ids),
                rec_groups=list(rec_groups),
                ds_ids=list(ds_ids),
                ds_splits=list(ds_splits),
                proc_statuses=list(proc_statuses),
                q_flags=list(q_flags),
                b_statuses=list(b_statuses),
                b_confs=b_confs,
                norm_matrix=norm_matrix,
                pca_matrix=pca_matrix,
                chroma_matrix=chroma_matrix,
                tonnetz_matrix=tonnetz_matrix,
                est_key_idx=est_key_idx,
                est_modes=est_modes,
                est_key_confs=est_key_confs,
                tempo_bpms=tempo_bpms,
                rhythm_regs=rhythm_regs,
                onset_dens=onset_dens,
                tempo_stabs=tempo_stabs,
                rms_means=rms_means,
                tr_mean=tr_mean,
                tr_std=tr_std,
                opening_vectors=opening_vectors,
                closing_vectors=closing_vectors,
                opening_sil=opening_sil,
                closing_sil=closing_sil,
                opening_tmp=opening_tmp,
                closing_tmp=closing_tmp,
                opening_emo=opening_emo,
                closing_emo=closing_emo,
                pred_valence=pred_valence,
                pred_arousal=pred_arousal,
                has_pred_emotion=has_pred_emotion,
                ood_warnings=ood_warnings,
                reliability_tiers=list(reliability_tiers),
                unc_v=unc_v,
                unc_a=unc_a,
                em_ver=em_ver,
                h_val=h_val,
                h_aro=h_aro,
                has_human=has_human,
                metadata_by_id={k: dict(v) for k, v in metadata_by_id.items()},
                provider_status_by_id=dict(provider_status_by_id),
                ambiguous_ids=set(ambiguous_ids),
                all_canonical_ids=set(all_canonical_ids),
                open_cols=open_cols,
                close_cols=close_cols,
                chroma_cols=chroma_cols,
                tonnetz_cols=tonnetz_cols,
                pca_cols=pca_cols,
            )

        # Load active non-revoked dynamic catalog partition if present
        dyn_store = DynamicFeatureStore(root)
        catalog_version, dyn_tables = dyn_store.load_active_tables()
        dynamic_count = 0
        if dyn_tables is not None and not dyn_tables["metadata"].empty:
            d_meta = dyn_tables["metadata"]
            act_mask = d_meta["active"].astype(bool) & (~d_meta["revoked"].astype(bool))
            d_meta_act = d_meta[act_mask].sort_values("research_track_id").reset_index(drop=True)
            if not d_meta_act.empty:
                dyn_ids = d_meta_act["research_track_id"].astype(str).tolist()
                overlap = set(dyn_ids) & set(id_to_idx.keys())
                if overlap:
                    raise DynamicCatalogError(
                        f"Dynamic partition overlaps immutable baseline track IDs: {sorted(overlap)[:5]}"
                    )
                d_ac = dyn_tables["acoustic"].set_index("research_track_id").loc[dyn_ids].reset_index()
                d_nm = dyn_tables["normalized"].set_index("research_track_id").loc[dyn_ids].reset_index()
                d_emb = dyn_tables["embeddings"].set_index("research_track_id").loc[dyn_ids].reset_index()
                d_tr = dyn_tables["transitions"].set_index("research_track_id").loc[dyn_ids].reset_index()
                d_pr = dyn_tables["predictions"].set_index("research_track_id").loc[dyn_ids].reset_index()

                for ver_val in d_ac["feature_schema_version"].astype(str):
                    if ver_val != base_schema_ver:
                        raise DynamicCatalogError(
                            f"Dynamic partition schema mismatch '{ver_val}' != '{base_schema_ver}'"
                        )

                d_open_raw = d_tr[open_cols].to_numpy(dtype=np.float64)
                d_close_raw = d_tr[close_cols].to_numpy(dtype=np.float64)
                d_open_vec = (d_open_raw - tr_mean) / tr_std
                d_close_vec = (d_close_raw - tr_mean) / tr_std
                d_open_emo = d_tr[["va_start_valence", "va_start_arousal"]].to_numpy(dtype=np.float64)
                d_close_emo = d_tr[["va_end_valence", "va_end_arousal"]].to_numpy(dtype=np.float64)

                base_idx_offset = len(track_ids)
                for off, tid in enumerate(dyn_ids):
                    id_to_idx[tid] = base_idx_offset + off
                    partition_by_id[tid] = "dynamic"
                    all_canonical_ids.add(tid)
                track_ids.extend(dyn_ids)
                dynamic_count = len(dyn_ids)

                for rec in d_meta_act.itertuples(index=False):
                    tid = str(rec.research_track_id)
                    arts = rec.artists
                    gens = rec.genres
                    metadata_by_id[tid] = {
                        "title": str(rec.title),
                        "artists": [str(a) for a in (list(arts) if arts is not None else [])],
                        "album": str(rec.album) if rec.album is not None and pd.notna(rec.album) else None,
                        "genres": [str(g) for g in (list(gens) if gens is not None else [])],
                        "language": str(rec.language) if rec.language is not None and pd.notna(rec.language) else None,
                        "duration_seconds": float(rec.duration_seconds) if pd.notna(rec.duration_seconds) else None,
                        "audio_path": str(rec.audio_path) if pd.notna(rec.audio_path) else None,
                        "license": str(rec.license) if pd.notna(rec.license) else None,
                        "source_url": str(rec.source_url) if pd.notna(rec.source_url) else None,
                    }
                    prov_name = str(getattr(rec, "provider", "dynamic_catalog") or "dynamic_catalog")
                    provider_status_by_id[tid] = f"{prov_name}:verified"

                rec_groups.extend(d_ac["recording_group_id"].astype(str).tolist())
                ds_ids.extend(d_ac["dataset_id"].astype(str).tolist())
                ds_splits.extend(d_ac["dataset_split"].astype(str).tolist())
                proc_statuses.extend(d_ac["processing_status"].astype(str).tolist())
                q_flags.extend(d_ac["feature_quality_flags"].astype(str).tolist())
                b_statuses.extend(d_tr["boundary_status"].astype(str).tolist())
                b_confs = np.concatenate([b_confs, d_tr["boundary_confidence"].to_numpy(dtype=np.float64)])

                norm_matrix = np.vstack([norm_matrix, d_nm[feature_order].to_numpy(dtype=np.float64)])
                pca_matrix = np.vstack([pca_matrix, d_emb[pca_cols].to_numpy(dtype=np.float64)])
                chroma_matrix = np.vstack([chroma_matrix, d_ac[chroma_cols].to_numpy(dtype=np.float64)])
                tonnetz_matrix = np.vstack([tonnetz_matrix, d_ac[tonnetz_cols].to_numpy(dtype=np.float64)])
                est_key_idx = np.concatenate([est_key_idx, d_ac["estimated_key_index"].to_numpy(dtype=np.int64)])
                est_modes = np.concatenate([est_modes, d_ac["estimated_mode_major"].to_numpy(dtype=np.int64)])
                est_key_confs = np.concatenate([est_key_confs, d_ac["estimated_key_confidence"].to_numpy(dtype=np.float64)])
                tempo_bpms = np.concatenate([tempo_bpms, d_ac["tempo_bpm"].to_numpy(dtype=np.float64)])
                rhythm_regs = np.concatenate([rhythm_regs, d_ac["rhythmic_regularity"].to_numpy(dtype=np.float64)])
                onset_dens = np.concatenate([onset_dens, d_ac["onset_density_per_sec"].to_numpy(dtype=np.float64)])
                tempo_stabs = np.concatenate([tempo_stabs, d_ac["tempo_stability"].to_numpy(dtype=np.float64)])
                rms_means = np.concatenate([rms_means, d_ac["rms_db_mean"].to_numpy(dtype=np.float64)])

                closing_vectors = np.vstack([closing_vectors, d_close_vec])
                opening_vectors = np.vstack([opening_vectors, d_open_vec])
                closing_sil = np.concatenate([closing_sil, d_tr["closing_silence_ratio"].to_numpy(dtype=np.float64)])
                opening_sil = np.concatenate([opening_sil, d_tr["opening_silence_ratio"].to_numpy(dtype=np.float64)])
                closing_tmp = np.concatenate([closing_tmp, d_tr["closing_tempo_bpm"].to_numpy(dtype=np.float64)])
                opening_tmp = np.concatenate([opening_tmp, d_tr["opening_tempo_bpm"].to_numpy(dtype=np.float64)])
                closing_emo = np.vstack([closing_emo, d_close_emo])
                opening_emo = np.vstack([opening_emo, d_open_emo])

                d_pv = d_pr["predicted_valence"].to_numpy(dtype=np.float64)
                d_pa = d_pr["predicted_arousal"].to_numpy(dtype=np.float64)
                pred_valence = np.concatenate([pred_valence, d_pv])
                pred_arousal = np.concatenate([pred_arousal, d_pa])
                has_pred_emotion = np.concatenate([has_pred_emotion, np.isfinite(d_pv) & np.isfinite(d_pa)])
                ood_warnings = np.concatenate([ood_warnings, d_pr["ood_warning"].astype(bool).to_numpy()])
                reliability_tiers.extend(d_pr["reliability_tier"].astype(str).tolist())
                unc_v = np.concatenate([unc_v, d_pr["uncertainty_valence_margin"].to_numpy(dtype=np.float64)])
                unc_a = np.concatenate([unc_a, d_pr["uncertainty_arousal_margin"].to_numpy(dtype=np.float64)])

                d_hv = d_pr["human_valence"].to_numpy(dtype=np.float64)
                d_ha = d_pr["human_arousal"].to_numpy(dtype=np.float64)
                h_val = np.concatenate([h_val, d_hv])
                h_aro = np.concatenate([h_aro, d_ha])
                has_human = np.concatenate([has_human, np.isfinite(d_hv) & np.isfinite(d_ha)])

        return cls(
            track_ids=track_ids,
            id_to_idx=id_to_idx,
            recording_group_ids=rec_groups,
            dataset_ids=ds_ids,
            dataset_splits=ds_splits,
            processing_statuses=proc_statuses,
            quality_flags=q_flags,
            boundary_statuses=b_statuses,
            boundary_confidences=b_confs,
            feature_schema_version=base_schema_ver,
            feature_order=feature_order,
            group_indices=group_indices,
            norm_matrix=norm_matrix,
            pca_matrix=pca_matrix,
            chroma_matrix=chroma_matrix,
            tonnetz_matrix=tonnetz_matrix,
            estimated_key_indices=est_key_idx,
            estimated_modes=est_modes,
            estimated_key_confs=est_key_confs,
            tempo_bpms=tempo_bpms,
            rhythmic_regularities=rhythm_regs,
            onset_densities=onset_dens,
            tempo_stabilities=tempo_stabs,
            rms_db_means=rms_means,
            closing_vectors=closing_vectors,
            opening_vectors=opening_vectors,
            closing_silence=closing_sil,
            opening_silence=opening_sil,
            closing_tempo=closing_tmp,
            opening_tempo=opening_tmp,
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
            catalog_version=catalog_version,
            baseline_count=baseline_count,
            dynamic_count=dynamic_count,
            partition_by_id=partition_by_id,
            baseline_snapshot=snap,
        )
