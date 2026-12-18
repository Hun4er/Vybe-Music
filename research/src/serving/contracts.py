from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from src.recommendation.mode_contracts import (
    ModeRecommendationResponse,
    ProposedSequenceModel,
    SessionEventModel,
    SessionStateModel,
)


class SessionInitRequest(BaseModel):
    seed_recording_id: str
    mode: Literal["stay", "deeper"] = "stay"
    progression_direction: str | None = None
    progression_strength: Literal["gentle", "moderate", "strong"] = "moderate"
    custom_target_valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    custom_target_arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    excluded_recording_ids: list[str] = Field(default_factory=list)
    accepted_recording_history: list[str] | None = None
    session_id: str | None = None
    selected_mood: str | None = None
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"


class SessionAdvanceRequest(BaseModel):
    session_state: SessionStateModel
    event: SessionEventModel
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"


class SessionChangeModeRequest(BaseModel):
    session_state: SessionStateModel
    event_id: str
    expected_state_revision: int = Field(ge=0)
    new_mode: Literal["stay", "deeper"]
    anchor_policy: Literal["keep_original", "reanchor_current"] = "keep_original"
    new_direction: str | None = None
    new_strength: Literal["gentle", "moderate", "strong"] | None = None
    custom_target_valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    custom_target_arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"


class SessionReseedRequest(BaseModel):
    session_state: SessionStateModel
    event_id: str
    expected_state_revision: int = Field(ge=0)
    seed_recording_id: str
    new_mode: Literal["stay", "deeper"] | None = None
    new_direction: str | None = None
    new_strength: Literal["gentle", "moderate", "strong"] | None = None
    custom_target_valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    custom_target_arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"


class ServingRecommendationQueryRequest(BaseModel):
    request_id: str | None = None
    session_id: str | None = None
    mode: Literal["stay", "deeper"] = "stay"
    seed_recording_id: str
    current_recording_id: str | None = None
    anchor_recording_id: str | None = None
    progression_direction: str | None = None
    progression_strength: Literal["gentle", "moderate", "strong"] = "moderate"
    custom_target_valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    custom_target_arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    requested_top_k: int = Field(default=10, ge=1, le=50)
    planning_horizon: int = Field(default=3, ge=0, le=10)
    planner: Literal["greedy", "beam"] = "greedy"
    excluded_recording_ids: list[str] = Field(default_factory=list)
    accepted_recording_history: list[str] = Field(default_factory=list)
    allowed_splits: list[str] | None = None
    dataset_filter: list[str] | None = None
    allowed_recording_ids: list[str] | None = None
    playable_only: bool = True
    include_sequence: bool = True
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"
    session_state: SessionStateModel | None = None


class ServingSequenceRequest(BaseModel):
    request_id: str | None = None
    mode: Literal["stay", "deeper"] = "stay"
    seed_recording_id: str
    progression_direction: str | None = None
    progression_strength: Literal["gentle", "moderate", "strong"] = "moderate"
    custom_target_valence: float | None = Field(default=None, ge=-1.0, le=1.0)
    custom_target_arousal: float | None = Field(default=None, ge=-1.0, le=1.0)
    horizon: int = Field(default=3, ge=1, le=10)
    planner: Literal["greedy", "beam"] = "greedy"
    excluded_recording_ids: list[str] = Field(default_factory=list)
    allowed_splits: list[str] | None = None
    dataset_filter: list[str] | None = None
    allowed_recording_ids: list[str] | None = None
    playable_only: bool = True
    session_state: SessionStateModel | None = None


class ValidateRecordingsRequest(BaseModel):
    recording_ids: list[str] = Field(min_length=1, max_length=100)


