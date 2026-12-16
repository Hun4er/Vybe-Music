from __future__ import annotations

import csv
from pathlib import Path
from typing import Any, Iterator

from src.adapters.base import DatasetAdapter


def _load_split_map(splits_dir: Path) -> dict[str, str]:
    split_map: dict[str, str] = {}
    candidates = {
        "train": splits_dir / "autotagging_moodtheme-train.tsv",
        "validation": splits_dir / "autotagging_moodtheme-validation.tsv",
        "test": splits_dir / "autotagging_moodtheme-test.tsv",
    }
    for split_name, path in candidates.items():
        if not path.exists():
            continue
        with path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            reader = csv.reader(fh, delimiter="\t")
            header = next(reader, None)
            if not header:
                continue
            for row in reader:
                if row:
                    split_map[row[0].strip()] = split_name
    return split_map


def _load_selected_raw_meta(
    raw_meta_path: Path, selected_ids: set[str] | None = None
) -> dict[str, dict[str, str]]:
    """
    Stream raw.meta.tsv and retain ONLY records needed for selected track IDs
    to keep peak memory minimal even on large TSV metadata files.
    """
    if not raw_meta_path.exists():
        return {}
    out: dict[str, dict[str, str]] = {}
    with raw_meta_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
        reader = csv.DictReader(fh, delimiter="\t")
        for row in reader:
            tid = (row.get("TRACK_ID") or "").strip()
            if not tid:
                continue
            if selected_ids is None or tid in selected_ids:
                out[tid] = {
                    "artist_name": (row.get("ARTIST_NAME") or "").strip(),
                    "track_name": (row.get("TRACK_NAME") or "").strip(),
                    "album_name": (row.get("ALBUM_NAME") or "").strip(),
                    "release_date": (row.get("RELEASE_DATE") or "").strip(),
                    "url": (row.get("URL") or "").strip(),
                }
                if selected_ids is not None and len(out) >= len(selected_ids):
                    break
    return out


class MtgJamendoAdapter(DatasetAdapter):
    dataset_id = "mtg_jamendo_moodtheme"

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        missing: list[str] = []
        tsv = self.root_dir / "autotagging_moodtheme.tsv"
        if not tsv.exists():
            missing.append("autotagging_moodtheme.tsv")
        return (len(missing) == 0, missing)

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        tsv = self.root_dir / "autotagging_moodtheme.tsv"
        if not tsv.exists():
            return

        # Pass 1: collect bounded track rows first so raw.meta.tsv lookup stays tiny.
        buffered: list[tuple[str, str, str, str, float | None, list[str]]] = []
        selected_ids: set[str] = set()
        with tsv.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            reader = csv.reader(fh, delimiter="\t")
            header = next(reader, None)
            if not header:
                return
            for row in reader:
                if len(row) < 6:
                    continue
                track_id = row[0].strip()
                artist_id = row[1].strip()
                album_id = row[2].strip()
                rel_path = row[3].strip()
                try:
                    duration = float(row[4].strip()) if row[4].strip() else None
                except ValueError:
                    duration = None
                tags = [t.strip() for t in row[5:] if t.strip()]
                buffered.append(
                    (track_id, artist_id, album_id, rel_path, duration, tags)
                )
                selected_ids.add(track_id)
                if limit is not None and len(buffered) >= limit:
                    break

        meta_map = _load_selected_raw_meta(
            self.root_dir / "raw.meta.tsv", selected_ids=selected_ids
        )
        split_map = _load_split_map(self.root_dir / "splits" / "split-0")

        for track_id, artist_id, album_id, rel_path, duration, tags in buffered:
            meta = meta_map.get(track_id, {})
            title = meta.get("track_name") or f"Jamendo Track {track_id}"
            artist = meta.get("artist_name") or (
                f"Jamendo Artist {artist_id}" if artist_id else None
            )
            album = meta.get("album_name") or (
                f"Jamendo Album {album_id}" if album_id else None
            )
            release_date = meta.get("release_date") or ""
            release_year = (
                release_date[:4] if len(release_date) >= 4 and release_date[:4].isdigit() else None
            )
            audio_candidate = (self.root_dir / "audio" / rel_path) if rel_path else None
            audio_path = (
                str(audio_candidate.resolve())
                if audio_candidate is not None and audio_candidate.exists()
                else None
            )

            yield {
                "source_track_id": track_id,
                "title": title,
                "artists": [artist] if artist else [],
                "album": album,
                "release_year": release_year,
                "language": None,
                "language_source": "unknown_in_mtg_jamendo_moodtheme",
                "genres": [],
                "mood_tags": tags,
                "duration_seconds": duration,
                "audio_path": audio_path,
                "annotation_type": "editorial_tag",
                "annotation_source": "jamendo-artist-tags",
                "license": self.dataset_cfg.get("license"),
                "source_url": meta.get("url")
                or f"https://www.jamendo.com/track/{track_id.replace('track_', '')}",
                "official_split": split_map.get(track_id),
            }
