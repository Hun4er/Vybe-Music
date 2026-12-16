from __future__ import annotations

import gc
import os
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import psutil


class ResourceLimitExceeded(RuntimeError):
    """Raised when memory or disk safety thresholds would be exceeded."""


class ConcurrentPipelineError(RuntimeError):
    """Raised when another dataset-processing operation is already running."""


class PipelineLock:
    """Exclusive PID lock preventing concurrent dataset-processing runs."""

    def __init__(self, lock_path: Path) -> None:
        self.lock_path = Path(lock_path)
        self._acquired = False

    def __enter__(self) -> "PipelineLock":
        self.lock_path.parent.mkdir(parents=True, exist_ok=True)
        if self.lock_path.exists():
            try:
                existing_pid = int(self.lock_path.read_text(encoding="utf-8").strip())
            except ValueError:
                existing_pid = -1
            if existing_pid > 0 and existing_pid != os.getpid() and psutil.pid_exists(existing_pid):
                raise ConcurrentPipelineError(
                    f"Another research pipeline process (PID {existing_pid}) is already running; refusing concurrent execution."
                )
        self.lock_path.write_text(str(os.getpid()), encoding="utf-8")
        self._acquired = True
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self._acquired:
            try:
                self.lock_path.unlink(missing_ok=True)
            except OSError:
                pass
            self._acquired = False


@dataclass(frozen=True)
class HardwareLimits:
    max_memory_gb: float = 4.0
    min_available_system_memory_gb: float = 2.0
    min_free_disk_gb: float = 5.0
    max_workers: int = 2
    default_workers: int = 1


def clamp_workers(requested: int | None, limits: HardwareLimits) -> int:
    value = limits.default_workers if requested is None else int(requested)
    return max(1, min(value, max(1, limits.max_workers)))


def get_process_tree_rss_bytes(pid: int | None = None) -> int:
    root_proc = psutil.Process(pid or os.getpid())
    total = root_proc.memory_info().rss
    for child in root_proc.children(recursive=True):
        try:
            total += child.memory_info().rss
        except psutil.Error:
            continue
    return int(total)


def snapshot_system_resources(target_path: Path) -> dict[str, Any]:
    vm = psutil.virtual_memory()
    proc = psutil.Process(os.getpid())
    disk_path = Path(target_path).resolve()
    while not disk_path.exists() and disk_path.parent != disk_path:
        disk_path = disk_path.parent
    usage = shutil.disk_usage(disk_path)
    rss_bytes = get_process_tree_rss_bytes()
    return {
        "process_tree_rss_mb": round(rss_bytes / (1024**2), 2),
        "system_total_ram_gb": round(vm.total / (1024**3), 2),
        "system_available_ram_gb": round(vm.available / (1024**3), 2),
        "system_ram_percent": float(vm.percent),
        "cpu_percent": float(proc.cpu_percent(interval=None)),
        "disk_free_gb": round(usage.free / (1024**3), 2),
    }


@dataclass
class ResourceGuard:
    limits: HardwareLimits = field(default_factory=HardwareLimits)
    target_path: Path = field(default_factory=lambda: Path("."))
    started_at: float = field(default_factory=time.perf_counter)
    peak_rss_mb: float = 0.0
    cpu_samples: list[float] = field(default_factory=list)
    _proc: psutil.Process = field(default_factory=lambda: psutil.Process(os.getpid()), init=False)

    def __post_init__(self) -> None:
        # Prime psutil cpu_percent baseline without blocking.
        self._proc.cpu_percent(interval=None)

    def sample(self) -> dict[str, Any]:
        snap = snapshot_system_resources(self.target_path)
        self.peak_rss_mb = max(self.peak_rss_mb, snap["process_tree_rss_mb"])
        self.cpu_samples.append(snap["cpu_percent"])
        return snap

    def check_memory(self) -> dict[str, Any]:
        snap = self.sample()
        max_mb = self.limits.max_memory_gb * 1024.0
        if snap["process_tree_rss_mb"] > max_mb:
            raise ResourceLimitExceeded(
                f"Research process tree RSS {snap['process_tree_rss_mb']} MB exceeds safety budget {max_mb:.0f} MB."
            )
        if snap["system_available_ram_gb"] < self.limits.min_available_system_memory_gb:
            raise ResourceLimitExceeded(
                f"Available system RAM {snap['system_available_ram_gb']} GB fell below safety floor {self.limits.min_available_system_memory_gb} GB."
            )
        return snap

    def recommended_batch_size(self, requested: int) -> int:
        """Dynamically halve batch size (floor 10) when available RAM nears safety margin."""
        snap = self.check_memory()
        if snap["system_available_ram_gb"] < self.limits.min_available_system_memory_gb + 0.5:
            gc.collect()
            return max(10, int(requested) // 2)
        return max(1, int(requested))

    def check_disk(self, required_bytes: int = 0) -> dict[str, Any]:
        snap = self.sample()
        disk_path = Path(self.target_path).resolve()
        while not disk_path.exists() and disk_path.parent != disk_path:
            disk_path = disk_path.parent
        free_bytes = shutil.disk_usage(disk_path).free
        remaining_gb = (free_bytes - max(0, int(required_bytes))) / (1024**3)
        if remaining_gb < self.limits.min_free_disk_gb:
            raise ResourceLimitExceeded(
                f"Insufficient disk headroom ({remaining_gb:.2f} GB remaining after operation; minimum safe free floor is {self.limits.min_free_disk_gb} GB)."
            )
        return snap

    def summary(self) -> dict[str, Any]:
        snap = self.sample()
        elapsed = round(time.perf_counter() - self.started_at, 3)
        mean_cpu = round(sum(self.cpu_samples) / len(self.cpu_samples), 2) if self.cpu_samples else 0.0
        return {
            "elapsed_seconds": elapsed,
            "peak_process_tree_rss_mb": round(self.peak_rss_mb, 2),
            "mean_cpu_percent": mean_cpu,
            "final_system_available_ram_gb": snap["system_available_ram_gb"],
            "final_disk_free_gb": snap["disk_free_gb"],
            "memory_budget_gb": self.limits.max_memory_gb,
        }
