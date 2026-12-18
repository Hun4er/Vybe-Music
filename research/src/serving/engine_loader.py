from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import psutil

from src.recommendation.engine import RecommendationEngine
from src.recommendation.feature_repository import (
    BaselineRepositorySnapshot,
    FeatureRepository,
)
from src.recommendation.modes.registry import VibeModeEngine
from src.serving.contracts import CatalogRecordingEntry
from src.serving.settings import ServingSettings
from src.utils.config import load_pipeline_configs


_CC_ATTRIBUTION_MARKERS = (
    "creative commons",
    "cc by",
    "cc-by",
    "attribution",
)


def classify_license_permissions(
    license_name: str | None,
    dataset_id: str | None = None,
    *,
    artists: list[str] | None = None,
    title: str | None = None,
    source_url: str | None = None,
) -> dict[str, Any]:
    """
    Classifies a recording's license into explicit local-research vs public-streaming
    permissions using fail-closed rules. Unknown, missing, or Sampling Plus licenses
    are denied local and public playback.
    """
    clean_artists = ", ".join(a for a in (artists or []) if str(a).strip()) or "Unknown Artist"
    clean_title = str(title or "").strip() or "Untitled Recording"
    ds_label = (dataset_id or "research").strip().lower()
    raw_license = license_name.strip() if isinstance(license_name, str) else ""
    attr_base = f'"{clean_title}" by {clean_artists} · {raw_license or "Unknown license"} ({ds_label.upper()})'
    if source_url:
        attr_base = f"{attr_base} · {source_url}"

    if not raw_license:
        return {
            "local_research_playable": False,
            "public_streaming_policy": "unknown",
            "requires_attribution": True,
            "noncommercial_only": True,
            "no_derivatives": False,
            "share_alike": False,
            "eligibility_status": "verification_required",
            "attribution_text": None,
            "license_notes": "Missing license metadata; fail-closed playback denial.",
        }

    lower = raw_license.lower()
    if (
        "all rights reserved" in lower
        or "unknown" in lower
        or "unclear" in lower
        or "unverified" in lower
    ):
        return {
            "local_research_playable": False,
            "public_streaming_policy": "unknown",
            "requires_attribution": True,
            "noncommercial_only": True,
            "no_derivatives": False,
            "share_alike": False,
            "eligibility_status": "verification_required",
            "attribution_text": None,
            "license_notes": "Uncertain or restrictive license; fail-closed playback denial.",
        }

    if "sampling plus" in lower:
        return {
            "local_research_playable": False,
            "public_streaming_policy": "restricted",
            "requires_attribution": True,
            "noncommercial_only": "noncommercial" in lower,
            "no_derivatives": False,
            "share_alike": False,
            "eligibility_status": "playback_restricted",
            "attribution_text": attr_base,
            "license_notes": "Excluded Sampling Plus variant under VYBE legal policy.",
        }

    if "public domain" in lower or "cc0" in lower:
        return {
            "local_research_playable": True,
            "public_streaming_policy": "public_commercial_open",
            "requires_attribution": False,
            "noncommercial_only": False,
            "no_derivatives": False,
            "share_alike": False,
            "eligibility_status": "playable",
            "attribution_text": attr_base,
            "license_notes": "Public Domain mark; eligible for local research and open streaming.",
        }

    if any(marker in lower for marker in _CC_ATTRIBUTION_MARKERS):
        is_nc = "noncommercial" in lower or "by-nc" in lower or "-nc" in lower
        is_nd = "noderivatives" in lower or "no derivatives" in lower or "-nd" in lower
        is_sa = "sharealike" in lower or "share alike" in lower or "-sa" in lower

        if ds_label == "deam":
            return {
                "local_research_playable": True,
                "public_streaming_policy": "local_research_only",
                "requires_attribution": True,
                "noncommercial_only": True,
                "no_derivatives": is_nd,
                "share_alike": is_sa,
                "eligibility_status": "playable",
                "attribution_text": attr_base,
                "license_notes": "DEAM inherited CC works: non-commercial academic/research local playback only; not cleared for public redistribution.",
            }

        policy = (
            "public_noncommercial_with_attribution"
            if is_nc
            else "public_commercial_with_attribution"
        )
        return {
            "local_research_playable": True,
            "public_streaming_policy": policy,
            "requires_attribution": True,
            "noncommercial_only": is_nc,
            "no_derivatives": is_nd,
            "share_alike": is_sa,
            "eligibility_status": "playable",
            "attribution_text": attr_base,
            "license_notes": (
                "Creative Commons attribution license"
                + (" (non-commercial only)" if is_nc else " (commercial-compatible with attribution)")
                + (" (no derivatives / verbatim audio)" if is_nd else "")
                + (" (share-alike)" if is_sa else "")
                + "."
            ),
        }

    return {
        "local_research_playable": False,
        "public_streaming_policy": "unknown",
        "requires_attribution": True,
        "noncommercial_only": True,
        "no_derivatives": False,
        "share_alike": False,
        "eligibility_status": "verification_required",
        "attribution_text": None,
        "license_notes": "Unrecognized license string; fail-closed playback denial.",
    }


