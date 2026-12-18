from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.features.acoustic import extract_single_track_features
from src.features.transforms import FrozenFeatureTransformer
from src.models.model_registry import load_trusted_model_artifact
from src.models.prediction import _build_input_matrix
from src.models.uncertainty import estimate_prediction_uncertainty
from src.serving.engine_loader import _load_configs_for_base_dir, classify_license_permissions
from src.utils.config import compute_config_hash
from src.utils.resources import HardwareLimits, ResourceGuard


class DynamicAuthorizationError(PermissionError):
    """Raised when license, provider ToS, or explicit analysis permissions fail closed."""


class DynamicPathSecurityError(ValueError):
    """Raised when an audio file path escapes the permitted research/approved directory."""


@dataclass
class DynamicTrackRequest:
    research_track_id: str
    canonical_recording_id: str
    recording_group_id: str
    dataset_id: str
    source_track_id: str
    title: str
    artists: list[str] = field(default_factory=list)
    album: str | None = None
    genres: list[str] = field(default_factory=list)
    language: str | None = None
    audio_path: str = ""
    license: str | None = None
    source_url: str | None = None
    provider: str = "fma_small"
    provider_external_id: str = ""
    mbid: str | None = None
    isrc: str | None = None
    is_full_track: bool = False
    audio_analysis_allowed: bool = False
    expected_checksum: str | None = None
    feature_schema_version: str = "1.0.0"


@dataclass
class DynamicTrackBundle:
    research_track_id: str
    canonical_recording_id: str
    acoustic_row: dict[str, Any]
    normalized_row: dict[str, Any]
    embedding_row: dict[str, Any]
    transition_row: dict[str, Any]
    emotional_row: dict[str, Any]
    prediction_row: dict[str, Any]
    metadata_row: dict[str, Any]
    stage_timings_sec: dict[str, float]
    peak_rss_mb: float


def compute_sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def validate_authorized_audio_path(audio_path: str | Path, allowed_root: Path) -> Path:
    """
    Strictly validates that an audio path contains no traversal or NUL bytes and resolves
    strictly inside `allowed_root` after resolving symlinks.
    """
    raw = str(audio_path or "")
    if not raw or "\x00" in raw:
        raise DynamicPathSecurityError("Empty or null-byte audio path rejected.")
    candidate = Path(raw)
    if ".." in candidate.parts:
        raise DynamicPathSecurityError(f"Path traversal component rejected: {raw}")

    root_resolved = Path(allowed_root).resolve()
    if candidate.is_absolute():
        full_candidate = candidate
    else:
        rel_try = root_resolved / candidate
        base_candidate = root_resolved.parent.parent / candidate
        full_candidate = rel_try if rel_try.exists() else base_candidate
    resolved = full_candidate.resolve()
    if not resolved.is_relative_to(root_resolved):
        raise DynamicPathSecurityError(
            f"Audio path escapes approved containment directory: {resolved} is not under {root_resolved}"
        )
    if not resolved.is_file():
        raise FileNotFoundError(f"Authorized audio file does not exist: {resolved}")
    return resolved


def validate_dynamic_authorization(req: DynamicTrackRequest) -> dict[str, Any]:
    """Fail-closed gate verifying provider ToS and Creative Commons/Public Domain license."""
    if not req.audio_analysis_allowed:
        raise DynamicAuthorizationError("audio_analysis_allowed flag is False; fail-closed refusal.")
    prov_lower = req.provider.strip().lower()
    if prov_lower in ("youtube", "spotify", "apple", "soundcloud_unofficial"):
        raise DynamicAuthorizationError(f"Audio extraction strictly forbidden for provider '{req.provider}'.")

    perms = classify_license_permissions(
        req.license,
        req.dataset_id,
        artists=req.artists,
        title=req.title,
        source_url=req.source_url,
    )
    if not perms.get("local_research_playable"):
        raise DynamicAuthorizationError(
            f"Recording '{req.research_track_id}' rejected by fail-closed license gate: {perms.get('license_notes')}"
        )
    return perms


