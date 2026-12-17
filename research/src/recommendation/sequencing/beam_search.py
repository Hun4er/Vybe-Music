from __future__ import annotations

import time
import uuid
from dataclasses import dataclass
from typing import Any

from src.recommendation.context.session_state import SessionManager
from src.recommendation.mode_contracts import (
    ModeRecommendationCandidate,
    ProposedSequenceModel,
    SequenceStepSummary,
    SessionEventModel,
    SessionStateModel,
)


def _discounted_mean(scores: list[float], gamma: float) -> float:
    if not scores:
        return 0.0
    num = sum((gamma ** i) * s for i, s in enumerate(scores))
    den = sum(gamma ** i for i in range(len(scores)))
    return round(float(num / max(1e-9, den)), 6)


def _candidate_to_step_summary(
    *,
    step_idx: int,
    cand: ModeRecommendationCandidate,
    state: SessionStateModel,
    fallback_level: str,
) -> SequenceStepSummary:
    pt = state.current_progression_target
    cm = cand.candidate_metadata or {}
    return SequenceStepSummary(
        step_index=step_idx,
        recording_id=cand.recording_id,
        mode_compatibility_score=cand.mode_compatibility_score,
        transition_compatibility=cand.transition_compatibility,
        acoustic_compatibility=cand.acoustic_compatibility,
        anchor_emotional_distance=cand.anchor_emotional_distance,
        step_emotional_distance=cand.step_emotional_distance,
        target_valence=pt.target_valence if pt else None,
        target_arousal=pt.target_arousal if pt else None,
        candidate_valence=cm.get("predicted_valence"),
        candidate_arousal=cm.get("predicted_arousal"),
        repetition_penalty=cand.repetition_penalty,
        fallback_level=fallback_level,
        explanation_codes=list(cand.explanation_codes),
        human_readable_explanation=cand.human_readable_explanation,
        title=str(cm.get("title") or ""),
        dataset_id=str(cm.get("dataset_id") or ""),
    )


def _score_single_step(
    *,
    mode_impl: Any,
    state: SessionStateModel,
    mode_name: str,
    top_k: int,
    direction: str | None,
    strength: str | None,
    custom_target_v: float | None,
    custom_target_a: float | None,
    extra_excluded: list[str],
    allowed_splits: list[str] | None,
    dataset_filter: list[str] | None,
    allowed_recording_ids: list[str] | None,
    emotion_source: str,
    ablation_variant: str,
    custom_weights: dict[str, float] | None,
    ac_weights_override: dict[str, float] | None,
) -> dict[str, Any]:
    if mode_name == "stay":
        return mode_impl.rank_candidates(
            state=state,
            top_k=top_k,
            extra_excluded_ids=extra_excluded,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            allowed_recording_ids=allowed_recording_ids,
            emotion_source=emotion_source,
            ablation_variant=ablation_variant,
            custom_component_weights=custom_weights,
            acoustic_group_weights_override=ac_weights_override,
        )
    return mode_impl.rank_candidates(
        state=state,
        top_k=top_k,
        progression_direction=direction,
        progression_strength=strength,
        custom_target_valence=custom_target_v,
        custom_target_arousal=custom_target_a,
        extra_excluded_ids=extra_excluded,
        allowed_splits=allowed_splits,
        dataset_filter=dataset_filter,
        allowed_recording_ids=allowed_recording_ids,
        emotion_source=emotion_source,
        ablation_variant=ablation_variant,
        custom_component_weights=custom_weights,
        acoustic_group_weights_override=ac_weights_override,
    )


