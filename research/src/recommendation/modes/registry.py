from __future__ import annotations

import time
import uuid
from pathlib import Path
from typing import Any, Literal

from src.recommendation.context.session_state import SessionManager
from src.recommendation.contracts import UnsupportedSeedResponse
from src.recommendation.engine import RecommendationEngine
from src.recommendation.mode_contracts import (
    ModeRecommendationRequest,
    ModeRecommendationResponse,
    Phase8ModeContract,
    SessionEventModel,
    SessionStateModel,
)
from src.recommendation.modes.base import atomic_write_json
from src.recommendation.modes.go_deeper import GoDeeperMode
from src.recommendation.modes.stay_in_vibe import StayInTheVibeMode
from src.recommendation.sequencing.sequence_planner import SequencePlanner


class VibeModeEngine:
    """
    Unified Phase 7 research engine orchestrating VibeAnchor, SessionState, Stay in the Vibe,
    Go Deeper, sequence lookahead planning, explicit state advancement, and Phase 8 contract export.
    """

    def __init__(self, base_engine: RecommendationEngine, configs: dict[str, Any]) -> None:
        self.base_engine = base_engine
        self.repo = base_engine.repo
        self.configs = configs
        self.modes_cfg = configs.get("vibe_modes") or {}
        self.prog_cfg = configs.get("progression") or {}
        self.seq_cfg = configs.get("sequence") or {}

        self.session_manager = SessionManager(repo=self.repo, configs=configs)
        self.stay_mode = StayInTheVibeMode(engine=base_engine, configs=configs)
        self.deeper_mode = GoDeeperMode(engine=base_engine, configs=configs)
        self.sequence_planner = SequencePlanner(session_manager=self.session_manager, configs=configs)

    @classmethod
    def from_base_dir(cls, base_dir: Path, configs: dict[str, Any]) -> "VibeModeEngine":
        base_engine = RecommendationEngine.from_base_dir(base_dir, configs)
        return cls(base_engine=base_engine, configs=configs)

    def create_session_state(
        self,
        *,
        seed_recording_id: str,
        mode: Literal["stay", "deeper"] = "stay",
        progression_direction: str | None = None,
        progression_strength: Literal["gentle", "moderate", "strong"] = "moderate",
        custom_target_valence: float | None = None,
        custom_target_arousal: float | None = None,
        excluded_recording_ids: list[str] | None = None,
        accepted_recording_history: list[str] | None = None,
        session_id: str | None = None,
        emotion_source: str = "predicted",
    ) -> SessionStateModel:
        return self.session_manager.create_session(
            seed_recording_id=seed_recording_id,
            mode=mode,
            progression_direction=progression_direction,
            progression_strength=progression_strength,
            custom_target_valence=custom_target_valence,
            custom_target_arousal=custom_target_arousal,
            excluded_recording_ids=excluded_recording_ids,
            accepted_recording_history=accepted_recording_history,
            session_id=session_id,
            emotion_source=emotion_source,
        )

    def advance_state(
        self,
        state: SessionStateModel,
        event: SessionEventModel,
        *,
        emotion_source: str = "predicted",
    ) -> SessionStateModel:
        return self.session_manager.advance_session(state, event, emotion_source=emotion_source)

    def query(
        self,
        request: ModeRecommendationRequest,
        *,
        session_state: SessionStateModel | None = None,
        include_sequence: bool = True,
    ) -> ModeRecommendationResponse | UnsupportedSeedResponse:
        t0 = time.perf_counter()
        req_id = request.request_id or f"mrec-{uuid.uuid4().hex[:10]}"

        seed_or_err = self.base_engine._validate_seed(request.seed_recording_id, req_id)
        if isinstance(seed_or_err, UnsupportedSeedResponse):
            return seed_or_err

        if session_state is None:
            anchor_id = request.anchor_recording_id or request.seed_recording_id
            if anchor_id != request.seed_recording_id:
                anch_err = self.base_engine._validate_seed(anchor_id, req_id)
                if isinstance(anch_err, UnsupportedSeedResponse):
                    return anch_err
            state = self.create_session_state(
                seed_recording_id=anchor_id,
                mode=request.mode,
                progression_direction=request.progression_direction,
                progression_strength=request.progression_strength,
                custom_target_valence=request.custom_target_valence,
                custom_target_arousal=request.custom_target_arousal,
                excluded_recording_ids=request.excluded_recording_ids,
                accepted_recording_history=request.accepted_recording_history or [request.seed_recording_id],
                session_id=request.session_id,
                emotion_source=request.emotion_source,
            )
            if request.current_recording_id and request.current_recording_id != anchor_id:
                cur_err = self.base_engine._validate_seed(request.current_recording_id, req_id)
                if isinstance(cur_err, UnsupportedSeedResponse):
                    return cur_err
                state = state.model_copy(update={"current_recording_id": request.current_recording_id})
        else:
            # Never mutate caller's SessionStateModel during recommendation query
            state = session_state.model_copy(deep=True)
            if request.current_recording_id and request.current_recording_id != state.current_recording_id:
                state = state.model_copy(update={"current_recording_id": request.current_recording_id})

        mode_impl = self.stay_mode if request.mode == "stay" else self.deeper_mode
        if request.mode == "stay":
            ranked_res = self.stay_mode.rank_candidates(
                state=state,
                top_k=request.requested_top_k,
                extra_excluded_ids=request.excluded_recording_ids,
                allowed_splits=request.allowed_splits,
                dataset_filter=request.dataset_filter,
                allowed_recording_ids=request.allowed_recording_ids,
                emotion_source=request.emotion_source,
                ablation_variant=request.ablation_variant,
                custom_component_weights=request.custom_component_weights,
                acoustic_group_weights_override=request.acoustic_group_weights_override,
            )
        else:
            ranked_res = self.deeper_mode.rank_candidates(
                state=state,
                top_k=request.requested_top_k,
                progression_direction=request.progression_direction,
                progression_strength=request.progression_strength,
                custom_target_valence=request.custom_target_valence,
                custom_target_arousal=request.custom_target_arousal,
                extra_excluded_ids=request.excluded_recording_ids,
                allowed_splits=request.allowed_splits,
                dataset_filter=request.dataset_filter,
                allowed_recording_ids=request.allowed_recording_ids,
                emotion_source=request.emotion_source,
                ablation_variant=request.ablation_variant,
                custom_component_weights=request.custom_component_weights,
                acoustic_group_weights_override=request.acoustic_group_weights_override,
            )

        proposed_seq = None
        if include_sequence and request.planning_horizon > 0 and ranked_res["candidates"]:
            proposed_seq = self.sequence_planner.plan(
                mode_impl=mode_impl,
                state=state,
                mode_name=request.mode,
                horizon=request.planning_horizon,
                planner=request.planner,
                direction=request.progression_direction,
                strength=request.progression_strength,
                custom_target_v=request.custom_target_valence,
                custom_target_a=request.custom_target_arousal,
                extra_excluded_ids=request.excluded_recording_ids,
                allowed_splits=request.allowed_splits,
                dataset_filter=request.dataset_filter,
                allowed_recording_ids=request.allowed_recording_ids,
                emotion_source=request.emotion_source,
                ablation_variant=request.ablation_variant,
                custom_weights=request.custom_component_weights,
                ac_weights_override=request.acoustic_group_weights_override,
            )

        cur_idx = self.repo.id_to_idx[state.current_recording_id]
        if request.emotion_source == "oracle_human":
            cv = round(float(self.repo.human_valence[cur_idx]), 5) if self.repo.has_human_emotion[cur_idx] else None
            ca = round(float(self.repo.human_arousal[cur_idx]), 5) if self.repo.has_human_emotion[cur_idx] else None
        else:
            cv = round(float(self.repo.pred_valence[cur_idx]), 5) if self.repo.has_pred_emotion[cur_idx] else None
            ca = round(float(self.repo.pred_arousal[cur_idx]), 5) if self.repo.has_pred_emotion[cur_idx] else None

        fb = ranked_res["fallback"]
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        return ModeRecommendationResponse(
            request_id=req_id,
            session_id=state.session_id,
            state_revision=state.state_revision,
            selected_mode=request.mode,
            anchor_state=state.original_anchor,
            current_emotional_position={"valence": cv, "arousal": ca},
            proposed_progression_target=ranked_res.get("progression_target"),
            progression_status=ranked_res.get("progression_status", "maintaining_anchor"),
            ranked_candidates=ranked_res["candidates"],
            proposed_sequence=proposed_seq,
            drift_diagnostics=ranked_res.get("drift_diagnostics") or {},
            threshold_configuration=ranked_res.get("threshold_configuration") or {},
            algorithm_version=str(self.modes_cfg.get("mode_algorithm_version", "0.7.0")),
            feature_version=self.repo.feature_schema_version,
            emotion_model_version=(
                self.repo.emotion_model_version if request.emotion_source == "predicted" else "human_deam_oracle"
            ),
            configuration_version=str(self.modes_cfg.get("configuration_version", "1.0.0")),
            fallback_status=fb.level,
            fallback_reason=fb.reason,
            execution_latency_ms=elapsed_ms,
        )

    def simulate_sequence(
        self,
        *,
        seed_recording_id: str,
        mode: Literal["stay", "deeper"],
        steps: int = 10,
        progression_direction: str | None = None,
        progression_strength: Literal["gentle", "moderate", "strong"] = "moderate",
        planner: Literal["greedy", "beam"] = "greedy",
        allowed_splits: list[str] | None = None,
        dataset_filter: list[str] | None = None,
        emotion_source: str = "predicted",
        ablation_variant: str = "default",
        custom_component_weights: dict[str, float] | None = None,
        acoustic_group_weights_override: dict[str, float] | None = None,
    ) -> dict[str, Any]:
        req_id = f"sim-{uuid.uuid4().hex[:10]}"
        seed_or_err = self.base_engine._validate_seed(seed_recording_id, req_id)
        if isinstance(seed_or_err, UnsupportedSeedResponse):
            return seed_or_err.model_dump()

        t0 = time.perf_counter()
        state = self.create_session_state(
            seed_recording_id=seed_recording_id,
            mode=mode,
            progression_direction=progression_direction,
            progression_strength=progression_strength,
            emotion_source=emotion_source,
        )
        mode_impl = self.stay_mode if mode == "stay" else self.deeper_mode

        seq = self.sequence_planner.plan(
            mode_impl=mode_impl,
            state=state,
            mode_name=mode,
            horizon=steps,
            planner=planner,
            direction=progression_direction,
            strength=progression_strength,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            emotion_source=emotion_source,
            ablation_variant=ablation_variant,
            custom_weights=custom_component_weights,
            ac_weights_override=acoustic_group_weights_override,
        )
        total_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        s_idx = self.repo.id_to_idx[seed_recording_id]
        seed_meta = {
            "seed_recording_id": seed_recording_id,
            "title": str((self.repo.metadata_by_id.get(seed_recording_id) or {}).get("title") or ""),
            "dataset_id": self.repo.dataset_ids[s_idx],
            "predicted_valence": state.original_anchor.predicted_valence,
            "predicted_arousal": state.original_anchor.predicted_arousal,
            "reliability_tier": state.original_anchor.reliability_tier,
        }

        return {
            "status": "ok",
            "seed_metadata": seed_meta,
            "mode": mode,
            "progression_direction": state.progression_direction,
            "progression_strength": progression_strength,
            "sequence": seq.model_dump(),
            "simulation_latency_ms": total_ms,
        }

    def compare_modes(
        self,
        *,
        seed_recording_id: str,
        direction: str = "calmer",
        strength: Literal["gentle", "moderate", "strong"] = "moderate",
        steps: int = 10,
        planner: Literal["greedy", "beam"] = "greedy",
    ) -> dict[str, Any]:
        req_id = f"cmp-{uuid.uuid4().hex[:10]}"
        seed_or_err = self.base_engine._validate_seed(seed_recording_id, req_id)
        if isinstance(seed_or_err, UnsupportedSeedResponse):
            return seed_or_err.model_dump()

        stay_top10 = self.query(
            ModeRecommendationRequest(mode="stay", seed_recording_id=seed_recording_id, requested_top_k=10, planning_horizon=3),
            include_sequence=False,
        )
        deeper_top10 = self.query(
            ModeRecommendationRequest(
                mode="deeper",
                seed_recording_id=seed_recording_id,
                progression_direction=direction,
                progression_strength=strength,
                requested_top_k=10,
                planning_horizon=3,
            ),
            include_sequence=False,
        )
        stay_seq = self.simulate_sequence(seed_recording_id=seed_recording_id, mode="stay", steps=steps, planner=planner)
        deeper_seq = self.simulate_sequence(
            seed_recording_id=seed_recording_id,
            mode="deeper",
            steps=steps,
            progression_direction=direction,
            progression_strength=strength,
            planner=planner,
        )

        return {
            "status": "ok",
            "seed_recording_id": seed_recording_id,
            "stay_top10": stay_top10.model_dump() if isinstance(stay_top10, ModeRecommendationResponse) else stay_top10,
            "deeper_top10": deeper_top10.model_dump() if isinstance(deeper_top10, ModeRecommendationResponse) else deeper_top10,
            "stay_sequence": stay_seq,
            "deeper_sequence": deeper_seq,
        }

    def export_phase8_contract(self, *, base_dir: Path) -> dict[str, Any]:
        out_dir = Path(base_dir) / "data" / "recommendations"
        deam_seed = next(t for t, d in zip(self.repo.track_ids, self.repo.dataset_ids) if d == "deam")
        fma_seed = next(t for t, d in zip(self.repo.track_ids, self.repo.dataset_ids) if d == "fma_small")

        samples: list[dict[str, Any]] = []
        for mode, seed, direction in (
            ("stay", deam_seed, None),
            ("deeper", deam_seed, "calmer"),
            ("stay", fma_seed, None),
            ("deeper", fma_seed, "acoustic_immersion"),
        ):
            resp = self.query(
                ModeRecommendationRequest(
                    mode=mode,  # type: ignore[arg-type]
                    seed_recording_id=seed,
                    progression_direction=direction,
                    progression_strength="moderate",
                    requested_top_k=5,
                    planning_horizon=3,
                    planner="greedy",
                )
            )
            if isinstance(resp, ModeRecommendationResponse):
                samples.append(resp.model_dump())

        contract = Phase8ModeContract(
            contract_version="2.0.0",
            algorithm_version=str(self.modes_cfg.get("mode_algorithm_version", "0.7.0")),
            feature_schema_version=self.repo.feature_schema_version,
            emotion_model_version=self.repo.emotion_model_version,
            configuration_version=str(self.modes_cfg.get("configuration_version", "1.0.0")),
            corpus_size=len(self.repo.track_ids),
            supported_modes=["stay", "deeper"],
            supported_directions=sorted((self.prog_cfg.get("directions") or {}).keys()),
            supported_strengths=sorted((self.prog_cfg.get("strengths") or {}).keys()),
            default_planner=str(self.seq_cfg.get("default_planner", "greedy")),
            request_schema_fields=list(ModeRecommendationRequest.model_fields.keys()),
            response_schema_fields=list(ModeRecommendationResponse.model_fields.keys()),
            event_schema_fields=list(SessionEventModel.model_fields.keys()),
            sample_responses=samples,
            phase8_notes=[
                "Production Node.js -> Python FastAPI microservice must treat state_revision as optimistic concurrency token.",
                "Recommending candidates NEVER advances SessionState; map player track-started/completed events explicitly.",
                "Unsupported YouTube or un-indexed recordings return UnsupportedSeedResponse without fabricating features.",
            ],
        )
        out_path = out_dir / "phase8_mode_contract.json"
        atomic_write_json(out_path, contract.model_dump())
        return {
            "contract_path": str(out_path),
            "sample_responses_exported": len(samples),
            "corpus_size": contract.corpus_size,
        }