class DynamicAcousticExtractor:
    """
    Reuses the exact Phase 5 single-decode extractor + frozen normalization + frozen PCA-32 +
    frozen Phase 6 HGB static emotion models (no retraining, no schema drift).
    """

    def __init__(
        self,
        *,
        base_dir: Path,
        configs: dict[str, Any],
        transformer: FrozenFeatureTransformer,
        val_bundle: dict[str, Any],
        val_manifest: dict[str, Any],
        aro_bundle: dict[str, Any],
        aro_manifest: dict[str, Any],
    ) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.configs = configs
        self.features_cfg = configs.get("features") or {}
        self.config_hash = compute_config_hash({"features": self.features_cfg})
        self.transformer = transformer
        self.val_bundle = val_bundle
        self.val_manifest = val_manifest
        self.aro_bundle = aro_bundle
        self.aro_manifest = aro_manifest

    @classmethod
    def load(cls, base_dir: Path) -> "DynamicAcousticExtractor":
        root = Path(base_dir).resolve()
        configs = _load_configs_for_base_dir(root)
        transformer = FrozenFeatureTransformer.load(root)
        em_cfg = configs.get("emotion_models") or {}
        model_ver = str(em_cfg.get("model_suite_version", "0.6.0"))
        manifests_dir = root / "models" / "manifests"
        val_man_path = manifests_dir / f"static_emotion_best_valence_{model_ver}_manifest.json"
        aro_man_path = manifests_dir / f"static_emotion_best_arousal_{model_ver}_manifest.json"
        val_bundle, val_man = load_trusted_model_artifact(
            base_dir=root,
            manifest_path=val_man_path,
            expected_feature_schema_version=transformer.feature_schema_version,
            expected_feature_order=transformer.feature_order,
        )
        aro_bundle, aro_man = load_trusted_model_artifact(
            base_dir=root,
            manifest_path=aro_man_path,
            expected_feature_schema_version=transformer.feature_schema_version,
            expected_feature_order=transformer.feature_order,
        )
        return cls(
            base_dir=root,
            configs=configs,
            transformer=transformer,
            val_bundle=val_bundle,
            val_manifest=val_man,
            aro_bundle=aro_bundle,
            aro_manifest=aro_man,
        )

    def extract_recording(
        self,
        req: DynamicTrackRequest,
        *,
        allowed_audio_root: Path | None = None,
        guard: ResourceGuard | None = None,
        dynamic_df: pd.DataFrame | None = None,
        static_valence_override: float | None = None,
        static_arousal_override: float | None = None,
        split_override: str = "dynamic",
    ) -> DynamicTrackBundle:
        res_guard = guard or ResourceGuard(limits=HardwareLimits(), target_path=self.base_dir)
        res_guard.check_memory()
        res_guard.check_disk(required_bytes=50 * 1024 * 1024)

        perms = validate_dynamic_authorization(req)
        containment_root = (
            Path(allowed_audio_root).resolve()
            if allowed_audio_root is not None
            else (self.base_dir / "data" / "raw").resolve()
        )
        safe_path = validate_authorized_audio_path(req.audio_path, containment_root)
        checksum = req.expected_checksum or compute_sha256_file(safe_path)

        track_meta = {
            "research_track_id": req.research_track_id,
            "recording_group_id": req.recording_group_id,
            "dataset_id": req.dataset_id,
            "dataset_version": "dynamic_v1",
            "source_track_id": req.source_track_id,
            "split": split_override,
            "audio_path": str(safe_path),
            "audio_checksum": checksum,
            "valence": static_valence_override,
            "arousal": static_arousal_override,
        }

        out = extract_single_track_features(
            track_meta,
            features_cfg=self.features_cfg,
            config_hash=self.config_hash,
            dynamic_df=dynamic_df,
        )
        status = str(out.acoustic_row.get("processing_status") or "failed")
        if status not in ("valid", "partial") or out.transition_row is None:
            raise ValueError(
                f"Acoustic extraction failed for '{req.research_track_id}': "
                f"{out.acoustic_row.get('feature_quality_flags')}"
            )

        transition_row = dict(out.transition_row)
        dur_sec = float(out.acoustic_row.get("audio_duration") or 0.0)
        if req.is_full_track and dur_sec >= 60.0 and transition_row.get("boundary_status") == "unknown":
            transition_row["boundary_status"] = "true_boundary"
            transition_row["boundary_confidence"] = 0.90

        # Apply frozen 212-dim normalization and frozen PCA-32
        norm_vec, pca_vec = self.transformer.transform_raw_features(out.acoustic_row)

        norm_row: dict[str, Any] = {
            "research_track_id": req.research_track_id,
            "recording_group_id": req.recording_group_id,
            "dataset_id": req.dataset_id,
            "dataset_split": split_override,
            "processing_status": status,
            "feature_schema_version": self.transformer.feature_schema_version,
        }
        for i, col in enumerate(self.transformer.feature_order):
            norm_row[col] = float(norm_vec[i])

        emb_row: dict[str, Any] = {
            "research_track_id": req.research_track_id,
            "recording_group_id": req.recording_group_id,
            "dataset_id": req.dataset_id,
            "dataset_split": split_override,
            "embedding_model_version": self.transformer.embedding_model_version,
            "is_pretrained_neural": False,
        }
        for i, val in enumerate(pca_vec):
            emb_row[f"emb_pca_{i + 1}"] = float(val)

        # Static valence & arousal prediction + OOD assessment without retraining
        ac_df = pd.DataFrame([out.acoustic_row])
        nm_df = pd.DataFrame([norm_row])
        emb_df = pd.DataFrame([emb_row])

        X_val = _build_input_matrix(
            ac_df,
            nm_df,
            emb_df,
            representation=self.val_bundle["representation"],
            deam_scaler=self.val_bundle.get("deam_scaler"),
            feature_columns=self.val_bundle["feature_columns"],
        )
        X_aro = _build_input_matrix(
            ac_df,
            nm_df,
            emb_df,
            representation=self.aro_bundle["representation"],
            deam_scaler=self.aro_bundle.get("deam_scaler"),
            feature_columns=self.aro_bundle["feature_columns"],
        )

        pred_v_raw = float(self.val_bundle["estimator"].predict(X_val)[0])
        pred_a_raw = float(self.aro_bundle["estimator"].predict(X_aro)[0])
        pred_v = float(np.clip(pred_v_raw, -1.0, 1.0))
        pred_a = float(np.clip(pred_a_raw, -1.0, 1.0))

        ood_v = float(self.val_bundle["ood_monitor"].distance(X_val)[0])
        ood_a = float(self.aro_bundle["ood_monitor"].distance(X_aro)[0])
        ood_thresh_v = float(self.val_bundle["ood_monitor"].ood_threshold)
        ood_thresh_a = float(self.aro_bundle["ood_monitor"].ood_threshold)

        val_p90 = float((self.val_manifest.get("validation_metrics") or {}).get("residual_abs_p90") or 0.35)
        val_rmse = float((self.val_manifest.get("validation_metrics") or {}).get("rmse") or 0.25)
        aro_p90 = float((self.aro_manifest.get("validation_metrics") or {}).get("residual_abs_p90") or 0.35)
        aro_rmse = float((self.aro_manifest.get("validation_metrics") or {}).get("rmse") or 0.25)

        flags = str(out.acoustic_row.get("feature_quality_flags") or "clean")
        key_conf = float(out.acoustic_row.get("estimated_key_confidence") or 0.0)
        uv = estimate_prediction_uncertainty(
            validation_abs_p90=val_p90,
            validation_rmse=val_rmse,
            ood_distance=ood_v,
            ood_threshold=ood_thresh_v,
            quality_flags=flags,
            estimated_key_confidence=key_conf,
        )
        ua = estimate_prediction_uncertainty(
            validation_abs_p90=aro_p90,
            validation_rmse=aro_rmse,
            ood_distance=ood_a,
            ood_threshold=ood_thresh_a,
            quality_flags=flags,
            estimated_key_confidence=key_conf,
        )
        tier_rank = {"high": 0, "moderate": 1, "low": 2}
        worst_tier = (
            uv["reliability_tier"]
            if tier_rank[uv["reliability_tier"]] >= tier_rank[ua["reliability_tier"]]
            else ua["reliability_tier"]
        )
        reasons = sorted(set(uv["uncertainty_reasons"] + ua["uncertainty_reasons"]))

        now_utc = datetime.now(timezone.utc).isoformat()
        pred_row: dict[str, Any] = {
            "research_track_id": req.research_track_id,
            "recording_group_id": req.recording_group_id,
            "dataset_id": req.dataset_id,
            "dataset_split": split_override,
            "prediction_namespace": "model_predictions",
            "predicted_valence": round(pred_v, 6),
            "predicted_arousal": round(pred_a, 6),
            "valence_raw_unclipped": round(pred_v_raw, 6),
            "arousal_raw_unclipped": round(pred_a_raw, 6),
            "human_valence": static_valence_override,
            "human_arousal": static_arousal_override,
            "has_human_emotion": bool(
                static_valence_override is not None and static_arousal_override is not None
            ),
            "uncertainty_valence_margin": uv["estimated_abs_error_margin"],
            "uncertainty_arousal_margin": ua["estimated_abs_error_margin"],
            "ood_distance": round(float(max(ood_v, ood_a)), 5),
            "ood_threshold": round(float(max(ood_thresh_v, ood_thresh_a)), 5),
            "ood_warning": bool(uv["ood_warning"] or ua["ood_warning"]),
            "reliability_tier": worst_tier,
            "uncertainty_reasons": "|".join(reasons) if reasons else "clean",
            "valence_model_version": (
                f"{self.val_manifest['model_id']}:{self.val_manifest['model_version']}:{self.val_manifest['representation']}"
            ),
            "arousal_model_version": (
                f"{self.aro_manifest['model_id']}:{self.aro_manifest['model_version']}:{self.aro_manifest['representation']}"
            ),
            "feature_schema_version": self.transformer.feature_schema_version,
            "predicted_at_utc": now_utc,
        }

        rel_audio_path = str(safe_path.relative_to(self.base_dir))
        meta_row: dict[str, Any] = {
            "research_track_id": req.research_track_id,
            "canonical_recording_id": req.canonical_recording_id,
            "recording_group_id": req.recording_group_id,
            "dataset_id": req.dataset_id,
            "dataset_split": split_override,
            "title": req.title,
            "artists": list(req.artists),
            "album": req.album,
            "genres": list(req.genres),
            "language": req.language,
            "duration_seconds": round(dur_sec, 4),
            "audio_path": rel_audio_path,
            "audio_checksum": checksum,
            "license": req.license,
            "source_url": req.source_url,
            "provider": req.provider,
            "provider_external_id": req.provider_external_id,
            "mbid": req.mbid,
            "isrc": req.isrc,
            "public_streaming_policy": str(perms["public_streaming_policy"]),
            "feature_schema_version": self.transformer.feature_schema_version,
            "active": True,
            "revoked": False,
            "revocation_reason": None,
            "indexed_at_utc": now_utc,
        }

        snap = res_guard.sample()
        return DynamicTrackBundle(
            research_track_id=req.research_track_id,
            canonical_recording_id=req.canonical_recording_id,
            acoustic_row=out.acoustic_row,
            normalized_row=norm_row,
            embedding_row=emb_row,
            transition_row=transition_row,
            emotional_row=out.emotional_row,
            prediction_row=pred_row,
            metadata_row=meta_row,
            stage_timings_sec=out.stage_timings_sec,
            peak_rss_mb=max(res_guard.peak_rss_mb, float(snap["process_tree_rss_mb"])),
        )


