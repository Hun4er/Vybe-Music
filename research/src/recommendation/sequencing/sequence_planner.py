from __future__ import annotations

from typing import Any

from src.recommendation.context.session_state import SessionManager
from src.recommendation.mode_contracts import ProposedSequenceModel, SessionStateModel
from src.recommendation.sequencing.beam_search import (
    plan_sequence_beam,
    plan_sequence_greedy,
)


class SequencePlanner:
    """
    Lightweight lookahead sequence planner supporting deterministic greedy baseline
    and bounded beam search with explicit runtime & node-expansion limits.
    """

    def __init__(self, session_manager: SessionManager, configs: dict[str, Any]) -> None:
        self.session_manager = session_manager
        self.configs = configs
        self.seq_cfg = dict(configs.get("sequence") or {})

    def plan(
        self,
        *,
        mode_impl: Any,
        state: SessionStateModel,
        mode_name: str,
        horizon: int | None = None,
        planner: str | None = None,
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
        chosen_h = int(horizon or self.seq_cfg.get("horizon", 3))
        chosen_p = (planner or str(self.seq_cfg.get("default_planner", "greedy"))).strip().lower()

        kwargs = {
            "mode_impl": mode_impl,
            "session_manager": self.session_manager,
            "initial_state": state,
            "mode_name": mode_name,
            "horizon": chosen_h,
            "seq_cfg": self.seq_cfg,
            "direction": direction,
            "strength": strength,
            "custom_target_v": custom_target_v,
            "custom_target_a": custom_target_a,
            "extra_excluded_ids": extra_excluded_ids,
            "allowed_splits": allowed_splits,
            "dataset_filter": dataset_filter,
            "allowed_recording_ids": allowed_recording_ids,
            "emotion_source": emotion_source,
            "ablation_variant": ablation_variant,
            "custom_weights": custom_weights,
            "ac_weights_override": ac_weights_override,
        }
        if chosen_p == "beam":
            return plan_sequence_beam(**kwargs)
        return plan_sequence_greedy(**kwargs)