def plan_sequence_greedy(
    *,
    mode_impl: Any,
    session_manager: SessionManager,
    initial_state: SessionStateModel,
    mode_name: str,
    horizon: int,
    seq_cfg: dict[str, Any],
    direction: str | None = None,
    strength: str | None = None,
    custom_target_v: float | None = None,
    custom_target_a: float | None = None,
    extra_excluded_ids: list[str] | None = None,
    allowed_splits: list[str] | None = None,
    dataset_filter: list[str] | None = None,
    allowed_recording_ids: list[str] | None = None,
    emotion_source: str = "predicted",
    ablation_variant: str = "default",
    custom_weights: dict[str, float] | None = None,
    ac_weights_override: dict[str, float] | None = None,
) -> ProposedSequenceModel:
    t0 = time.perf_counter()
    gamma = float(seq_cfg.get("discount_factor", 0.90))
    min_step = float(seq_cfg.get("min_individual_step_score", 0.35))
    min_trans = float(seq_cfg.get("min_individual_transition_score", 0.30))

    sim_state = initial_state.model_copy(deep=True)
    used_ids = list(extra_excluded_ids or [])
    steps: list[SequenceStepSummary] = []
    step_scores: list[float] = []
    trans_scores: list[float] = []
    expansions = 0

    for s_idx in range(1, horizon + 1):
        expansions += 1
        res = _score_single_step(
            mode_impl=mode_impl,
            state=sim_state,
            mode_name=mode_name,
            top_k=12,
            direction=direction,
            strength=strength,
            custom_target_v=custom_target_v,
            custom_target_a=custom_target_a,
            extra_excluded=used_ids,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            allowed_recording_ids=allowed_recording_ids,
            emotion_source=emotion_source,
            ablation_variant=ablation_variant,
            custom_weights=custom_weights,
            ac_weights_override=ac_weights_override,
        )
        cands: list[ModeRecommendationCandidate] = res["candidates"]
        fb_level = str(res["fallback"].level)
        picked = next(
            (
                c
                for c in cands
                if c.recording_id not in used_ids
                and c.mode_compatibility_score >= min_step
                and c.transition_compatibility >= min_trans
            ),
            None,
        )
        if picked is None:
            break

        steps.append(
            _candidate_to_step_summary(
                step_idx=s_idx,
                cand=picked,
                state=sim_state,
                fallback_level=fb_level,
            )
        )
        step_scores.append(picked.mode_compatibility_score)
        trans_scores.append(picked.transition_compatibility)
        used_ids.append(picked.recording_id)

        sim_state = session_manager.advance_session(
            sim_state,
            SessionEventModel(
                event_id=f"sim-greedy-{s_idx}-{uuid.uuid4().hex[:6]}",
                session_id=sim_state.session_id,
                expected_state_revision=sim_state.state_revision,
                event_type="accept_recommendation",
                recording_id=picked.recording_id,
                simulated=True,
            ),
            emotion_source=emotion_source,
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    return ProposedSequenceModel(
        planner_used="greedy",
        planner_requested="greedy",
        horizon=horizon,
        discount_factor=gamma,
        discounted_sequence_score=_discounted_mean(step_scores, gamma),
        min_step_score=round(min(step_scores), 6) if step_scores else 0.0,
        min_transition_score=round(min(trans_scores), 6) if trans_scores else 0.0,
        node_expansions=expansions,
        runtime_budget_exceeded=False,
        planning_latency_ms=elapsed_ms,
        steps=steps,
    )


@dataclass
class _BeamNode:
    state: SessionStateModel
    steps: list[SequenceStepSummary]
    step_scores: list[float]
    trans_scores: list[float]
    used_ids: set[str]
    cum_discounted: float

    @property
    def min_step(self) -> float:
        return min(self.step_scores) if self.step_scores else 0.0


def plan_sequence_beam(
    *,
    mode_impl: Any,
    session_manager: SessionManager,
    initial_state: SessionStateModel,
    mode_name: str,
    horizon: int,
    seq_cfg: dict[str, Any],
    direction: str | None = None,
    strength: str | None = None,
    custom_target_v: float | None = None,
    custom_target_a: float | None = None,
    extra_excluded_ids: list[str] | None = None,
    allowed_splits: list[str] | None = None,
    dataset_filter: list[str] | None = None,
    allowed_recording_ids: list[str] | None = None,
    emotion_source: str = "predicted",
    ablation_variant: str = "default",
    custom_weights: dict[str, float] | None = None,
    ac_weights_override: dict[str, float] | None = None,
) -> ProposedSequenceModel:
    t0 = time.perf_counter()
    gamma = float(seq_cfg.get("discount_factor", 0.90))
    beam_width = int(seq_cfg.get("beam_width", 5))
    branch_k = int(seq_cfg.get("branch_expansion_size", 10))
    max_exp = int(seq_cfg.get("max_node_expansions", 120))
    budget_ms = float(seq_cfg.get("runtime_budget_ms", 1500.0))
    min_step = float(seq_cfg.get("min_individual_step_score", 0.35))
    min_trans = float(seq_cfg.get("min_individual_transition_score", 0.30))

    base_excluded = set(extra_excluded_ids or [])
    beam: list[_BeamNode] = [
        _BeamNode(
            state=initial_state.model_copy(deep=True),
            steps=[],
            step_scores=[],
            trans_scores=[],
            used_ids=set(base_excluded),
            cum_discounted=0.0,
        )
    ]

    expansions = 0
    budget_hit = False
    completed_best: _BeamNode | None = None

    for depth in range(horizon):
        next_nodes: list[_BeamNode] = []
        weight = gamma ** depth
        for b_idx, node in enumerate(beam):
            elapsed = (time.perf_counter() - t0) * 1000.0
            if expansions >= max_exp or elapsed >= budget_ms:
                budget_hit = True
                break
            expansions += 1
            res = _score_single_step(
                mode_impl=mode_impl,
                state=node.state,
                mode_name=mode_name,
                top_k=branch_k + 4,
                direction=direction,
                strength=strength,
                custom_target_v=custom_target_v,
                custom_target_a=custom_target_a,
                extra_excluded=sorted(node.used_ids),
                allowed_splits=allowed_splits,
                dataset_filter=dataset_filter,
                allowed_recording_ids=allowed_recording_ids,
                emotion_source=emotion_source,
                ablation_variant=ablation_variant,
                custom_weights=custom_weights,
                ac_weights_override=ac_weights_override,
            )
            cands: list[ModeRecommendationCandidate] = res["candidates"]
            fb_level = str(res["fallback"].level)
            eligible_cands = [
                c
                for c in cands
                if c.recording_id not in node.used_ids
                and c.mode_compatibility_score >= min_step
                and c.transition_compatibility >= min_trans
            ][:branch_k]

            for c in eligible_cands:
                nxt_state = session_manager.advance_session(
                    node.state,
                    SessionEventModel(
                        event_id=f"sim-beam-d{depth}-b{b_idx}-{c.recording_id}",
                        session_id=node.state.session_id,
                        expected_state_revision=node.state.state_revision,
                        event_type="accept_recommendation",
                        recording_id=c.recording_id,
                        simulated=True,
                    ),
                    emotion_source=emotion_source,
                )
                step_sum = _candidate_to_step_summary(
                    step_idx=depth + 1,
                    cand=c,
                    state=node.state,
                    fallback_level=fb_level,
                )
                next_nodes.append(
                    _BeamNode(
                        state=nxt_state,
                        steps=[*node.steps, step_sum],
                        step_scores=[*node.step_scores, c.mode_compatibility_score],
                        trans_scores=[*node.trans_scores, c.transition_compatibility],
                        used_ids={*node.used_ids, c.recording_id},
                        cum_discounted=node.cum_discounted + weight * c.mode_compatibility_score,
                    )
                )

        if not next_nodes:
            break

        # Deterministic beam pruning: highest cumulative discounted score, min_step, lexicographic IDs
        next_nodes.sort(
            key=lambda nd: (
                -nd.cum_discounted,
                -nd.min_step,
                tuple(st.recording_id for st in nd.steps),
            )
        )
        beam = next_nodes[:beam_width]
        completed_best = beam[0]
        if budget_hit:
            break

    # Fall back cleanly to greedy if budget exceeded without completing full horizon
    if budget_hit and (completed_best is None or len(completed_best.steps) < horizon):
        greedy = plan_sequence_greedy(
            mode_impl=mode_impl,
            session_manager=session_manager,
            initial_state=initial_state,
            mode_name=mode_name,
            horizon=horizon,
            seq_cfg=seq_cfg,
            direction=direction,
            strength=strength,
            custom_target_v=custom_target_v,
            custom_target_a=custom_target_a,
            extra_excluded_ids=extra_excluded_ids,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            allowed_recording_ids=allowed_recording_ids,
            emotion_source=emotion_source,
            ablation_variant=ablation_variant,
            custom_weights=custom_weights,
            ac_weights_override=ac_weights_override,
        )
        return greedy.model_copy(
            update={
                "planner_used": "greedy_budget_fallback",
                "planner_requested": "beam",
                "node_expansions": expansions + greedy.node_expansions,
                "runtime_budget_exceeded": True,
                "planning_latency_ms": round((time.perf_counter() - t0) * 1000.0, 3),
            }
        )

    best = completed_best or beam[0]
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    return ProposedSequenceModel(
        planner_used="beam_budget_stopped" if budget_hit else "beam",
        planner_requested="beam",
        horizon=horizon,
        discount_factor=gamma,
        discounted_sequence_score=_discounted_mean(best.step_scores, gamma),
        min_step_score=round(min(best.step_scores), 6) if best.step_scores else 0.0,
        min_transition_score=round(min(best.trans_scores), 6) if best.trans_scores else 0.0,
        node_expansions=expansions,
        runtime_budget_exceeded=budget_hit,
        planning_latency_ms=elapsed_ms,
        steps=best.steps,
    )
