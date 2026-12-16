from __future__ import annotations

from pathlib import Path
from typing import Any

from src.adapters.base import DatasetAdapter
from src.adapters.curated_multilingual import CuratedMultilingualAdapter
from src.adapters.deam import DeamAdapter
from src.adapters.fma import FmaAdapter
from src.adapters.local_audio import LocalCc0AudioAdapter
from src.adapters.mtg_jamendo import MtgJamendoAdapter
from src.adapters.saraga import SaragaHindustaniAdapter

ADAPTER_CLASSES: dict[str, type[DatasetAdapter]] = {
    "mtg_jamendo_moodtheme": MtgJamendoAdapter,
    "deam": DeamAdapter,
    "fma_small": FmaAdapter,
    "saraga_hindustani": SaragaHindustaniAdapter,
    "local_cc0_audio": LocalCc0AudioAdapter,
    "curated_multilingual": CuratedMultilingualAdapter,
}


def get_adapter(
    dataset_id: str, dataset_cfg: dict[str, Any], root_dir: Path
) -> DatasetAdapter:
    cls = ADAPTER_CLASSES.get(dataset_id)
    if cls is None:
        raise KeyError(f"No dataset adapter registered for '{dataset_id}'")
    return cls(dataset_cfg=dataset_cfg, root_dir=root_dir)
