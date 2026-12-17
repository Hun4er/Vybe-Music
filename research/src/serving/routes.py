from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse

from src.recommendation.context.state_validation import StateRevisionError
from src.recommendation.contracts import UnsupportedSeedResponse
from src.recommendation.mode_contracts import (
    ModeRecommendationRequest,
    ModeRecommendationResponse,
    SessionEventModel,
    SessionStateModel,
)
from src.serving.contracts import (
    CatalogRecordingEntry,
    EngineInfoResponse,
    EnrichedRecommendationResponse,
    SequencePlanResponse,
    ServingRecommendationQueryRequest,
    ServingSequenceRequest,
    SessionAdvanceRequest,
    SessionChangeModeRequest,
    SessionInitRequest,
    SessionReseedRequest,
    ValidateRecordingsRequest,
)
from src.serving.dependencies import get_runtime, verify_internal_token
from src.serving.engine_loader import EngineRuntimeState

internal_router = APIRouter(
    prefix="/internal/v1",
    dependencies=[Depends(verify_internal_token)],
)


def _error_response(http_status: int, code: str, message: str, extra: dict[str, Any] | None = None) -> HTTPException:
    detail: dict[str, Any] = {"code": code, "message": message}
    if extra:
        detail.update(extra)
    return HTTPException(status_code=http_status, detail=detail)


@internal_router.get("/engine/info", response_model=EngineInfoResponse)
def get_engine_info(runtime: EngineRuntimeState = Depends(get_runtime)) -> EngineInfoResponse:
    engine = runtime.engine
    assert engine is not None
    rss_mb, avail_gb = runtime.memory_snapshot()
    guards = (runtime.configs.get("progression") or {}).get("confidence_guards") or {}
    return EngineInfoResponse(
        contract_version="2.0.0",
        algorithm_version=str(engine.modes_cfg.get("mode_algorithm_version", "0.7.0")),
        feature_schema_version=engine.repo.feature_schema_version,
        emotion_model_version=engine.repo.emotion_model_version,
        configuration_version=str(engine.modes_cfg.get("configuration_version", "1.0.0")),
        corpus_size=len(engine.repo.track_ids),
        playable_count=len(runtime.playable_ids),
        restricted_count=runtime.restricted_count,
        unavailable_count=runtime.unavailable_count,
        license_summary=runtime.license_summary,
        supported_modes=["stay", "deeper"],
        supported_directions=sorted((engine.prog_cfg.get("directions") or {}).keys()),
        supported_strengths=sorted((engine.prog_cfg.get("strengths") or {}).keys()),
        default_planner=str(engine.seq_cfg.get("default_planner", "greedy")),
        allow_dynamic_valence=bool(guards.get("allow_dynamic_valence", False)),
        runtime_rss_mb=rss_mb,
        available_ram_gb=avail_gb,
        load_duration_ms=runtime.load_duration_ms,
    )