def is_license_playable(license_name: str | None, dataset_id: str | None = None) -> bool:
    """
    Determines whether a canonical license allows local non-commercial research audio playback.
    Explicitly excludes Sampling Plus, ambiguous/unknown, and empty licenses.
    """
    return bool(classify_license_permissions(license_name, dataset_id)["local_research_playable"])


@dataclass
class EngineRuntimeState:
    settings: ServingSettings
    engine: VibeModeEngine | None = None
    configs: dict[str, Any] = field(default_factory=dict)
    started_at_monotonic: float = field(default_factory=time.monotonic)
    load_duration_ms: float = 0.0
    ready: bool = False
    error: str | None = None
    catalog_by_id: dict[str, CatalogRecordingEntry] = field(default_factory=dict)
    catalog_list: list[CatalogRecordingEntry] = field(default_factory=list)
    playable_ids: list[str] = field(default_factory=list)
    playable_id_set: set[str] = field(default_factory=set)
    restricted_count: int = 0
    unavailable_count: int = 0
    license_summary: dict[str, int] = field(default_factory=dict)
    catalog_version: str = "baseline_v1"
    baseline_count: int = 0
    dynamic_count: int = 0
    last_refresh_duration_ms: float = 0.0
    baseline_catalog_cache: dict[str, Any] | None = field(default=None, repr=False)

    def memory_snapshot(self) -> tuple[float, float]:
        proc = psutil.Process(os.getpid())
        rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)
        avail_gb = round(psutil.virtual_memory().available / (1024 ** 3), 3)
        return rss_mb, avail_gb


