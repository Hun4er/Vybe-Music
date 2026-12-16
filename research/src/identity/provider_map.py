from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from src.validation.schemas import CanonicalTrack


class ProviderReference(BaseModel):
    research_track_id: str
    recording_group_id: str | None = None
    recording_mbid: str | None = None
    isrc: str | None = None
    provider: Literal[
        "research_dataset",
        "local-audio",
        "youtube",
        "musicbrainz",
        "future_audio_provider",
    ]
    external_id: str
    match_status: Literal["verified", "candidate", "unverified", "unavailable"] = (
        "unverified"
    )
    match_confidence: float = Field(default=0.0, ge=0.0, le=1.0)


def build_provider_mappings(tracks: list[CanonicalTrack]) -> list[ProviderReference]:
    refs: list[ProviderReference] = []
    for track in tracks:
        refs.append(
            ProviderReference(
                research_track_id=track.research_track_id,
                recording_group_id=track.recording_group_id,
                recording_mbid=track.recording_mbid,
                isrc=track.isrc,
                provider="local-audio"
                if track.dataset_id == "local_cc0_audio"
                else "research_dataset",
                external_id=track.source_track_id,
                match_status="verified" if track.audio_available else "candidate",
                match_confidence=1.0 if track.audio_available else 0.7,
            )
        )
    return refs


def export_provider_mappings(
    refs: list[ProviderReference], output_path: Path
) -> Path:
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = [ref.model_dump() for ref in refs]
    output_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return output_path
