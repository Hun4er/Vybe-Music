from __future__ import annotations

import json
from typing import Any, Iterator

from src.adapters.base import DatasetAdapter


class CuratedMultilingualAdapter(DatasetAdapter):
    dataset_id = "curated_multilingual"

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        manifest = self.root_dir / "curated_references.json"
        if manifest.exists():
            return True, []
        return False, ["curated_references.json"]

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        manifest = self.root_dir / "curated_references.json"
        if not manifest.exists():
            return
        items = json.loads(manifest.read_text(encoding="utf-8"))
        if not isinstance(items, list):
            return
        for idx, item in enumerate(items):
            if limit is not None and idx >= limit:
                break
            yield {
                "source_track_id": item.get("source_track_id"),
                "recording_mbid": item.get("recording_mbid"),
                "isrc": item.get("isrc"),
                "title": item.get("title"),
                "artists": item.get("artists") or [],
                "album": item.get("album"),
                "release_year": item.get("release_year"),
                "language": item.get("language"),
                "language_source": item.get("language_source") or "curated_metadata",
                "genres": item.get("genres") or [],
                "mood_tags": item.get("mood_tags") or [],
                "duration_seconds": item.get("duration_seconds"),
                # Metadata-only references MUST NOT fabricate or copy copyrighted audio paths.
                "audio_path": None,
                "annotation_type": "metadata_only",
                "annotation_source": item.get("annotation_source") or "curated_metadata",
                "license": self.dataset_cfg.get("license"),
                "source_url": item.get("source_url"),
            }