@internal_router.get("/catalog/recordings")
def get_catalog_recordings(
    q: str | None = Query(default=None, max_length=120),
    dataset: str | None = Query(default=None, max_length=40),
    playable_only: bool = Query(default=True),
    by_ids: str | None = Query(default=None, max_length=4000),
    page: int = Query(default=1, ge=1, le=500),
    limit: int = Query(default=24, ge=1, le=100),
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> dict[str, Any]:
    if by_ids:
        requested = [part.strip() for part in by_ids.split(",") if part.strip()][:100]
        items = [
            runtime.catalog_by_id[rid].model_dump()
            for rid in requested
            if rid in runtime.catalog_by_id
        ]
        return {"items": items, "total": len(items), "page": 1, "limit": len(items), "has_more": False}

    items = runtime.catalog_list
    if playable_only:
        items = [e for e in items if e.playback_eligibility == "playable"]
    if dataset:
        ds_clean = dataset.strip().lower()
        items = [e for e in items if e.dataset_id.lower() == ds_clean]
    if q:
        needle = q.strip().lower()
        items = [
            e
            for e in items
            if needle in e.title.lower()
            or needle in e.research_track_id.lower()
            or any(needle in a.lower() for a in e.artists)
            or any(needle in g.lower() for g in e.genres)
        ]

    total = len(items)
    start = (page - 1) * limit
    sliced = items[start : start + limit]
    return {
        "items": [e.model_dump() for e in sliced],
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": start + limit < total,
        "corpus_size": len(runtime.catalog_list),
        "playable_count": len(runtime.playable_ids),
        "restricted_count": runtime.restricted_count,
        "license_summary": runtime.license_summary,
    }


@internal_router.post("/recordings/validate")
def validate_recordings(
    body: ValidateRecordingsRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> dict[str, Any]:
    engine = runtime.engine
    assert engine is not None
    results: dict[str, Any] = {}
    for rid in body.recording_ids:
        entry = runtime.catalog_by_id.get(rid)
        if entry is None:
            results[rid] = {
                "supported": False,
                "mapping_status": "unsupported",
                "playback_eligibility": "mapping_unverified",
                "reason": "Recording is not indexed in the active VYBE Phase 6/7 research corpus.",
                "entry": None,
            }
        else:
            results[rid] = {
                "supported": True,
                "mapping_status": entry.mapping_status,
                "playback_eligibility": entry.playback_eligibility,
                "reason": (
                    None
                    if entry.playback_eligibility == "playable"
                    else f"Audio playback restricted or unavailable ({entry.playback_eligibility})."
                ),
                "entry": entry.model_dump(),
            }
    return {"recordings": results}


@internal_router.post("/session/initialize", response_model=SessionStateModel)
def initialize_session(
    body: SessionInitRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> SessionStateModel:
    engine = runtime.engine
    assert engine is not None
    if body.seed_recording_id not in engine.repo.id_to_idx:
        raise _error_response(
            422,
            "UNSUPPORTED_SEED_RECORDING",
            f"Seed recording '{body.seed_recording_id}' is not indexed in the VYBE research corpus.",
            {"seed_recording_id": body.seed_recording_id},
        )
    return engine.session_manager.create_session(
        seed_recording_id=body.seed_recording_id,
        mode=body.mode,
        progression_direction=body.progression_direction,
        progression_strength=body.progression_strength,
        custom_target_valence=body.custom_target_valence,
        custom_target_arousal=body.custom_target_arousal,
        excluded_recording_ids=body.excluded_recording_ids,
        accepted_recording_history=body.accepted_recording_history,
        session_id=body.session_id,
        selected_mood=body.selected_mood,
        emotion_source=body.emotion_source,
    )


@internal_router.post("/session/advance", response_model=SessionStateModel)
def advance_session(
    body: SessionAdvanceRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> SessionStateModel:
    engine = runtime.engine
    assert engine is not None
    try:
        return engine.advance_state(
            body.session_state,
            body.event,
            emotion_source=body.emotion_source,
        )
    except StateRevisionError as exc:
        raise _error_response(409, "STATE_REVISION_CONFLICT", str(exc)) from exc
    except KeyError as exc:
        raise _error_response(422, "UNSUPPORTED_RECORDING", str(exc)) from exc
    except ValueError as exc:
        raise _error_response(400, "INVALID_SESSION_STATE", str(exc)) from exc


@internal_router.post("/session/change-mode", response_model=SessionStateModel)
def change_session_mode(
    body: SessionChangeModeRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> SessionStateModel:
    engine = runtime.engine
    assert engine is not None
    state = body.session_state
    try:
        if body.new_mode != state.selected_mode:
            event = SessionEventModel(
                event_id=body.event_id,
                session_id=state.session_id,
                expected_state_revision=body.expected_state_revision,
                event_type="change_mode",
                new_mode=body.new_mode,
                anchor_policy=body.anchor_policy,
                new_direction=body.new_direction,
                new_strength=body.new_strength,
                custom_target_valence=body.custom_target_valence,
                custom_target_arousal=body.custom_target_arousal,
                simulated=False,
            )
            return engine.advance_state(state, event, emotion_source=body.emotion_source)

        # Same mode: allow direction/strength update for deeper mode without stepping progression count
        if (
            body.new_direction is not None
            or body.new_strength is not None
            or body.custom_target_valence is not None
            or body.custom_target_arousal is not None
        ):
            event = SessionEventModel(
                event_id=body.event_id,
                session_id=state.session_id,
                expected_state_revision=body.expected_state_revision,
                event_type="change_direction",
                new_direction=body.new_direction,
                new_strength=body.new_strength,
                custom_target_valence=body.custom_target_valence,
                custom_target_arousal=body.custom_target_arousal,
                simulated=False,
            )
            return engine.advance_state(state, event, emotion_source=body.emotion_source)
        return state
    except StateRevisionError as exc:
        raise _error_response(409, "STATE_REVISION_CONFLICT", str(exc)) from exc
    except KeyError as exc:
        raise _error_response(422, "UNSUPPORTED_RECORDING", str(exc)) from exc
    except ValueError as exc:
        raise _error_response(400, "INVALID_SESSION_STATE", str(exc)) from exc


@internal_router.post("/session/reseed", response_model=SessionStateModel)
def reseed_session(
    body: SessionReseedRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> SessionStateModel:
    engine = runtime.engine
    assert engine is not None
    state = body.session_state
    event = SessionEventModel(
        event_id=body.event_id,
        session_id=state.session_id,
        expected_state_revision=body.expected_state_revision,
        event_type="explicit_reseed",
        recording_id=body.seed_recording_id,
        new_mode=body.new_mode,
        new_direction=body.new_direction,
        new_strength=body.new_strength,
        custom_target_valence=body.custom_target_valence,
        custom_target_arousal=body.custom_target_arousal,
        simulated=False,
    )
    try:
        return engine.advance_state(state, event, emotion_source=body.emotion_source)
    except StateRevisionError as exc:
        raise _error_response(409, "STATE_REVISION_CONFLICT", str(exc)) from exc
    except KeyError as exc:
        raise _error_response(422, "UNSUPPORTED_SEED_RECORDING", str(exc)) from exc
    except ValueError as exc:
        raise _error_response(400, "INVALID_SESSION_STATE", str(exc)) from exc


@internal_router.post("/recommendations/query", response_model=EnrichedRecommendationResponse)
def query_recommendations(
    body: ServingRecommendationQueryRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> EnrichedRecommendationResponse:
    engine = runtime.engine
    assert engine is not None

    effective_allowed = body.allowed_recording_ids
    if effective_allowed is None and body.playable_only:
        effective_allowed = runtime.playable_ids

    req = ModeRecommendationRequest(
        request_id=body.request_id,
        session_id=body.session_id,
        state_revision=body.session_state.state_revision if body.session_state else 0,
        mode=body.mode,
        seed_recording_id=body.seed_recording_id,
        current_recording_id=body.current_recording_id,
        anchor_recording_id=body.anchor_recording_id,
        progression_direction=body.progression_direction,
        progression_strength=body.progression_strength,
        custom_target_valence=body.custom_target_valence,
        custom_target_arousal=body.custom_target_arousal,
        requested_top_k=body.requested_top_k,
        planning_horizon=max(1, body.planning_horizon) if body.include_sequence and body.planning_horizon > 0 else 1,
        planner=body.planner,
        excluded_recording_ids=body.excluded_recording_ids,
        accepted_recording_history=body.accepted_recording_history,
        allowed_splits=body.allowed_splits,
        dataset_filter=body.dataset_filter,
        allowed_recording_ids=effective_allowed,
        emotion_source=body.emotion_source,
    )

    result = engine.query(
        req,
        session_state=body.session_state,
        include_sequence=body.include_sequence and body.planning_horizon > 0,
    )
    if isinstance(result, UnsupportedSeedResponse):
        raise _error_response(
            422,
            "UNSUPPORTED_SEED_RECORDING",
            result.explanation,
            {"unsupported": result.model_dump()},
        )

    assert isinstance(result, ModeRecommendationResponse)
    cand_catalog: dict[str, CatalogRecordingEntry] = {}
    for c in result.ranked_candidates:
        entry = runtime.catalog_by_id.get(c.recording_id)
        if entry is not None:
            cand_catalog[c.recording_id] = entry
    if result.proposed_sequence:
        for step in result.proposed_sequence.steps:
            entry = runtime.catalog_by_id.get(step.recording_id)
            if entry is not None:
                cand_catalog[step.recording_id] = entry

    return EnrichedRecommendationResponse(
        recommendation=result,
        candidate_catalog=cand_catalog,
    )


@internal_router.post("/recommendations/sequence", response_model=SequencePlanResponse)
def plan_recommendation_sequence(
    body: ServingSequenceRequest,
    runtime: EngineRuntimeState = Depends(get_runtime),
) -> SequencePlanResponse:
    engine = runtime.engine
    assert engine is not None
    req_id = body.request_id or f"seq-{uuid.uuid4().hex[:10]}"

    if body.seed_recording_id not in engine.repo.id_to_idx:
        raise _error_response(
            422,
            "UNSUPPORTED_SEED_RECORDING",
            f"Seed recording '{body.seed_recording_id}' is not indexed in the VYBE research corpus.",
        )

    state = (
        body.session_state.model_copy(deep=True)
        if body.session_state is not None
        else engine.create_session_state(
            seed_recording_id=body.seed_recording_id,
            mode=body.mode,
            progression_direction=body.progression_direction,
            progression_strength=body.progression_strength,
            custom_target_valence=body.custom_target_valence,
            custom_target_arousal=body.custom_target_arousal,
            excluded_recording_ids=body.excluded_recording_ids,
        )
    )
    mode_impl = engine.stay_mode if body.mode == "stay" else engine.deeper_mode
    effective_allowed = (
        body.allowed_recording_ids
        if body.allowed_recording_ids is not None
        else (runtime.playable_ids if body.playable_only else None)
    )

    seq = engine.sequence_planner.plan(
        mode_impl=mode_impl,
        state=state,
        mode_name=body.mode,
        horizon=body.horizon,
        planner=body.planner,
        direction=body.progression_direction or state.progression_direction,
        strength=body.progression_strength or state.progression_strength,
        custom_target_v=body.custom_target_valence,
        custom_target_a=body.custom_target_arousal,
        extra_excluded_ids=body.excluded_recording_ids,
        allowed_splits=body.allowed_splits,
        dataset_filter=body.dataset_filter,
        allowed_recording_ids=effective_allowed,
    )

    cand_catalog: dict[str, CatalogRecordingEntry] = {}
    for step in seq.steps:
        entry = runtime.catalog_by_id.get(step.recording_id)
        if entry is not None:
            cand_catalog[step.recording_id] = entry

    return SequencePlanResponse(
        request_id=req_id,
        session_id=state.session_id,
        state_revision=state.state_revision,
        selected_mode=body.mode,
        proposed_sequence=seq,
        candidate_catalog=cand_catalog,
    )
