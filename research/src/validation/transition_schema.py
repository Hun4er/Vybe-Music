from __future__ import annotations

import csv
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

TRANSITION_COLUMNS = [
    "transition_id",
    "seed_research_track_id",
    "candidate_research_track_id",
    "recommendation_mode",
    "emotional_compatibility_rating",
    "acoustic_compatibility_rating",
    "transition_smoothness_rating",
    "emotional_progression_rating",
    "overall_vibe_match_rating",
    "annotator_id",
    "annotation_confidence",
    "annotation_notes",
    "annotation_timestamp",
]


class TransitionAnnotation(BaseModel):
    transition_id: str = Field(min_length=2, max_length=100)
    seed_research_track_id: str = Field(min_length=3, max_length=128)
    candidate_research_track_id: str = Field(min_length=3, max_length=128)
    recommendation_mode: Literal["stay", "deeper"]
    emotional_compatibility_rating: int = Field(ge=1, le=5)
    acoustic_compatibility_rating: int = Field(ge=1, le=5)
    transition_smoothness_rating: int = Field(ge=1, le=5)
    emotional_progression_rating: int = Field(ge=1, le=5)
    overall_vibe_match_rating: int = Field(ge=1, le=5)
    annotator_id: str = Field(min_length=2, max_length=100)
    annotation_confidence: float = Field(ge=0.0, le=1.0)
    annotation_notes: str = Field(default="", max_length=1000)
    annotation_timestamp: str = Field(min_length=8, max_length=64)


def write_transition_template(path: Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(TRANSITION_COLUMNS)
    return path