def _build_catalog_index(
    engine: VibeModeEngine,
    base_dir: Path,
    *,
    prev_baseline_cache: dict[str, Any] | None = None,
) -> tuple[
    dict[str, CatalogRecordingEntry],
    list[CatalogRecordingEntry],
    list[str],
    int,
    int,
    dict[str, int],
    dict[str, Any],
]:
    repo = engine.repo
    raw_root = (base_dir / "data" / "raw").resolve()

    if (
        prev_baseline_cache is not None
        and prev_baseline_cache.get("base_dir_resolved") == str(base_dir.resolve())
        and prev_baseline_cache.get("baseline_count") == repo.baseline_count
    ):
        catalog_by_id = dict(prev_baseline_cache["catalog_by_id"])
        catalog_list = list(prev_baseline_cache["catalog_list"])
        playable_ids = list(prev_baseline_cache["playable_ids"])
        restricted_count = int(prev_baseline_cache["restricted_count"])
        unavailable_count = int(prev_baseline_cache["unavailable_count"])
        license_summary = dict(prev_baseline_cache["license_summary"])
        start_idx = repo.baseline_count
    else:
        catalog_by_id = {}
        catalog_list = []
        playable_ids = []
        restricted_count = 0
        unavailable_count = 0
        license_summary = {
            "local_research_playable_count": 0,
            "public_commercial_count": 0,
            "public_noncommercial_count": 0,
            "local_research_only_count": 0,
            "restricted_count": 0,
            "unknown_count": 0,
        }
        start_idx = 0

    baseline_cache_out: dict[str, Any] | None = prev_baseline_cache

    for idx in range(start_idx, len(repo.track_ids)):
        if start_idx == 0 and idx == repo.baseline_count:
            baseline_cache_out = {
                "base_dir_resolved": str(base_dir.resolve()),
                "baseline_count": repo.baseline_count,
                "catalog_by_id": dict(catalog_by_id),
                "catalog_list": list(catalog_list),
                "playable_ids": list(playable_ids),
                "restricted_count": restricted_count,
                "unavailable_count": unavailable_count,
                "license_summary": dict(license_summary),
            }
        tid = repo.track_ids[idx]
        meta = repo.metadata_by_id.get(tid) or {}
        raw_audio = meta.get("audio_path")
        rel_path: str | None = None
        file_exists = False
        if isinstance(raw_audio, str) and raw_audio.strip():
            candidate_path = Path(raw_audio)
            if not candidate_path.is_absolute():
                candidate_path = base_dir / raw_audio
            resolved = candidate_path.resolve()
            try:
                rel = resolved.relative_to(raw_root)
                if resolved.is_file():
                    rel_path = rel.as_posix()
                    file_exists = True
            except ValueError:
                file_exists = False

        license_str = meta.get("license")
        artists = [str(a) for a in (meta.get("artists") or []) if str(a).strip()]
        title = str(meta.get("title") or tid)
        dataset_id = repo.dataset_ids[idx]
        source_url = meta.get("source_url")
        perms = classify_license_permissions(
            license_str,
            dataset_id,
            artists=artists,
            title=title,
            source_url=source_url,
        )
        license_ok = bool(perms["local_research_playable"])
        policy = str(perms["public_streaming_policy"])

        if policy in ("public_commercial_open", "public_commercial_with_attribution"):
            license_summary["public_commercial_count"] += 1
        elif policy == "public_noncommercial_with_attribution":
            license_summary["public_noncommercial_count"] += 1
        elif policy == "local_research_only":
            license_summary["local_research_only_count"] += 1
        elif policy == "restricted":
            license_summary["restricted_count"] += 1
        else:
            license_summary["unknown_count"] += 1

        if not file_exists:
            eligibility = "source_unavailable"
            unavailable_count += 1
        elif not license_ok:
            eligibility = str(perms["eligibility_status"])
            restricted_count += 1
        else:
            eligibility = "playable"
            playable_ids.append(tid)
            license_summary["local_research_playable_count"] += 1

        entry = CatalogRecordingEntry(
            research_track_id=tid,
            recording_group_id=repo.recording_group_ids[idx],
            dataset_id=dataset_id,
            dataset_split=repo.dataset_splits[idx],
            title=title,
            artists=artists,
            album=meta.get("album"),
            genres=[str(g) for g in (meta.get("genres") or []) if str(g).strip()],
            language=meta.get("language"),
            duration_seconds=meta.get("duration_seconds"),
            license=license_str,
            source_url=source_url,
            audio_relative_path=rel_path,
            playback_eligibility=eligibility,
            local_research_playable=bool(file_exists and license_ok),
            public_streaming_policy=policy,
            requires_attribution=bool(perms["requires_attribution"]),
            noncommercial_only=bool(perms["noncommercial_only"]),
            no_derivatives=bool(perms["no_derivatives"]),
            share_alike=bool(perms["share_alike"]),
            attribution_text=perms["attribution_text"],
            license_notes=perms["license_notes"],
            mapping_status="verified",
            predicted_valence=(
                round(float(repo.pred_valence[idx]), 5)
                if repo.has_pred_emotion[idx]
                else None
            ),
            predicted_arousal=(
                round(float(repo.pred_arousal[idx]), 5)
                if repo.has_pred_emotion[idx]
                else None
            ),
            reliability_tier=repo.reliability_tiers[idx],
            ood_warning=bool(repo.ood_warnings[idx]),
            boundary_status=repo.boundary_statuses[idx],
            tempo_bpm=round(float(repo.tempo_bpms[idx]), 2),
            catalog_partition="dynamic" if repo.partition_by_id.get(tid) == "dynamic" else "baseline",
        )
        catalog_by_id[tid] = entry
        catalog_list.append(entry)

    if start_idx == 0 and baseline_cache_out is None:
        baseline_cache_out = {
            "base_dir_resolved": str(base_dir.resolve()),
            "baseline_count": repo.baseline_count,
            "catalog_by_id": dict(catalog_by_id),
            "catalog_list": list(catalog_list),
            "playable_ids": list(playable_ids),
            "restricted_count": restricted_count,
            "unavailable_count": unavailable_count,
            "license_summary": dict(license_summary),
        }

    return (
        catalog_by_id,
        catalog_list,
        playable_ids,
        restricted_count,
        unavailable_count,
        license_summary,
        baseline_cache_out,
    )


