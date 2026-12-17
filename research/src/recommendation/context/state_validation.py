from __future__ import annotations

from src.recommendation.context.vibe_anchor import validate_anchor_compatibility
from src.recommendation.feature_repository import FeatureRepository
from src.recommendation.mode_contracts import SessionEventModel, SessionStateModel


class StateRevisionError(ValueError):
    """Raised when a state-advancement event targets a stale or mismatched session revision."""


def validate_session_state(state: SessionStateModel, repo: FeatureRepository) -> None:
    if state.state_revision < 0 or state.progression_step_count < 0:
        raise ValueError("Session state revisions and step counts must be non-negative.")
    ok, msg = validate_anchor_compatibility(state.original_anchor, repo)
    if not ok:
        raise ValueError(msg)
    if state.current_recording_id not in repo.id_to_idx:
        raise ValueError(f"Current recording '{state.current_recording_id}' missing from FeatureRepository.")


def validate_event_revision(state: SessionStateModel, event: SessionEventModel) -> None:
    if event.session_id != state.session_id:
        raise StateRevisionError(
            f"Event session_id '{event.session_id}' does not match state '{state.session_id}'."
        )
    if event.expected_state_revision != state.state_revision:
        raise StateRevisionError(
            f"Revision mismatch: expected {event.expected_state_revision}, current state is {state.state_revision}."
        )
