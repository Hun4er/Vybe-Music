from __future__ import annotations

import csv
from pathlib import Path
from typing import Any, Iterator

import pandas as pd

from src.adapters.base import DatasetAdapter

FMA_SPLIT_MAP = {
    "training": "train",
    "train": "train",
    "validation": "validation",
    "val": "validation",
    "test": "test",
}


class FmaAdapter(DatasetAdapter):
    dataset_id = "fma_small"

    def _find_tracks_csv(self) -> Path | None:
        for rel in ("fma_metadata/tracks.csv", "tracks.csv"):
            cand = self.root_dir / rel
            if cand.exists():
                return cand
        if self.root_dir.exists():
            matches = sorted(self.root_dir.rglob("tracks.csv"))
            if matches:
                return matches[0]
        return None

    def _find_audio_path(self, tid: str) -> Path | None:
        if not tid.isdigit():
            return None
        padded = tid.zfill(6)
        rel = Path(padded[:3]) / f"{padded}.mp3"
        for cand in (
            self.root_dir / "fma_small" / rel,
            self.root_dir / rel,
        ):
            if cand.exists():
                return cand.resolve()
        return None

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        missing: list[str] = []
        if self._find_tracks_csv() is None:
            missing.append("fma_metadata/tracks.csv")
        if self.dataset_cfg.get("audio_available") and self.root_dir.exists():
            if not any((self.root_dir / "fma_small").rglob("*.mp3")) and not any(
                self.root_dir.rglob("*.mp3")
            ):
                missing.append("fma_small/*.mp3")
        return len(missing) == 0, missing

    def _is_multiindex_tracks_csv(self, path: Path) -> bool:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            first_line = fh.readline().strip()
            second_line = fh.readline().strip()
        return first_line.startswith(",album,") or "track_id" in second_line.lower()

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        tracks_csv = self._find_tracks_csv()
        if tracks_csv is None:
            return

        if not self._is_multiindex_tracks_csv(tracks_csv):
            count = 0
            with tracks_csv.open("r", encoding="utf-8", errors="replace", newline="") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    tid = (row.get("track_id") or row.get("id") or "").strip()
                    if not tid:
                        continue
                    title = (
                        row.get("title") or row.get("track_title") or ""
                    ).strip() or f"FMA Track {tid}"
                    artist = (row.get("artist") or row.get("artist_name") or "").strip()
                    album = (
                        row.get("album") or row.get("album_title") or ""
                    ).strip() or None
                    genre = (row.get("genre_top") or row.get("genre") or "").strip()
                    dur_s = (
                        row.get("duration") or row.get("duration_seconds") or ""
                    ).strip()
                    duration = float(dur_s) if dur_s else None
                    split = (row.get("split") or "").strip().lower()
                    audio_cand = self._find_audio_path(tid)
                    yield {
                        "source_track_id": tid,
                        "title": title,
                        "artists": [artist] if artist else [],
                        "album": album,
                        "language": row.get("language") or None,
                        "language_source": "fma_metadata" if row.get("language") else None,
                        "genres": [genre] if genre else [],
                        "mood_tags": [],
                        "duration_seconds": duration,
                        "audio_path": str(audio_cand) if audio_cand else None,
                        "annotation_type": "metadata_only",
                        "annotation_source": "fma_metadata",
                        "license": row.get("license") or self.dataset_cfg.get("license"),
                        "official_split": FMA_SPLIT_MAP.get(split),
                    }
                    count += 1
                    if limit is not None and count >= limit:
                        break
            return

        # Real FMA multi-header CSV: stream in chunks so peak RAM stays minimal.
        count = 0
        for chunk in pd.read_csv(
            tracks_csv, index_col=0, header=[0, 1], chunksize=2000, low_memory=False
        ):
            if ("set", "subset") in chunk.columns:
                chunk = chunk[chunk[("set", "subset")] == "small"]
            for track_idx, row in chunk.iterrows():
                tid = str(track_idx).strip()
                title = row.get(("track", "title"))
                title_str = (
                    str(title).strip()
                    if pd.notna(title) and str(title).strip()
                    else f"FMA Track {tid}"
                )
                artist = row.get(("artist", "name"))
                artist_str = str(artist).strip() if pd.notna(artist) else ""
                album = row.get(("album", "title"))
                album_str = (
                    str(album).strip()
                    if pd.notna(album) and str(album).strip()
                    else None
                )
                genre = row.get(("track", "genre_top"))
                genre_str = str(genre).strip() if pd.notna(genre) else ""
                lang = row.get(("track", "language_code"))
                lang_str = (
                    str(lang).strip()
                    if pd.notna(lang) and str(lang).strip()
                    else None
                )
                dur = row.get(("track", "duration"))
                duration_val = float(dur) if pd.notna(dur) else None
                split_raw = row.get(("set", "split"))
                split_key = (
                    str(split_raw).strip().lower() if pd.notna(split_raw) else ""
                )
                lic = row.get(("track", "license"))
                lic_str = (
                    str(lic).strip()
                    if pd.notna(lic) and str(lic).strip()
                    else self.dataset_cfg.get("license")
                )
                audio_cand = self._find_audio_path(tid)

                yield {
                    "source_track_id": tid,
                    "title": title_str,
                    "artists": [artist_str] if artist_str else [],
                    "album": album_str,
                    "language": lang_str,
                    "language_source": "fma_metadata" if lang_str else None,
                    "genres": [genre_str] if genre_str else [],
                    "mood_tags": [],
                    "duration_seconds": duration_val,
                    "audio_path": str(audio_cand) if audio_cand else None,
                    "annotation_type": "metadata_only",
                    "annotation_source": "fma_metadata",
                    "license": lic_str,
                    "source_url": f"https://freemusicarchive.org/music/{tid}",
                    "official_split": FMA_SPLIT_MAP.get(split_key),
                }
                count += 1
                if limit is not None and count >= limit:
                    return
