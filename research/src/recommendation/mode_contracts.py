from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field


class VibeAnchorModel(BaseModel):
    anchor_version: str = "1.0.0"
    seed_recording_id: str
    recording_group_id: str
    acoustic_pca_ref_sha256: str
    predicted_valence: float | None
    predicted_arousal: float | None
    emotional_uncertainty_valence: float | None = None
    emotional_uncertainty_arousal: float | None = None
    reliability_tier: str = "unavailable"
    ood_warning: bool = True
    rms_db_mean: float | None = None
    tempo_bpm: float | None = None
    feature_quality_flags: str = "clean"
    selected_mode: Literal["stay", "deeper"]
    selected_mood: str | None = None
    progression_direction: str | None = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ProgressionTargetModel(BaseModel):
    direction: str
    objective_type: Literal["emotional_progression", "acoustic_exploration", "custom_target"]
    strength: Literal["gentle", "moderate", "strong"] = "moderate"
    step_size: float
    direction_valence_unit: float = 0.0
    direction_arousal_unit: float = 0.0
    target_valence: float | None
    target_arousal: float | None
    anchor_valence: float | None
    anchor_arousal: float | None
    cumulative_displacement: float = 0.0
    max_cumulative_displacement: float = 0.45
    remaining_displacement: float = 0.45
    is_saturated: bool = False
    acoustic_novelty_target: float | None = None
    emotional_anchor_radius: float | None = None


class SessionEventModel(BaseModel):
    event_id: str
    session_id: str
    expected_state_revision: int
    event_type: Literal[
        "queue_recommendation",
        "accept_recommendation",
        "simulated_playback_started",
        "simulated_playback_completed",
        "skip",
        "explicit_reseed",
        "change_mode",
        "change_direction",
    ]
    recording_id: str | None = None
    playback_occurrence_id: str | None = None
    is_explicit_replay: bool = False
    advance_progression: bool | None = None
    new_mode: Literal["stay", "deeper"] | None = None
    anchor_policy: Literal["keep_original", "reanchor_current"] = "keep_original"
    new_direction: str | None = None
    new_strength: Literal["gentle", "moderate", "strong"] | None = None
    custom_target_valence: float | None = None
    custom_target_arousal: float | None = None
    event_timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    simulated: bool = True


class SessionStateModel(BaseModel):
    session_id: str
    state_revision: int = 0
    original_anchor: VibeAnchorModel
    current_recording_id: str
    selected_mode: Literal["stay", "deeper"]
    mode_config_version: str = "1.0.0"
    progression_direction: str | None = None
    progression_strength: Literal["gentle", "moderate", "strong"] = "moderate"
    current_progression_target: ProgressionTargetModel | None = None
    accepted_recording_history: list[str] = Field(default_factory=list)
    recommended_recording_ids: list[str] = Field(default_factory=list)
    queued_recording_ids: list[str] = Field(default_factory=list)
    played_recording_ids: list[str] = Field(default_factory=list)
    skipped_recording_ids: list[str] = Field(default_factory=list)
    recent_artists: list[str] = Field(default_factory=list)
    recent_acoustic_pca_centroid: list[float] | None = None
    recent_emotional_centroid: dict[str, float] | None = None
    excluded_recording_ids: list[str] = Field(default_factory=list)
    progression_step_count: int = 0
    active_playback_occurrence_id: str | None = None
    active_occurrence_recording_id: str | None = None
    advanced_occurrence_ids: list[str] = Field(default_factory=list)
    progression_advancement_policy: str = "once_per_playback_occurrence"
    processed_event_ids: list[str] = Field(default_factory=list)
    fallback_status: str = "none"
    updated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ModeRecommendationRequest(BaseModel):
    request_id: str | None = None
    session_id: str | None = None
    state_revision: int = 0
    mode: Literal["stay", "deeper"] = "stay"
    seed_recording_id: str
    current_recording_id: str | None = None
    anchor_recording_id: str | None = None
    progression_direction: str | None = None
    progression_strength: Literal["gentle", "moderate", "strong"] = "moderate"
    custom_target_valence: float | None = None
    custom_target_arousal: float | None = None
    requested_top_k: int = Field(default=10, ge=1, le=50)
    planning_horizon: int = Field(default=3, ge=1, le=10)
    planner: Literal["greedy", "beam"] = "greedy"
    excluded_recording_ids: list[str] = Field(default_factory=list)
    accepted_recording_history: list[str] = Field(default_factory=list)
    allowed_splits: list[str] | None = None
    dataset_filter: list[str] | None = None
    allowed_recording_ids: list[str] | None = None
    emotion_source: Literal["predicted", "oracle_human"] = "predicted"
    configuration_version: str = "1.0.0"
    ablation_variant: str = "default"
    custom_component_weights: dict[str, float] | None = None
    acoustic_group_weights_override: dict[str, float] | None = None


