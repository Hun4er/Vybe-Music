from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class CanonicalTrack(BaseModel):
    research_track_id: str = Field(min_length=3, max_length=128)
    dataset_id: str = Field(min_length=2, max_length=64)
    dataset_version: str = Field(min_length=1, max_length=64)
    source_track_id: str = Field(min_length=1, max_length=128)
    recording_mbid: str | None = None
    isrc: str | None = None

    title: str = Field(min_length=1, max_length=500)
    title_raw: str | None = None
    artists: list[str] = Field(default_factory=list)
    artists_raw: list[str] = Field(default_factory=list)
    album: str | None = None
    release_year: int | None = None
    language: str | None = None
    language_source: str | None = None
    genres: list[str] = Field(default_factory=list)

    mood_tags: list[str] = Field(default_factory=list)
    source_mood_tags: list[str] = Field(default_factory=list)
    unmapped_mood_tags: list[str] = Field(default_factory=list)

    duration_seconds: float | None = Field(default=None, ge=0.0)
    audio_path: str | None = None
    audio_available: bool = False
    audio_format: str | None = None
    sample_rate: int | None = Field(default=None, gt=0)
    channels: int | None = Field(default=None, gt=0)
    audio_checksum: str | None = None
    audio_fingerprint: str | None = None

    # Emotional dimensions remain None when missing; NEVER treat missing as 0.0 neutral.
    valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    dominance: float | None = Field(default=None, ge=-1.0, le=1.0)
    valence_raw: float | None = None
    arousal_raw: float | None = None
    dominance_raw: float | None = None
    annotation_scale: str | None = None
    annotation_source: str | None = None
    annotation_confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    annotation_count: int | None = Field(default=None, ge=0)
    annotation_type: Literal["human", "editorial_tag", "metadata_only", "hybrid"] = (
        "metadata_only"
    )

    license: str = Field(min_length=1, max_length=256)
    source_url: str | None = None
    cultural_metadata: dict[str, Any] | None = None
    recording_group_id: str | None = None
    split: Literal["train", "validation", "test"] | None = None
    official_split: Literal["train", "validation", "test"] | None = None
    schema_version: str = "1.0.0"
    processing_version: str = "0.4.0"

    @field_validator("release_year")
    @classmethod
    def check_release_year(cls, value: int | None) -> int | None:
        if value is None:
            return None
        if value < 1900 or value > 2030:
            raise ValueError(f"release_year out of valid range: {value}")
        return value


class EmotionAnnotationRecord(BaseModel):
    annotation_id: str
    research_track_id: str
    dataset_id: str
    source_track_id: str
    annotator_id: str | None = None
    time_offset_seconds: float | None = Field(default=None, ge=0.0)
    valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    dominance: float | None = Field(default=None, ge=-1.0, le=1.0)
    valence_raw: float | None = None
    arousal_raw: float | None = None
    dominance_raw: float | None = None
    annotation_scale: str
    annotation_source: Literal["human", "editorial_tag"] = "human"
    agreement_score: float | None = None


class RejectedRecord(BaseModel):
    dataset_id: str
    source_track_id: str | None = None
    reason_code: str
    reason_detail: str
    raw_preview: str | None = None


class RunManifest(BaseModel):
    run_id: str
    command: str
    dataset_versions: dict[str, str] = Field(default_factory=dict)
    schema_version: str = "1.0.0"
    processing_version: str = "0.4.0"
    config_hash: str
    input_checksums: dict[str, str] = Field(default_factory=dict)
    output_checksums: dict[str, str] = Field(default_factory=dict)
    seed: int = 42
    timestamp_utc: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    dependencies: dict[str, str] = Field(default_factory=dict)
    record_counts: dict[str, int] = Field(default_factory=dict)
    rejected_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    resource_summary: dict[str, Any] = Field(default_factory=dict)