def verify_existing_recording_parity(
    base_dir: Path,
    track_ids: list[str] | None = None,
) -> dict[str, Any]:
    """
    Re-extracts a representative sample of already-indexed recordings (DEAM + FMA Small)
    in memory and compares raw 212, normalized 212, PCA-32, predicted V/A, transition
    descriptors, quality flags, and OOD classification against the immutable Phase 5/6 tables.
    """
    root = Path(base_dir).resolve()
    targets = track_ids or ["deam:2", "deam:2001", "fma_small:10", "fma_small:108"]

    froot = root / "data" / "features"
    ac_df = pd.read_parquet(froot / "acoustic" / "acoustic_features.parquet").set_index("research_track_id")
    nm_df = pd.read_parquet(froot / "acoustic" / "normalized_features.parquet").set_index("research_track_id")
    emb_df = pd.read_parquet(froot / "embeddings" / "baseline_pca_v1.parquet").set_index("research_track_id")
    tr_df = pd.read_parquet(froot / "transitions" / "transition_features.parquet").set_index("research_track_id")
    pr_df = pd.read_parquet(root / "data" / "predictions" / "static_emotion_predictions.parquet").set_index("research_track_id")
    canon_df = pd.read_parquet(root / "data" / "processed" / "canonical_tracks.parquet").set_index("research_track_id")

    extractor = DynamicAcousticExtractor.load(root)
    feature_order = extractor.transformer.feature_order
    pca_cols = [f"emb_pca_{i + 1}" for i in range(32)]
    trans_cols = [
        c
        for c in tr_df.columns
        if c.startswith(("opening_", "closing_")) and not c.endswith("_seconds")
    ]

    results: list[dict[str, Any]] = []
    for tid in targets:
        c_row = canon_df.loc[tid]
        p_row = pr_df.loc[tid]
        req = DynamicTrackRequest(
            research_track_id=tid,
            canonical_recording_id=f"parity:{tid}",
            recording_group_id=str(c_row["recording_group_id"]),
            dataset_id=str(c_row["dataset_id"]),
            source_track_id=str(c_row["source_track_id"]),
            title=str(c_row["title"]),
            artists=[str(a) for a in (c_row["artists"] if c_row["artists"] is not None else [])],
            audio_path=str(c_row["audio_path"]),
            license=str(c_row["license"]),
            source_url=str(c_row["source_url"]) if pd.notna(c_row["source_url"]) else None,
            provider=str(c_row["dataset_id"]),
            provider_external_id=str(c_row["source_track_id"]),
            audio_analysis_allowed=True,
            expected_checksum=str(c_row["audio_checksum"]),
        )
        bundle = extractor.extract_recording(
            req,
            static_valence_override=float(c_row["valence"]) if pd.notna(c_row["valence"]) else None,
            static_arousal_override=float(c_row["arousal"]) if pd.notna(c_row["arousal"]) else None,
            split_override=str(c_row["split"]),
        )

        raw_new = np.array([float(bundle.acoustic_row[c]) for c in feature_order], dtype=np.float64)
        raw_old = ac_df.loc[tid, feature_order].to_numpy(dtype=np.float64)
        norm_new = np.array([float(bundle.normalized_row[c]) for c in feature_order], dtype=np.float64)
        norm_old = nm_df.loc[tid, feature_order].to_numpy(dtype=np.float64)
        pca_new = np.array([float(bundle.embedding_row[c]) for c in pca_cols], dtype=np.float64)
        pca_old = emb_df.loc[tid, pca_cols].to_numpy(dtype=np.float64)
        tr_new = np.array([float(bundle.transition_row[c]) for c in trans_cols], dtype=np.float64)
        tr_old = tr_df.loc[tid, trans_cols].to_numpy(dtype=np.float64)

        val_diff = abs(float(bundle.prediction_row["predicted_valence"]) - float(p_row["predicted_valence"]))
        aro_diff = abs(float(bundle.prediction_row["predicted_arousal"]) - float(p_row["predicted_arousal"]))

        results.append(
            {
                "research_track_id": tid,
                "dataset_id": str(c_row["dataset_id"]),
                "raw_212_max_abs_diff": float(np.max(np.abs(raw_new - raw_old))),
                "norm_212_max_abs_diff": float(np.max(np.abs(norm_new - norm_old))),
                "pca_32_max_abs_diff": float(np.max(np.abs(pca_new - pca_old))),
                "transition_max_abs_diff": float(np.max(np.abs(tr_new - tr_old))),
                "valence_abs_diff": round(val_diff, 8),
                "arousal_abs_diff": round(aro_diff, 8),
                "quality_flags_match": str(bundle.acoustic_row["feature_quality_flags"]) == str(ac_df.loc[tid, "feature_quality_flags"]),
                "ood_warning_match": bool(bundle.prediction_row["ood_warning"]) == bool(p_row["ood_warning"]),
                "reliability_tier_match": str(bundle.prediction_row["reliability_tier"]) == str(p_row["reliability_tier"]),
                "boundary_status_match": str(bundle.transition_row["boundary_status"]) == str(tr_df.loc[tid, "boundary_status"]),
            }
        )

    return {
        "compared_tracks": len(results),
        "tracks": results,
        "overall_max_norm_diff": max(r["norm_212_max_abs_diff"] for r in results),
        "overall_max_pca_diff": max(r["pca_32_max_abs_diff"] for r in results),
        "overall_max_valence_diff": max(r["valence_abs_diff"] for r in results),
        "overall_max_arousal_diff": max(r["arousal_abs_diff"] for r in results),
        "all_flags_match": all(
            r["quality_flags_match"] and r["ood_warning_match"] and r["reliability_tier_match"] and r["boundary_status_match"]
            for r in results
        ),
    }
