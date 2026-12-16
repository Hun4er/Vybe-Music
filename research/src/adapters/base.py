from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Iterator


class DatasetAdapter(ABC):
    dataset_id: str

    def __init__(self, dataset_cfg: dict[str, Any], root_dir: Path) -> None:
        self.dataset_cfg = dataset_cfg
        self.root_dir = Path(root_dir)

    @abstractmethod
    def validate_source_presence(self) -> tuple[bool, list[str]]:
        """Check whether required source files exist on disk."""

    @abstractmethod
    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        """Stream normalized raw adapter dictionaries without loading everything into RAM."""
