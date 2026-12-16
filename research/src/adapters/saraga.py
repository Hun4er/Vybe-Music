from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterator

from src.adapters.base import DatasetAdapter

MULTITRACK_STEM_MARKERS = (
    ".vocal",
    ".violin",
    ".mridangam",
    ".ghatam",
    ".tambura",
    ".tabla",
    ".harmonium",
    ".sarangi",
    ".sitar",
)


class SaragaHindustaniAdapter(DatasetAdapter):
    dataset_id = "saraga_hindustani"

    def _find_track_audio(self, json_path: Path) -> Path | None:
        for ext in (".mp3", ".wav", ".flac"):
            direct = json_path.with_suffix(ext)
            if direct.exists():
                return direct.resolve()
        candidates = [
            p
            for p in sorted(json_path.parent.iterdir())
            if p.is_file()
            and p.suffix.lower() in {".mp3", ".wav", ".flac"}
            and not any(marker in p.stem.lower() for marker in MULTITRACK_STEM_MARKERS)
        ]
        if candidates:
            return candidates[0].resolve()
        return None

    def _collect_companion_annotations(self, track_dir: Path) -> list[str]:
        files: list[str] = []
        for p in sorted(track_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in {".txt", ".csv", ".tsv"}:
                files.append(p.name)
        return files

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        if self.root_dir.exists() and any(self.root_dir.rglob("*.json")):
            return True, []
        return False, ["saraga1.5_hindustani JSON metadata"]

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        if not self.root_dir.exists():
            return
        count = 0
        for json_path in sorted(self.root_dir.rglob("*.json")):
            if json_path.name.startswith("."):
                continue
            try:
                payload = json.loads(json_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if not isinstance(payload, dict) or not payload.get("title"):
                continue
            if not any(k in payload for k in ("raags", "taals", "artists", "mbid")):
                continue

            tid = str(payload.get("mbid") or json_path.stem).strip()
            title = str(payload.get("title") or json_path.stem).strip()

            artists: list[str] = []
            instruments: list[str] = []
            for entry in payload.get("artists") or []:
                if not isinstance(entry, dict):
                    continue
                name = str(
                    entry.get("artist", {}).get("name") or entry.get("name") or ""
                ).strip()
                if name and name not in artists:
                    artists.append(name)
                inst_obj = entry.get("instrument") or {}
                inst = (
                    str(inst_obj.get("name") or "").strip()
                    if isinstance(inst_obj, dict)
                    else str(inst_obj).strip()
                )
                if inst and inst not in instruments:
                    instruments.append(inst)

            raags = [
                str(r.get("common_name") or r.get("name") or "").strip()
                for r in (payload.get("raags") or [])
                if isinstance(r, dict)
            ]
            raags = [r for r in raags if r]
            taals = [
                str(t.get("common_name") or t.get("name") or "").strip()
                for t in (payload.get("taals") or [])
                if isinstance(t, dict)
            ]
            taals = [t for t in taals if t]

            audio_cand = self._find_track_audio(json_path)
            companions = self._collect_companion_annotations(json_path.parent)

            length_val = payload.get("length")
            duration_sec: float | None = None
            if length_val is not None:
                try:
                    num = float(length_val)
                    # Saraga JSON `length` is occasionally milliseconds if > 7200.
                    duration_sec = num / 1000.0 if num > 7200.0 else num
                except (TypeError, ValueError):
                    duration_sec = None

            concert_title = payload.get("concert_title") or payload.get("release_title")
            if isinstance(payload.get("concert"), dict):
                concert_title = payload["concert"].get("title") or concert_title

            cultural_metadata = {
                "tradition": "Indian Art Music (Hindustani)",
                "raags": raags,
                "taals": taals,
                "instruments": instruments,
                "concert_title": concert_title,
                "tonic": payload.get("tonic"),
                "companion_annotation_files": companions,
            }

            # Keep Indian classical metadata distinct; do NOT coerce into Western mood tags.
            yield {
                "source_track_id": tid,
                "recording_mbid": payload.get("mbid"),
                "title": title,
                "artists": artists,
                "album": concert_title,
                "genres": ["Indian Art Music (Hindustani)"],
                "mood_tags": [],
                "duration_seconds": duration_sec,
                "audio_path": str(audio_cand) if audio_cand else None,
                "annotation_type": "metadata_only",
                "annotation_source": "CompMusic Saraga metadata",
                "cultural_metadata": cultural_metadata,
                "license": self.dataset_cfg.get("license"),
                "source_url": self.dataset_cfg.get("official_source_url"),
            }
            count += 1
            if limit is not None and count >= limit:
                break