class ModeRecommendationCandidate(BaseModel):
    recording_id: str
    rank: int
    mode_compatibility_score: float
    acoustic_compatibility: float
    emotional_compatibility: float | None
    anchor_compatibility: float | None
    progression_target_compatibility: float | None
    transition_compatibility: float
    recent_context_compatibility: float | None
    effective_component_weights: dict[str, float]
    repetition_penalty: float
    diversity_contribution: float
    reliable_feature_coverage: float
    prediction_uncertainty: str
    feature_quality_flags: str
    boundary_provenance: str
    anchor_emotional_distance: float | None
    step_emotional_distance: float | None
    target_emotional_distance: float | None
    direction_projection: float | None
    explanation_codes: list[str]
    human_readable_explanation: str
    playback_mapping_status: str
    candidate_metadata: dict[str, Any] = Field(default_factory=dict)


class SequenceStepSummary(BaseModel):
    step_index: int
    recording_id: str
    mode_compatibility_score: float
    transition_compatibility: float
    acoustic_compatibility: float
    anchor_emotional_distance: float | None
    step_emotional_distance: float | None
    target_valence: float | None
    target_arousal: float | None
    candidate_valence: float | None
    candidate_arousal: float | None
    repetition_penalty: float
    fallback_level: str
    explanation_codes: list[str]
    human_readable_explanation: str
    title: str = ""
    dataset_id: str = ""


class ProposedSequenceModel(BaseModel):
    planner_used: str
    planner_requested: str
    horizon: int
    discount_factor: float
    discounted_sequence_score: float
    min_step_score: float
    min_transition_score: float
    node_expansions: int
    runtime_budget_exceeded: bool = False
    planning_latency_ms: float
    steps: list[SequenceStepSummary]


class ModeRecommendationResponse(BaseModel):
    status: Literal["ok"] = "ok"
    request_id: str
    session_id: str
    state_revision: int
    selected_mode: Literal["stay", "deeper"]
    anchor_state: VibeAnchorModel
    current_emotional_position: dict[str, float | None]
    proposed_progression_target: ProgressionTargetModel | None = None
    progression_status: str
    ranked_candidates: list[ModeRecommendationCandidate]
    proposed_sequence: ProposedSequenceModel | None = None
    drift_diagnostics: dict[str, Any] = Field(default_factory=dict)
    threshold_configuration: dict[str, Any] = Field(default_factory=dict)
    algorithm_version: str
    feature_version: str
    emotion_model_version: str
    configuration_version: str
    fallback_status: str
    fallback_reason: str | None = None
    execution_latency_ms: float
    generated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class Phase8ModeContract(BaseModel):
    contract_version: str = "2.0.0"
    algorithm_version: str
    feature_schema_version: str
    emotion_model_version: str
    configuration_version: str
    corpus_size: int
    supported_modes: list[str]
    supported_directions: list[str]
    supported_strengths: list[str]
    default_planner: str
    request_schema_fields: list[str]
    response_schema_fields: list[str]
    event_schema_fields: list[str]
    sample_responses: list[dict[str, Any]]
    phase8_notes: list[str]