def _load_configs_for_base_dir(base_dir: Path) -> dict[str, Any]:
    cfg_dir = base_dir / "configs"
    return load_pipeline_configs(
        datasets_path=cfg_dir / "datasets.yaml",
        preprocessing_path=cfg_dir / "preprocessing.yaml",
        taxonomy_path=cfg_dir / "mood_taxonomy.yaml",
        features_path=cfg_dir / "features.yaml",
        embeddings_path=cfg_dir / "embeddings.yaml",
        emotion_models_path=cfg_dir / "emotion_models.yaml",
        similarity_path=cfg_dir / "similarity.yaml",
        recommendation_path=cfg_dir / "recommendation.yaml",
        evaluation_path=cfg_dir / "evaluation.yaml",
        vibe_modes_path=cfg_dir / "vibe_modes.yaml",
        progression_path=cfg_dir / "progression.yaml",
        sequence_path=cfg_dir / "sequence.yaml",
        mode_evaluation_path=cfg_dir / "mode_evaluation.yaml",
    )


def load_engine_runtime(
    settings: ServingSettings,
    *,
    prev_configs: dict[str, Any] | None = None,
    baseline_snapshot: BaselineRepositorySnapshot | None = None,
    prev_baseline_cache: dict[str, Any] | None = None,
) -> EngineRuntimeState:
    runtime = EngineRuntimeState(settings=settings)
    t0 = time.perf_counter()
    try:
        configs = prev_configs if prev_configs is not None else _load_configs_for_base_dir(settings.base_dir)
        guards = (configs.get("progression") or {}).get("confidence_guards") or {}
        if bool(guards.get("allow_dynamic_valence", False)):
            raise RuntimeError(
                "Refusing to boot: allow_dynamic_valence must remain False."
            )
        repo = FeatureRepository.load(
            settings.base_dir,
            baseline_snapshot=baseline_snapshot,
        )
        base_engine = RecommendationEngine(repo=repo, configs=configs)
        engine = VibeModeEngine(base_engine=base_engine, configs=configs)
        (
            cat_map,
            cat_list,
            playable_ids,
            restricted_cnt,
            unavail_cnt,
            license_summary,
            baseline_cache,
        ) = _build_catalog_index(
            engine,
            settings.base_dir,
            prev_baseline_cache=prev_baseline_cache,
        )
        runtime.configs = configs
        runtime.engine = engine
        runtime.catalog_by_id = cat_map
        runtime.catalog_list = cat_list
        runtime.playable_ids = playable_ids
        runtime.playable_id_set = set(playable_ids)
        runtime.restricted_count = restricted_cnt
        runtime.unavailable_count = unavail_cnt
        runtime.license_summary = license_summary
        runtime.baseline_catalog_cache = baseline_cache
        runtime.catalog_version = engine.repo.catalog_version
        runtime.baseline_count = engine.repo.baseline_count
        runtime.dynamic_count = engine.repo.dynamic_count
        runtime.load_duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        runtime.ready = True
    except Exception as exc:
        runtime.load_duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        runtime.ready = False
        runtime.error = str(exc)
        raise
    return runtime


def refresh_engine_runtime(app_instance: Any) -> tuple[EngineRuntimeState, EngineRuntimeState | None]:
    """
    Atomically reloads the dynamic partition + FeatureRepository into a fresh EngineRuntimeState
    snapshot (reusing the immutable baseline snapshot/index cache) and swaps `app.state.runtime`.
    Serialized under `refresh_lock`; failures leave the prior snapshot untouched.
    """
    lock = getattr(app_instance.state, "refresh_lock", None)
    if lock is None:
        lock = threading.Lock()
        app_instance.state.refresh_lock = lock

    with lock:
        prev_rt: EngineRuntimeState | None = getattr(app_instance.state, "runtime", None)
        settings: ServingSettings = app_instance.state.settings
        prev_snap = (
            prev_rt.engine.repo.baseline_snapshot
            if prev_rt is not None and prev_rt.engine is not None
            else None
        )
        new_rt = load_engine_runtime(
            settings,
            prev_configs=prev_rt.configs if prev_rt is not None else None,
            baseline_snapshot=prev_snap,
            prev_baseline_cache=prev_rt.baseline_catalog_cache if prev_rt is not None else None,
        )
        if prev_rt is not None and new_rt.baseline_count != prev_rt.baseline_count:
            raise RuntimeError(
                f"Catalog integrity error on refresh: baseline_count changed from {prev_rt.baseline_count} to {new_rt.baseline_count}"
            )
        new_rt.last_refresh_duration_ms = new_rt.load_duration_ms
        app_instance.state.runtime = new_rt
        return new_rt, prev_rt
