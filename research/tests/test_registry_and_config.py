from __future__ import annotations

from pathlib import Path

import pytest

from src.utils.config import RESEARCH_ROOT, compute_config_hash, load_pipeline_configs
from src.utils.resources import (
    ConcurrentPipelineError,
    HardwareLimits,
    PipelineLock,
    ResourceGuard,
    ResourceLimitExceeded,
    clamp_workers,
    snapshot_system_resources,
)


def test_pipeline_configs_and_hash_are_deterministic() -> None:
    cfg_a = load_pipeline_configs()
    cfg_b = load_pipeline_configs()
    assert compute_config_hash(cfg_a) == compute_config_hash(cfg_b)

    datasets = cfg_a["datasets"]["datasets"]
    for ds_id in (
        "mtg_jamendo_moodtheme",
        "local_cc0_audio",
        "deam",
        "fma_small",
        "saraga_hindustani",
        "curated_multilingual",
    ):
        assert ds_id in datasets
        entry = datasets[ds_id]
        assert entry["license"]
        assert entry["official_source_url"]
        assert not Path(entry["local_storage_path"]).is_absolute()

    assert cfg_a["preprocessing"]["hardware_safety"]["max_memory_gb"] == 4.0
    assert cfg_a["preprocessing"]["hardware_safety"]["max_workers"] == 2
    assert cfg_a["taxonomy"]["provisional"] is True
    assert len(cfg_a["taxonomy"]["vybe_moods"]) >= 12


def test_hardware_limits_clamp_workers_and_enforce_budget(tmp_path: Path) -> None:
    limits = HardwareLimits(max_memory_gb=4.0, min_free_disk_gb=5.0, max_workers=2, default_workers=1)
    assert clamp_workers(None, limits) == 1
    assert clamp_workers(8, limits) == 2
    assert clamp_workers(0, limits) == 1

    snap = snapshot_system_resources(tmp_path)
    assert snap["process_tree_rss_mb"] > 0
    assert snap["disk_free_gb"] > 0

    tight_mem_guard = ResourceGuard(
        limits=HardwareLimits(max_memory_gb=0.0001),
        target_path=tmp_path,
    )
    with pytest.raises(ResourceLimitExceeded):
        tight_mem_guard.check_memory()

    tight_disk_guard = ResourceGuard(
        limits=HardwareLimits(min_free_disk_gb=999_999.0),
        target_path=tmp_path,
    )
    with pytest.raises(ResourceLimitExceeded):
        tight_disk_guard.check_disk()

    # Dynamic batch reduction when available system memory approaches safety floor.
    narrow_margin_guard = ResourceGuard(
        limits=HardwareLimits(min_available_system_memory_gb=snap["system_available_ram_gb"] - 0.1),
        target_path=tmp_path,
    )
    assert narrow_margin_guard.recommended_batch_size(100) == 50

    # PipelineLock rejects another active PID while allowing re-entry cleanly once released.
    lock_file = tmp_path / ".pipeline.lock"
    lock_file.write_text("4", encoding="utf-8")  # Windows System PID 4 always exists
    with pytest.raises(ConcurrentPipelineError):
        with PipelineLock(lock_file):
            pass
    lock_file.unlink(missing_ok=True)
    with PipelineLock(lock_file):
        assert lock_file.exists()
    assert not lock_file.exists()
