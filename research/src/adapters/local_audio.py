from __future__ import annotations

from pathlib import Path
from typing import Any, Iterator

from src.adapters.base import DatasetAdapter

LOCAL_AUDIO_CATALOG = {
    "midnight-pulse": {
        "title": "Midnight Pulse",
        "artists": ["VYBE Research Synth"],
        "album": "Phase 3 Audio-First Prototypes",
        "language": "zxx",
        "genres": ["Ambient", "Electronic"],
        "mood_tags": ["peaceful", "dreamy"],
    },
    "velvet-horizon": {
        "title": "Velvet Horizon",
        "artists": ["VYBE Research Synth"],
        "album": "Phase 3 Audio-First Prototypes",
        "language": "zxx",
        "genres": ["Ambient"],
        "mood_tags": ["nostalgic", "reflective"],
    },
    "warm-static": {
        "title": "Warm Static",
        "artists": ["VYBE Research Synth"],
        "album": "Phase 3 Audio-First Prototypes",
        "language": "zxx",
        "genres": ["Lo-Fi", "Ambient"],
        "mood_tags": ["peaceful", "melancholic"],
    },
    "iframe-companion-demo": {
        "title": "Evening Horizon (Hybrid Switch Demo)",
        "artists": ["VYBE Research Synth"],
        "album": "Phase 3 Audio-First Prototypes",
        "language": "en",
        "genres": ["Synth"],
        "mood_tags": ["hopeful", "dreamy"],
    },
}


class LocalCc0AudioAdapter(DatasetAdapter):
    dataset_id = "local_cc0_audio"

    def validate_source_presence(self) -> tuple[bool, list[str]]:
        if not self.root_dir.exists():
            return False, [str(self.root_dir)]
        wavs = sorted(self.root_dir.glob("*.wav"))
        if not wavs:
            return False, ["*.wav"]
        return True, []

    def iter_raw_records(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        if not self.root_dir.exists():
            return
        count = 0
        for wav_path in sorted(self.root_dir.glob("*.wav")):
            stem = wav_path.stem
            meta = LOCAL_AUDIO_CATALOG.get(stem, {})
            yield {
                "source_track_id": stem,
                "title": meta.get("title", stem),
                "artists": meta.get("artists", ["VYBE Research Synth"]),
                "album": meta.get("album"),
                "language": meta.get("language"),
                "language_source": "local_cc0_manifest",
                "genres": meta.get("genres", []),
                "mood_tags": meta.get("mood_tags", []),
                "duration_seconds": None,
                "audio_path": str(wav_path.resolve()),
                "annotation_type": "editorial_tag",
                "annotation_source": "vybe-cc0-prototype-manifest",
                "license": "CC0-1.0",
                "source_url": f"local://client/public/audio/{wav_path.name}",
            }
            count += 1
            if limit is not None and count >= limit:
                break
