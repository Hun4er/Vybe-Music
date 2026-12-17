from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pandas as pd


class FeatureStore:
    """
    Manages incremental, atomic, config-hash-aware storage under research/data/features/:
      acoustic/ emotional/ temporal/ transitions/ embeddings/ unified/ manifests/
    """

    def __init__(self, base_dir: Path) -> None:
        self.base_dir = Path(base_dir)
        self.features_root = self.base_dir / "data" / "features"
        self.acoustic_dir = self.features_root / "acoustic"
        self.emotional_dir = self.features_root / "emotional"
        self.temporal_dir = self.features_root / "temporal"
        self.transitions_dir = self.features_root / "transitions"
        self.embeddings_dir = self.features_root / "embeddings"
        self.unified_dir = self.features_root / "unified"
        self.manifests_dir = self.features_root / "manifests"
        self.ensure_layout()

    def ensure_layout(self) -> None:
        for d in (
            self.acoustic_dir,
            self.emotional_dir,
            self.temporal_dir,
            self.transitions_dir,
            self.embeddings_dir,
            self.unified_dir,
            self.manifests_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)

    @property
    def checkpoint_path(self) -> Path:
        return self.manifests_dir / "feature_checkpoint.json"

    @property
    def acoustic_jsonl(self) -> Path:
        return self.acoustic_dir / "acoustic_features.jsonl"

    @property
    def acoustic_parquet(self) -> Path:
        return self.acoustic_dir / "acoustic_features.parquet"

    @property
    def normalized_parquet(self) -> Path:
        return self.acoustic_dir / "normalized_features.parquet"

    @property
    def temporal_jsonl(self) -> Path:
        return self.temporal_dir / "temporal_windows.jsonl"

    @property
    def temporal_parquet(self) -> Path:
        return self.temporal_dir / "temporal_windows.parquet"

    @property
    def transitions_jsonl(self) -> Path:
        return self.transitions_dir / "transition_features.jsonl"

    @property
    def transitions_parquet(self) -> Path:
        return self.transitions_dir / "transition_features.parquet"

    @property
    def emotional_jsonl(self) -> Path:
        return self.emotional_dir / "emotional_trajectories.jsonl"

    @property
    def emotional_parquet(self) -> Path:
        return self.emotional_dir / "emotional_trajectories.parquet"

    @property
    def aligned_emotion_jsonl(self) -> Path:
        return self.emotional_dir / "aligned_emotion_windows.jsonl"

    @property
    def aligned_emotion_parquet(self) -> Path:
        return self.emotional_dir / "aligned_emotion_windows.parquet"

    @property
    def embeddings_parquet(self) -> Path:
        return self.embeddings_dir / "baseline_pca_v1.parquet"

    @property
    def unified_parquet(self) -> Path:
        return self.unified_dir / "phase6_feature_inputs.parquet"

    def load_checkpoint(self, config_hash: str) -> dict[str, Any]:
        """
        Load checkpoint state, invalidating entries whose extraction config_hash changed
        or clearing failed lists only on explicit --retry-failed.
        """
        if not self.checkpoint_path.exists():
            return {"config_hash": config_hash, "completed": {}, "failed": {}}
        data = json.loads(self.checkpoint_path.read_text(encoding="utf-8"))
        if data.get("config_hash") != config_hash:
            # Configuration changed: invalidate cached completions safely.
            self.reset_shards()
            return {"config_hash": config_hash, "completed": {}, "failed": {}}
        return {
            "config_hash": config_hash,
            "completed": dict(data.get("completed") or {}),
            "failed": dict(data.get("failed") or {}),
        }

    def save_checkpoint_atomic(self, state: dict[str, Any]) -> None:
        tmp = self.checkpoint_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
        os.replace(tmp, self.checkpoint_path)

    def reset_shards(self) -> None:
        for p in (
            self.acoustic_jsonl,
            self.temporal_jsonl,
            self.transitions_jsonl,
            self.emotional_jsonl,
            self.aligned_emotion_jsonl,
            self.checkpoint_path,
        ):
            p.unlink(missing_ok=True)

    @staticmethod
    def append_jsonl_rows(path: Path, rows: list[dict[str, Any]]) -> None:
        if not rows:
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as fh:
            for row in rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    @staticmethod
    def _dedup_jsonl_by_key(path: Path, key_cols: list[str]) -> pd.DataFrame:
        if not path.exists():
            return pd.DataFrame()
        rows: list[dict[str, Any]] = []
        with path.open("r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    rows.append(json.loads(line))
        if not rows:
            return pd.DataFrame()
        df = pd.DataFrame(rows)
        available_keys = [k for k in key_cols if k in df.columns]
        if available_keys:
            df = df.drop_duplicates(subset=available_keys, keep="last").reset_index(drop=True)
        return df

    @staticmethod
    def write_parquet_atomic(df: pd.DataFrame, out_path: Path) -> Path:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = out_path.with_suffix(".parquet.tmp")
        df.to_parquet(tmp, index=False)
        os.replace(tmp, out_path)
        return out_path

    def compile_parquet_tables(self) -> dict[str, int]:
        """Materialize deduplicated Parquet tables from JSONL checkpoints without duplicate track rows."""
        counts: dict[str, int] = {}

        ac_df = self._dedup_jsonl_by_key(self.acoustic_jsonl, ["research_track_id"])
        if not ac_df.empty:
            self.write_parquet_atomic(ac_df, self.acoustic_parquet)
        counts["acoustic_rows"] = int(ac_df.shape[0])

        tr_df = self._dedup_jsonl_by_key(self.transitions_jsonl, ["research_track_id"])
        if not tr_df.empty:
            self.write_parquet_atomic(tr_df, self.transitions_parquet)
        counts["transition_rows"] = int(tr_df.shape[0])

        em_df = self._dedup_jsonl_by_key(self.emotional_jsonl, ["research_track_id"])
        if not em_df.empty:
            self.write_parquet_atomic(em_df, self.emotional_parquet)
        counts["emotional_trajectory_rows"] = int(em_df.shape[0])

        tm_df = self._dedup_jsonl_by_key(self.temporal_jsonl, ["research_track_id", "window_index"])
        if not tm_df.empty:
            self.write_parquet_atomic(tm_df, self.temporal_parquet)
        counts["temporal_window_rows"] = int(tm_df.shape[0])

        al_df = self._dedup_jsonl_by_key(self.aligned_emotion_jsonl, ["annotation_id"])
        if not al_df.empty:
            self.write_parquet_atomic(al_df, self.aligned_emotion_parquet)
        counts["aligned_emotion_rows"] = int(al_df.shape[0])

        return counts
