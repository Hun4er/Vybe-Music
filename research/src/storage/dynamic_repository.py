from __future__ import annotations

import hashlib
import json
import os
import shutil
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

import pandas as pd

if TYPE_CHECKING:
    from src.features.dynamic_extractor import DynamicTrackBundle

TABLE_NAMES = (
    "acoustic",
    "normalized",
    "embeddings",
    "transitions",
    "predictions",
    "metadata",
)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(65536):
            h.update(chunk)
    return h.hexdigest()


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp.{os.getpid()}.{uuid.uuid4().hex[:6]}")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class DynamicCatalogError(RuntimeError):
    """Raised when dynamic catalog integrity, schema, or versioning fails."""


class DuplicateDynamicRecordingError(ValueError):
    """Raised when publishing an already-indexed recording without explicit replacement."""


class BaselineMutationForbiddenError(PermissionError):
    """Raised when attempting to modify or remove an immutable baseline recording."""


class DynamicFeatureStore:
    """
    Atomic, versioned Parquet storage for the Phase 8.5 dynamic catalog expansion partition
    (`data/dynamic_catalog`), strictly separate from immutable Phase 5/6 baseline tables.
    """

    def __init__(self, base_dir: Path) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.root = self.base_dir / "data" / "dynamic_catalog"
        self.versions_dir = self.root / "versions"
        self.manifest_path = self.root / "catalog_manifest.json"
        self._lock = threading.Lock()
        self._baseline_ids_cache: set[str] | None = None
        self._baseline_count_cache: int | None = None
        self._baseline_schema_cache: str | None = None

    def _get_baseline_info(self) -> tuple[set[str], int, str]:
        if self._baseline_ids_cache is not None and self._baseline_count_cache is not None:
            return self._baseline_ids_cache, self._baseline_count_cache, self._baseline_schema_cache or "1.0.0"
        ac_path = self.base_dir / "data" / "features" / "acoustic" / "acoustic_features.parquet"
        if not ac_path.exists():
            raise FileNotFoundError(f"Immutable baseline table missing: {ac_path}")
        df = pd.read_parquet(ac_path, columns=["research_track_id", "feature_schema_version"])
        self._baseline_ids_cache = set(df["research_track_id"].astype(str))
        self._baseline_count_cache = int(len(df))
        self._baseline_schema_cache = (
            str(df["feature_schema_version"].iloc[0]) if len(df) > 0 else "1.0.0"
        )
        return self._baseline_ids_cache, self._baseline_count_cache, self._baseline_schema_cache

    def _default_manifest(self) -> dict[str, Any]:
        _, base_cnt, schema_ver = self._get_baseline_info()
        return {
            "active_version": "baseline_v1",
            "previous_version": None,
            "baseline_count": base_cnt,
            "dynamic_total_count": 0,
            "dynamic_active_count": 0,
            "dynamic_revoked_count": 0,
            "feature_schema_version": schema_ver,
            "version_history": ["baseline_v1"],
            "updated_at_utc": datetime.now(timezone.utc).isoformat(),
        }

    def get_manifest(self) -> dict[str, Any]:
        if not self.manifest_path.exists():
            return self._default_manifest()
        return json.loads(self.manifest_path.read_text(encoding="utf-8"))

    def _load_version_tables(self, version_id: str) -> dict[str, pd.DataFrame] | None:
        if version_id == "baseline_v1":
            return None
        v_dir = self.versions_dir / version_id
        v_man_path = v_dir / "version_manifest.json"
        if not v_man_path.exists():
            raise DynamicCatalogError(f"Missing version manifest for '{version_id}': {v_man_path}")
        v_man = json.loads(v_man_path.read_text(encoding="utf-8"))
        checksums: dict[str, str] = v_man.get("table_sha256") or {}

        tables: dict[str, pd.DataFrame] = {}
        for name in TABLE_NAMES:
            t_path = v_dir / f"dynamic_{name}.parquet"
            if not t_path.exists():
                raise DynamicCatalogError(f"Missing dynamic Parquet table '{name}' in '{version_id}'")
            expected_sha = checksums.get(name)
            actual_sha = _sha256_file(t_path)
            if not expected_sha or actual_sha != expected_sha:
                raise DynamicCatalogError(
                    f"Checksum mismatch on dynamic_{name}.parquet in '{version_id}': expected {expected_sha}, got {actual_sha}"
                )
            tables[name] = pd.read_parquet(t_path)
        return tables

    def load_active_tables(self) -> tuple[str, dict[str, pd.DataFrame] | None]:
        manifest = self.get_manifest()
        active_ver = str(manifest.get("active_version") or "baseline_v1")
        return active_ver, self._load_version_tables(active_ver)

    def _write_new_version_atomic(
        self,
        tables: dict[str, pd.DataFrame],
        manifest: dict[str, Any],
    ) -> dict[str, Any]:
        _, base_cnt, schema_ver = self._get_baseline_info()
        ts_ver = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "_" + uuid.uuid4().hex[:6]
        ver_id = f"dyn_{ts_ver}"

        self.versions_dir.mkdir(parents=True, exist_ok=True)
        tmp_dir = self.versions_dir / f".staging_{ver_id}_{os.getpid()}"
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)
        tmp_dir.mkdir(parents=True, exist_ok=True)

        meta_df = tables["metadata"]
        active_cnt = int((meta_df["active"].astype(bool) & (~meta_df["revoked"].astype(bool))).sum()) if not meta_df.empty else 0
        revoked_cnt = int(meta_df["revoked"].astype(bool).sum()) if not meta_df.empty else 0
        total_cnt = int(len(meta_df))

        table_sha: dict[str, str] = {}
        try:
            for name in TABLE_NAMES:
                out_p = tmp_dir / f"dynamic_{name}.parquet"
                tables[name].to_parquet(out_p, index=False)
                table_sha[name] = _sha256_file(out_p)

            v_manifest = {
                "version_id": ver_id,
                "previous_version": manifest.get("active_version"),
                "feature_schema_version": schema_ver,
                "baseline_count": base_cnt,
                "dynamic_total_count": total_cnt,
                "dynamic_active_count": active_cnt,
                "dynamic_revoked_count": revoked_cnt,
                "table_sha256": table_sha,
                "created_at_utc": datetime.now(timezone.utc).isoformat(),
            }
            (tmp_dir / "version_manifest.json").write_text(
                json.dumps(v_manifest, indent=2), encoding="utf-8"
            )
            final_dir = self.versions_dir / ver_id
            tmp_dir.rename(final_dir)
        except Exception:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            raise

        history = list(manifest.get("version_history") or ["baseline_v1"])
        history.append(ver_id)
        new_manifest = {
            "active_version": ver_id,
            "previous_version": manifest.get("active_version"),
            "baseline_count": base_cnt,
            "dynamic_total_count": total_cnt,
            "dynamic_active_count": active_cnt,
            "dynamic_revoked_count": revoked_cnt,
            "feature_schema_version": schema_ver,
            "version_history": history[-100:],
            "updated_at_utc": datetime.now(timezone.utc).isoformat(),
        }
        _atomic_write_json(self.manifest_path, new_manifest)
        return new_manifest

    def publish_bundle(
        self,
        bundle: DynamicTrackBundle,
        *,
        allow_replace: bool = False,
    ) -> dict[str, Any]:
        return self.publish_bundles_batch([bundle], allow_replace=allow_replace)

    def publish_bundles_batch(
        self,
        bundles: list[DynamicTrackBundle],
        *,
        allow_replace: bool = False,
    ) -> dict[str, Any]:
        if not bundles:
            raise ValueError("Cannot publish empty bundle batch.")
        with self._lock:
            baseline_ids, _, expected_schema = self._get_baseline_info()
            manifest = self.get_manifest()
            active_ver = str(manifest.get("active_version") or "baseline_v1")
            cur_tables = self._load_version_tables(active_ver)

            existing_active_ids: set[str] = set()
            existing_active_checksums: set[str] = set()
            if cur_tables is not None and not cur_tables["metadata"].empty:
                meta_cur = cur_tables["metadata"]
                active_mask = meta_cur["active"].astype(bool) & (~meta_cur["revoked"].astype(bool))
                active_meta = meta_cur[active_mask]
                existing_active_ids = set(active_meta["research_track_id"].astype(str))
                existing_active_checksums = set(active_meta["audio_checksum"].astype(str))

            batch_ids: set[str] = set()
            batch_checksums: set[str] = set()
            for bundle in bundles:
                tid = str(bundle.research_track_id)
                if tid in baseline_ids:
                    raise BaselineMutationForbiddenError(
                        f"Refusing to publish dynamic track '{tid}': collides with immutable baseline partition."
                    )
                got_schema = str(bundle.acoustic_row.get("feature_schema_version") or "")
                if got_schema != expected_schema:
                    raise DynamicCatalogError(
                        f"Feature schema version mismatch: expected '{expected_schema}', got '{got_schema}'."
                    )
                if tid in batch_ids:
                    raise DuplicateDynamicRecordingError(
                        f"Duplicate recording '{tid}' within same batch publication."
                    )
                csum = str(bundle.metadata_row.get("audio_checksum") or "")
                if csum and csum in batch_checksums:
                    raise DuplicateDynamicRecordingError(
                        f"Duplicate audio checksum '{csum[:12]}...' within same batch publication."
                    )
                if not allow_replace:
                    if tid in existing_active_ids:
                        raise DuplicateDynamicRecordingError(
                            f"Dynamic recording '{tid}' already exists in active catalog '{active_ver}'."
                        )
                    if csum and csum in existing_active_checksums:
                        raise DuplicateDynamicRecordingError(
                            f"Duplicate audio checksum '{csum[:12]}...' already indexed in dynamic catalog."
                        )
                batch_ids.add(tid)
                if csum:
                    batch_checksums.add(csum)

            new_rows = {
                "acoustic": pd.DataFrame([b.acoustic_row for b in bundles]),
                "normalized": pd.DataFrame([b.normalized_row for b in bundles]),
                "embeddings": pd.DataFrame([b.embedding_row for b in bundles]),
                "transitions": pd.DataFrame([b.transition_row for b in bundles]),
                "predictions": pd.DataFrame([b.prediction_row for b in bundles]),
                "metadata": pd.DataFrame([b.metadata_row for b in bundles]),
            }

            if cur_tables is None or cur_tables["metadata"].empty:
                merged = new_rows
            else:
                merged = {}
                for name in TABLE_NAMES:
                    df_old = cur_tables[name]
                    df_filtered = df_old[~df_old["research_track_id"].astype(str).isin(batch_ids)]
                    merged[name] = pd.concat([df_filtered, new_rows[name]], ignore_index=True)

            return self._write_new_version_atomic(merged, manifest)

    def revoke_or_remove(
        self,
        recording_id: str,
        *,
        reason: str = "license_revoked",
        mode: Literal["revoke", "remove"] = "revoke",
    ) -> dict[str, Any]:
        with self._lock:
            baseline_ids, _, _ = self._get_baseline_info()
            tid = str(recording_id)
            if tid in baseline_ids:
                raise BaselineMutationForbiddenError(
                    f"Cannot revoke or delete immutable baseline recording '{tid}' via dynamic partition."
                )

            manifest = self.get_manifest()
            active_ver = str(manifest.get("active_version") or "baseline_v1")
            cur_tables = self._load_version_tables(active_ver)
            if cur_tables is None or cur_tables["metadata"].empty:
                raise KeyError(f"Dynamic recording '{tid}' not found (dynamic catalog is empty).")

            meta_df = cur_tables["metadata"].copy()
            mask = meta_df["research_track_id"].astype(str) == tid
            if not bool(mask.any()):
                raise KeyError(f"Dynamic recording '{tid}' not found in version '{active_ver}'.")

            if mode == "remove":
                updated = {
                    name: cur_tables[name][cur_tables[name]["research_track_id"].astype(str) != tid].reset_index(
                        drop=True
                    )
                    for name in TABLE_NAMES
                }
            else:
                meta_df.loc[mask, "active"] = False
                meta_df.loc[mask, "revoked"] = True
                meta_df.loc[mask, "revocation_reason"] = str(reason)
                updated = {**cur_tables, "metadata": meta_df}

            return self._write_new_version_atomic(updated, manifest)

    def rollback(self, target_version: str | None = None) -> dict[str, Any]:
        with self._lock:
            manifest = self.get_manifest()
            prev = target_version or manifest.get("previous_version") or "baseline_v1"
            prev = str(prev)

            # Validate checksums on target version before committing atomic pointer swap
            tables = self._load_version_tables(prev)
            _, base_cnt, schema_ver = self._get_baseline_info()
            if tables is None or tables["metadata"].empty:
                tot = 0
                act = 0
                rev = 0
            else:
                m = tables["metadata"]
                tot = int(len(m))
                act = int((m["active"].astype(bool) & (~m["revoked"].astype(bool))).sum())
                rev = int(m["revoked"].astype(bool).sum())

            new_manifest = {
                "active_version": prev,
                "previous_version": manifest.get("active_version"),
                "baseline_count": base_cnt,
                "dynamic_total_count": tot,
                "dynamic_active_count": act,
                "dynamic_revoked_count": rev,
                "feature_schema_version": schema_ver,
                "version_history": list(manifest.get("version_history") or ["baseline_v1"]),
                "updated_at_utc": datetime.now(timezone.utc).isoformat(),
            }
            _atomic_write_json(self.manifest_path, new_manifest)
            return new_manifest