class CatalogRecordingEntry(BaseModel):
    research_track_id: str
    recording_group_id: str
    dataset_id: str
    dataset_split: str
    title: str
    artists: list[str]
    album: str | None = None
    genres: list[str]
    language: str | None = None
    duration_seconds: float | None = None
    license: str | None = None
    source_url: str | None = None
    audio_relative_path: str | None = None
    playback_eligibility: Literal[
        "playable",
        "playback_restricted",
        "source_unavailable",
        "research_only",
        "verification_required",
    ]
    local_research_playable: bool = False
    public_streaming_policy: Literal[
        "public_commercial_open",
        "public_commercial_with_attribution",
        "public_noncommercial_with_attribution",
        "local_research_only",
        "restricted",
        "unknown",
    ] = "unknown"
    requires_attribution: bool = True
    noncommercial_only: bool = True
    no_derivatives: bool = False
    share_alike: bool = False
    attribution_text: str | None = None
    license_notes: str | None = None
    mapping_status: Literal["verified", "unsupported"] = "verified"
    predicted_valence: float | None = None
    predicted_arousal: float | None = None
    reliability_tier: str = "unavailable"
    ood_warning: bool = True
    boundary_status: str = "excerpt"
    tempo_bpm: float | None = None
    catalog_partition: Literal["baseline", "dynamic"] = "baseline"


class EngineInfoResponse(BaseModel):
    service: str = "vybe-recommendation-service"
    contract_version: str = "2.0.0"
    algorithm_version: str
    feature_schema_version: str
    emotion_model_version: str
    configuration_version: str
    catalog_version: str = "baseline_v1"
    baseline_count: int = 0
    dynamic_count: int = 0
    corpus_size: int
    playable_count: int
    restricted_count: int
    unavailable_count: int
    license_summary: dict[str, int] = Field(default_factory=dict)
    supported_modes: list[str]
    supported_directions: list[str]
    supported_strengths: list[str]
    default_planner: str
    allow_dynamic_valence: bool
    runtime_rss_mb: float
    available_ram_gb: float
    load_duration_ms: float


class EnrichedRecommendationResponse(BaseModel):
    """Wraps ModeRecommendationResponse JSON with catalog eligibility per candidate."""

    recommendation: ModeRecommendationResponse
    candidate_catalog: dict[str, CatalogRecordingEntry] = Field(default_factory=dict)


class SequencePlanResponse(BaseModel):
    status: Literal["ok"] = "ok"
    request_id: str
    session_id: str
    state_revision: int
    selected_mode: Literal["stay", "deeper"]
    proposed_sequence: ProposedSequenceModel
    candidate_catalog: dict[str, CatalogRecordingEntry] = Field(default_factory=dict)


class CatalogIngestRequest(BaseModel):
    research_track_id: str = Field(min_length=3, max_length=128)
    canonical_recording_id: str = Field(min_length=3, max_length=128)
    recording_group_id: str = Field(min_length=2, max_length=128)
    dataset_id: str = Field(min_length=2, max_length=64)
    source_track_id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=240)
    artists: list[str] = Field(default_factory=list)
    album: str | None = None
    genres: list[str] = Field(default_factory=list)
    language: str | None = None
    audio_path: str = Field(min_length=1, max_length=500)
    license: str | None = None
    source_url: str | None = None
    provider: str = "fma_small"
    provider_external_id: str = ""
    mbid: str | None = None
    isrc: str | None = None
    is_full_track: bool = False
    audio_analysis_allowed: bool = False
    expected_checksum: str | None = None
    allow_replace: bool = False
    auto_refresh: bool = True


class CatalogRefreshResponse(BaseModel):
    status: Literal["ok"] = "ok"
    previous_catalog_version: str
    catalog_version: str
    baseline_count: int
    dynamic_count: int
    corpus_size: int
    playable_count: int
    refresh_duration_ms: float
    rss_mb: float
    available_ram_gb: float


class CatalogRevokeRequest(BaseModel):
    recording_id: str = Field(min_length=3, max_length=128)
    reason: str = Field(default="license_revoked", min_length=2, max_length=240)
    mode: Literal["revoke", "remove"] = "revoke"
    auto_refresh: bool = True


class CatalogRollbackRequest(BaseModel):
    target_version: str | None = None
    auto_refresh: bool = True


class CatalogBatchIngestRequest(BaseModel):
    items: list[CatalogIngestRequest] = Field(min_length=1, max_length=25)
    allow_replace: bool = False
    auto_refresh: bool = True
