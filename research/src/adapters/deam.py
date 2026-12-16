from __future__ import annotations

import csv
from pathlib import Path
from typing import Any, Iterator

from src.adapters.base import DatasetAdapter


class DeamAdapter(DatasetAdapter):
    dataset_id = "deam"

    def _find_static_csvs(self) -> list[Path]:
        if not self.root_dir.exists():
            return []
        found: list[Path] = []
        for pattern in (
            "static_annotations_averaged_songs_1_2000.csv",
            "static_annotations_averaged_songs_2000_2058.csv",
            "annotations_static.csv",
        ):
            for match in sorted(self.root_dir.rglob(pattern)):
                if match.is_file() and match not in found:
                    found.append(match)
        return found

    def _find_dynamic_csvs(self) -> tuple[Path | None, Path | None]:
        if not self.root_dir.exists():
            return None, None
        vals = sorted(self.root_dir.rglob("valence.csv"))
        aros = sorted(self.root_dir.rglob("arousal.csv"))
        return (vals[0] if vals else None, aros[0] if aros else None)

    def _build_audio_index(self) -> dict[str, Path]:
        index: dict[str, Path] = {}
        if not self.root_dir.exists():
            return index
        for mp3_path in self.root_dir.rglob("*.mp3"):
            if mp3_path.is_file():
                index.setdefault(mp3_path.stem.strip(), mp3_path.resolve())
        return index

    def _load_metadata_map(self) -> dict[str, dict[str, Any]]:
        meta: dict[str, dict[str, Any]] = {}
        if not self.root_dir.exists():
            return meta
        for path in sorted(self.root_dir.rglob("metadata_*.csv")):
            if not path.is_file():
                continue
            with path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    clean = {
                        k.strip(): (v.strip() if v is not None else "")
                        for k, v in row.items()
                        if k
                    }
                    sid = clean.get("song_id") or clean.get("Id") or clean.get("id") or ""
                    if not sid:
                        continue
                    meta[sid] = {
                        "title": clean.get("song_title")
                        or clean.get("Track")
                        or clean.get("Title")
                        or "",
                        "artist": clean.get("artist") or clean.get("Artist") or "",
                        "genre": clean.get("genre") or clean.get("Genre") or "",
                        "album": clean.get("album") or clean.get("Album") or None,
                    }
        return meta

    def _load_dynamic_map(
        self, val_path: Path | None, aro_path: Path | None, allowed_ids: set[str]
    ) -> dict[str, list[dict[str, Any]]]:
        if not val_path or not aro_path:
            return {}
        val_rows: dict[str, dict[str, str]] = {}
        with val_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            for row in csv.DictReader(fh):
                sid = (row.get("song_id") or "").strip()
                if sid in allowed_ids:
                    val_rows[sid] = row

        out: dict[str, list[dict[str, Any]]] = {}
        with aro_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            for row in csv.DictReader(fh):
                sid = (row.get("song_id") or "").strip()
                if sid not in val_rows:
                    continue
                v_row = val_rows[sid]
                series: list[dict[str, Any]] = []
                for col, v_raw in v_row.items():
                    if not col or not col.startswith("sample_"):
                        continue
                    try:
                        ms = float(col.replace("sample_", "").replace("ms", ""))
                    except ValueError:
                        continue
                    a_raw = row.get(col)
                    if (
                        v_raw is None
                        or a_raw is None
                        or not str(v_raw).strip()
                        or not str(a_raw).strip()
                    ):
                        continue
                    series.append(
                        {
                            "time_offset_seconds": round(ms / 1000.0, 3),
                            "valence_raw": float(v_raw),
                            "arousal_raw": float(a_raw),
                            "annotation_scale": "-1_to_1",
                            "annotation_source": "human",
                        }
                    )
                out[sid] = series
        return out

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        missing: list[str] = []
        if not self._find_static_csvs():
            missing.append("static_annotations_averaged_songs_1_2000.csv")
        if self.dataset_cfg.get("audio_available") and not self._build_audio_index():
            missing.append("MEMD_audio/*.mp3")
        return len(missing) == 0, missing

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        static_csvs = self._find_static_csvs()
        if not static_csvs:
            return

        buffered: list[tuple[dict[str, str], bool]] = []
        allowed_ids: set[str] = set()
        for csv_path in static_csvs:
            is_full_song = "2000_2058" in csv_path.name
            with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    clean = {
                        k.strip(): (v.strip() if v is not None else "")
                        for k, v in row.items()
                        if k
                    }
                    sid = clean.get("song_id")
                    if not sid or sid in allowed_ids:
                        continue
                    buffered.append((clean, is_full_song))
                    allowed_ids.add(sid)
                    if limit is not None and len(buffered) >= limit:
                        break
            if limit is not None and len(buffered) >= limit:
                break

        meta_map = self._load_metadata_map()
        audio_index = self._build_audio_index()
        val_csv, aro_csv = self._find_dynamic_csvs()
        dynamic_map = self._load_dynamic_map(val_csv, aro_csv, allowed_ids)

        for row, is_full_song in buffered:
            sid = row["song_id"]
            meta = meta_map.get(sid, {})
            audio_cand = audio_index.get(sid)
            genre = meta.get("genre")
            artist = meta.get("artist")
            yield {
                "source_track_id": sid,
                "title": meta.get("title") or f"DEAM Track {sid}",
                "artists": [artist] if artist else [],
                "album": meta.get("album"),
                "genres": [genre] if genre else [],
                "mood_tags": [],
                "duration_seconds": None if (audio_cand or is_full_song) else 45.0,
                "audio_path": str(audio_cand) if audio_cand else None,
                "valence_raw": row.get("valence_mean") or None,
                "arousal_raw": row.get("arousal_mean") or None,
                "annotation_scale": "1_to_9",
                "annotation_source": "MediaEval DEAM crowd annotations",
                "annotation_type": "human",
                "temporal_annotations": dynamic_map.get(sid, []),
                "license": self.dataset_cfg.get("license"),
                "source_url": self.dataset_cfg.get("official_source_url"),
            }
