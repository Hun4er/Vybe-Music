from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field


class RecommendationRequest(BaseModel):
    seed_recording_id: str
    top_k: int = Field(default=10, ge=1, le=50)
    excluded_recording_ids: list[str] = Field(default_factory=list)
    recently_played_ids: list[str] = Field(default_factory=list)
    allowed_splits: list[str] | None = None
    dataset_filter: list[str] | None = None
    use_pooled_retrieval: bool = False
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"
    ablation_mode: str = "hybrid_confidence_aware"
    custom_component_weights: dict[str, float] | None = None


class RecommendationCandidate(BaseModel):
    request_id: str
    seed_recording_id: str
    candidate_recording_id: str
    candidate_rank: int
    overall_compatibility_score: float
    acoustic_score: float
    emotional_score: float | None
    transition_score: float
    feature_group_scores: dict[str, float]
    effective_component_weights: dict[str, float]
    effective_acoustic_group_weights: dict[str, float]
    active_feature_groups: list[str]
    suppressed_feature_groups: list[str]
    reliable_feature_coverage: float
    prediction_uncertainty: str | None
    feature_quality_flags: str
    boundary_provenance: str
    explanation_codes: list[str]
    human_readable_explanation: str
    recommendation_engine_version: str
    feature_schema_version: str
    emotion_model_version: str
    configuration_version: str
    playback_mapping_status: str
    candidate_metadata: dict[str, Any] = Field(default_factory=dict)
    generated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class RecommendationResponse(BaseModel):
    status: Literal["ok"] = "ok"
    request_id: str
    seed_recording_id: str
    seed_metadata: dict[str, Any] = Field(default_factory=dict)
    recommendations: list[RecommendationCandidate]
    candidate_pool_size: int
    eligible_candidate_count: int
    excluded_candidate_count: int
    retrieval_latency_ms: float
    scoring_latency_ms: float
    total_execution_latency_ms: float
    fallback_status: str
    recommendation_engine_version: str
    configuration_version: str
    generated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class UnsupportedSeedResponse(BaseModel):
    status: Literal["unsupported"] = "unsupported"
    request_id: str
    seed_recording_id: str
    reason_code: Literal[
        "UNSUPPORTED_SEED_UNKNOWN_ID",
        "UNSUPPORTED_MISSING_FEATURES",
        "AMBIGUOUS_RECORDING_IDENTITY",
    ]
    message: str
    suggestions: list[str] = Field(default_factory=list)
    recommendation_engine_version: str
    generated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class Phase7EngineCandidatePayload(BaseModel):
    """Contract exposed to future Stay in the Vibe / Go Deeper progression modules (Phase 7)."""

    seed_recording_id: str
    candidate_recording_id: str
    seed_acoustic_pca: list[float]
    candidate_acoustic_pca: list[float]
    seed_emotion: dict[str, Any]
    candidate_emotion: dict[str, Any]
    acoustic_compatibility: float
    emotional_compatibility: float | None
    transition_compatibility: float
    feature_group_scores: dict[str, float]
    effective_component_weights: dict[str, float]
    reliable_feature_coverage: float
    quality_flags: str
    prediction_uncertainty: str | None
    boundary_provenance: str
    explanation_codes: list[str]
    contract_version: str = "1.0.0"
