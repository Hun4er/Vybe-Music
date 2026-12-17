from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def build_and_save_benchmark_report(
    *,
    base_dir: Path,
    extraction_stats: dict[str, Any],
    total_real_corpus_size: int = 9796,
    store_bytes: int = 0,
) -> dict[str, Any]:
    lat = extraction_stats.get("latency_per_recording_seconds") or {}
    mean_sec = float(lat.get("mean") or 0.0)
    processed_n = max(1, int(extraction_stats.get("newly_processed_valid") or extraction_stats.get("selected_cohort_size") or 1))
    est_full_sec = round(mean_sec * total_real_corpus_size, 1)
    est_deam_sec = round(mean_sec * 1802, 1)
    bytes_per_rec = store_bytes / processed_n if store_bytes > 0 else 0.0
    est_full_mb = round((bytes_per_rec * total_real_corpus_size) / (1024**2), 2) if bytes_per_rec > 0 else None

    report = {
        "benchmark_recordings": extraction_stats.get("selected_cohort_size"),
        "newly_processed_valid": extraction_stats.get("newly_processed_valid"),
        "newly_failed": extraction_stats.get("newly_failed"),
        "total_audio_duration_seconds": extraction_stats.get("total_audio_duration_seconds"),
        "stage_timings_seconds": extraction_stats.get("stage_timings_seconds"),
        "latency_per_recording_seconds": lat,
        "clamped_workers": extraction_stats.get("clamped_workers"),
        "resource_summary": extraction_stats.get("resource_summary"),
        "measured_feature_store_mb": round(store_bytes / (1024**2), 3),
        "projections": {
            "deam_1802_est_seconds": est_deam_sec,
            "deam_1802_est_minutes": round(est_deam_sec / 60.0, 2),
            "full_corpus_9796_est_seconds": est_full_sec,
            "full_corpus_9796_est_minutes": round(est_full_sec / 60.0, 2),
            "full_corpus_est_storage_mb": est_full_mb,
        },
    }
    out = Path(base_dir) / "reports" / "feature_benchmark.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
