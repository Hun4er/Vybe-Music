from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from src.recommendation.context.recent_history import (
    MAX_ACCEPTED_HISTORY,
    MAX_PLAYED_HISTORY,
    MAX_PROCESSED_EVENTS,
    MAX_QUEUED_CACHE,
    MAX_RECENT_ARTISTS,
    MAX_RECOMMENDED_CACHE,
    MAX_SKIPPED_HISTORY,
    append_bounded,
    compute_recent_centroids,
    normalize_artist_tokens,
)
from src.recommendation.context.state_validation import (
    validate_event_revision,
    validate_session_state,
)
from src.recommendation.context.vibe_anchor import create_vibe_anchor
from src.recommendation.feature_repository import FeatureRepository
from src.recommendation.mode_contracts import (
    SessionEventModel,
    SessionStateModel,
    VibeAnchorModel,
)
from src.recommendation.progression.direction import resolve_progression_direction
from src.recommendation.progression.target import (
    compute_next_progression_target,
    initialize_progression_target,
)


class SessionManager:
    """
    Stateless copy-on-write state transition manager for research listening sessions.
    Enforces:
      - Immutable original anchor unless explicitly reseeded / opted in on mode switch.
      - Explicit event-driven state advancement (querying recommendations never mutates state).
      - Event idempotency via bounded processed_event_ids & optimistic concurrency via state_revision.
      - Confidence guards preventing unreliable candidates from auto-advancing emotional progression.
    """

    def __init__(self, repo: FeatureRepository, configs: dict[str, Any]) -> None:
        self.repo = repo
        self.configs = configs
        self.modes_cfg = configs.get("vibe_modes") or {}
        self.prog_cfg = configs.get("progression") or {}

    def create_session(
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
        selected_mood: str | None = None,
        emotion_source: str = "predicted",
    ) -> SessionStateModel:
        if seed_recording_id not in self.repo.id_to_idx:
            raise KeyError(f"Unknown seed recording '{seed_recording_id}'")
        seed_idx = self.repo.id_to_idx[seed_recording_id]

        default_dir = str((self.modes_cfg.get("go_deeper") or {}).get("default_direction", "acoustic_immersion"))
        resolved_dir: str | None = None
        prog_target = None

        anchor = create_vibe_anchor(
            repo=self.repo,
            seed_idx=seed_idx,
            selected_mode=mode,
            selected_mood=selected_mood,
            progression_direction=(progression_direction or default_dir) if mode == "deeper" else None,
            emotion_source=emotion_source,
        )

        if mode == "deeper":
            spec = resolve_progression_direction(
                progression_direction,
                self.prog_cfg,
                default_direction=default_dir,
                custom_target_valence=custom_target_valence,
                custom_target_arousal=custom_target_arousal,
                current_valence=anchor.predicted_valence,
                current_arousal=anchor.predicted_arousal,
            )
            resolved_dir = spec.name
            prog_target = initialize_progression_target(
                anchor=anchor,
                direction_spec=spec,
                strength=progression_strength,
                prog_cfg=self.prog_cfg,
                current_valence=anchor.predicted_valence,
                current_arousal=anchor.predicted_arousal,
                custom_target_valence=custom_target_valence,
                custom_target_arousal=custom_target_arousal,
            )

        history = list(accepted_recording_history or [seed_recording_id])[-MAX_ACCEPTED_HISTORY:]
        seed_artists = normalize_artist_tokens((self.repo.metadata_by_id.get(seed_recording_id) or {}).get("artists"))
        recent_pca, recent_emo = compute_recent_centroids(
            repo=self.repo,
            recent_ids=history,
            emotion_source=emotion_source,
        )

        return SessionStateModel(
            session_id=session_id or f"vibe-{uuid.uuid4().hex[:10]}",
            state_revision=0,
            original_anchor=anchor,
            current_recording_id=seed_recording_id,
            selected_mode=mode,
            mode_config_version=str(self.modes_cfg.get("configuration_version", "1.0.0")),
            progression_direction=resolved_dir,
            progression_strength=progression_strength,
            current_progression_target=prog_target,
            accepted_recording_history=history,
            recommended_recording_ids=[],
            queued_recording_ids=[],
            played_recording_ids=[],
            skipped_recording_ids=[],
            recent_artists=seed_artists[-MAX_RECENT_ARTISTS:],
            recent_acoustic_pca_centroid=recent_pca,
            recent_emotional_centroid=recent_emo,
            excluded_recording_ids=list(excluded_recording_ids or []),
            progression_step_count=0,
            processed_event_ids=[],
            fallback_status="none",
        )

    def _current_emotion(self, rec_idx: int, emotion_source: str = "predicted") -> tuple[float | None, float | None, bool]:
        r = self.repo
        if emotion_source == "oracle_human":
            ok = bool(r.has_human_emotion[rec_idx])
            return (float(r.human_valence[rec_idx]), float(r.human_arousal[rec_idx]), ok) if ok else (None, None, False)
        if not bool(r.has_pred_emotion[rec_idx]):
            return None, None, False
        min_rel = float((self.prog_cfg.get("confidence_guards") or {}).get("min_emotional_reliability_for_progression", 0.50))
        tier = r.reliability_tiers[rec_idx]
        rel = 1.0
        if bool(r.ood_warnings[rec_idx]):
            rel *= 0.60
        if tier == "low":
            rel *= 0.70
        return float(r.pred_valence[rec_idx]), float(r.pred_arousal[rec_idx]), (rel >= min_rel)

    def advance_session(
        self,
        state: SessionStateModel,
        event: SessionEventModel,
        *,
        emotion_source: str = "predicted",
    ) -> SessionStateModel:
        """
        Apply an explicit research/playback event to advance SessionStateModel atomically.
        Idempotent for replayed event_ids; raises StateRevisionError on mismatched revision.
        """
        if event.event_id in state.processed_event_ids:
            return state

        validate_session_state(state, self.repo)
        validate_event_revision(state, event)

        r = self.repo
        now_iso = datetime.now(timezone.utc).isoformat()
        processed = append_bounded(state.processed_event_ids, event.event_id, MAX_PROCESSED_EVENTS)

        default_dir = str((self.modes_cfg.get("go_deeper") or {}).get("default_direction", "acoustic_immersion"))
        anchor: VibeAnchorModel = state.original_anchor
        mode = state.selected_mode
        curr_id = state.current_recording_id
        accepted = list(state.accepted_recording_history)
        queued = list(state.queued_recording_ids)
        played = list(state.played_recording_ids)
        skipped = list(state.skipped_recording_ids)
        excluded = list(state.excluded_recording_ids)
        artists = list(state.recent_artists)
        prog_dir = state.progression_direction
        prog_strength = state.progression_strength
        prog_target = state.current_progression_target
        step_count = state.progression_step_count
        active_occ_id = state.active_playback_occurrence_id
        active_occ_rec = state.active_occurrence_recording_id
        adv_occ_ids = list(state.advanced_occurrence_ids)
        fb_status = "none"

        ev = event.event_type

        if ev == "queue_recommendation":
            if not event.recording_id or event.recording_id not in r.id_to_idx:
                raise KeyError(f"Recording '{event.recording_id}' unavailable in FeatureRepository.")
            # Queue insertion tracks queued IDs ONLY; never mutates accepted/played history or progression target.
            queued = append_bounded(queued, event.recording_id, MAX_QUEUED_CACHE)

        elif ev in ("accept_recommendation", "simulated_playback_completed"):
            if not event.recording_id or event.recording_id not in r.id_to_idx:
                raise KeyError(f"Recording '{event.recording_id}' unavailable in FeatureRepository.")
            cand_id = event.recording_id
            cand_idx = r.id_to_idx[cand_id]

            # Explicit once-per-playback-occurrence identifier resolution
            if event.playback_occurrence_id:
                occ_id = event.playback_occurrence_id
            elif event.is_explicit_replay:
                occ_id = f"replay:{cand_id}:rev{state.state_revision}"
            elif active_occ_id is not None and active_occ_rec == cand_id:
                occ_id = active_occ_id
            else:
                occ_id = f"occ:{cand_id}:rev{state.state_revision}"

            same_occ_same_rec = (occ_id == active_occ_id) and (active_occ_rec == cand_id)
            curr_id = cand_id
            active_occ_id = occ_id
            active_occ_rec = cand_id

            if ev == "accept_recommendation" or not same_occ_same_rec:
                if not (same_occ_same_rec and accepted and accepted[-1] == cand_id):
                    accepted = append_bounded(accepted, cand_id, MAX_ACCEPTED_HISTORY)
                for a_tok in normalize_artist_tokens((r.metadata_by_id.get(cand_id) or {}).get("artists")):
                    artists = append_bounded(artists, a_tok, MAX_RECENT_ARTISTS)

            if ev == "simulated_playback_completed":
                played = append_bounded(played, cand_id, MAX_PLAYED_HISTORY)

            if mode == "deeper" and event.advance_progression is not False:
                if occ_id in adv_occ_ids:
                    fb_status = "progression_already_advanced_for_occurrence"
                else:
                    adv_occ_ids = append_bounded(adv_occ_ids, occ_id, MAX_PROCESSED_EVENTS)
                    step_count += 1
                    cv, ca, reliable_prog = self._current_emotion(cand_idx, emotion_source)
                    spec = resolve_progression_direction(
                        prog_dir or default_dir,
                        self.prog_cfg,
                        default_direction=default_dir,
                        custom_target_valence=event.custom_target_valence,
                        custom_target_arousal=event.custom_target_arousal,
                        current_valence=cv,
                        current_arousal=ca,
                    )
                    if prog_target is None:
                        prog_target = initialize_progression_target(
                            anchor=anchor,
                            direction_spec=spec,
                            strength=prog_strength,
                            prog_cfg=self.prog_cfg,
                            current_valence=cv,
                            current_arousal=ca,
                        )
                    elif reliable_prog:
                        prog_target = compute_next_progression_target(
                            current_target=prog_target,
                            direction_spec=spec,
                            anchor=anchor,
                            strength=prog_strength,
                            prog_cfg=self.prog_cfg,
                            accepted_valence=cv,
                            accepted_arousal=ca,
                        )
                    else:
                        fb_status = "low_emotion_reliability_target_held"

        elif ev == "simulated_playback_started":
            if not event.recording_id or event.recording_id not in r.id_to_idx:
                raise KeyError(f"Recording '{event.recording_id}' unavailable in FeatureRepository.")
            cand_id = event.recording_id
            if event.playback_occurrence_id:
                occ_id = event.playback_occurrence_id
            elif event.is_explicit_replay or active_occ_rec != cand_id or active_occ_id is None:
                occ_id = f"occ:{cand_id}:rev{state.state_revision}"
            else:
                occ_id = active_occ_id
            active_occ_id = occ_id
            active_occ_rec = cand_id
            played = append_bounded(played, cand_id, MAX_PLAYED_HISTORY)
            curr_id = cand_id

        elif ev == "skip":
            if event.recording_id:
                skipped = append_bounded(skipped, event.recording_id, MAX_SKIPPED_HISTORY)
                if event.recording_id not in excluded:
                    excluded = append_bounded(excluded, event.recording_id, MAX_ACCEPTED_HISTORY)
                if active_occ_rec == event.recording_id:
                    active_occ_id = None
                    active_occ_rec = None

        elif ev == "explicit_reseed":
            if not event.recording_id or event.recording_id not in r.id_to_idx:
                raise KeyError(f"Reseed recording '{event.recording_id}' unavailable in FeatureRepository.")
            cand_id = event.recording_id
            cand_idx = r.id_to_idx[cand_id]
            new_mode = event.new_mode or mode
            new_dir = (event.new_direction or prog_dir or default_dir) if new_mode == "deeper" else None
            new_strength = event.new_strength or prog_strength
            anchor = create_vibe_anchor(
                repo=r,
                seed_idx=cand_idx,
                selected_mode=new_mode,
                selected_mood=state.original_anchor.selected_mood,
                progression_direction=new_dir,
                emotion_source=emotion_source,
            )
            mode = new_mode
            curr_id = cand_id
            prog_dir = new_dir
            prog_strength = new_strength
            accepted = [cand_id]
            artists = normalize_artist_tokens((r.metadata_by_id.get(cand_id) or {}).get("artists"))[-MAX_RECENT_ARTISTS:]
            step_count = 0
            active_occ_id = None
            active_occ_rec = None
            adv_occ_ids = []
            if mode == "deeper":
                spec = resolve_progression_direction(
                    prog_dir,
                    self.prog_cfg,
                    default_direction=default_dir,
                    custom_target_valence=event.custom_target_valence,
                    custom_target_arousal=event.custom_target_arousal,
                    current_valence=anchor.predicted_valence,
                    current_arousal=anchor.predicted_arousal,
                )
                prog_dir = spec.name
                prog_target = initialize_progression_target(
                    anchor=anchor,
                    direction_spec=spec,
                    strength=prog_strength,
                    prog_cfg=self.prog_cfg,
                    current_valence=anchor.predicted_valence,
                    current_arousal=anchor.predicted_arousal,
                    custom_target_valence=event.custom_target_valence,
                    custom_target_arousal=event.custom_target_arousal,
                )
            else:
                prog_target = None

        elif ev == "change_mode":
            target_mode = event.new_mode or ("deeper" if mode == "stay" else "stay")
            if target_mode != mode:
                if event.anchor_policy == "reanchor_current" and curr_id in r.id_to_idx:
                    curr_idx = r.id_to_idx[curr_id]
                    anchor = create_vibe_anchor(
                        repo=r,
                        seed_idx=curr_idx,
                        selected_mode=target_mode,
                        selected_mood=anchor.selected_mood,
                        progression_direction=(event.new_direction or default_dir) if target_mode == "deeper" else None,
                        emotion_source=emotion_source,
                    )
                mode = target_mode
                if mode == "deeper":
                    curr_idx = r.id_to_idx[curr_id]
                    cv, ca, _ = self._current_emotion(curr_idx, emotion_source)
                    spec = resolve_progression_direction(
                        event.new_direction or prog_dir or default_dir,
                        self.prog_cfg,
                        default_direction=default_dir,
                        custom_target_valence=event.custom_target_valence,
                        custom_target_arousal=event.custom_target_arousal,
                        current_valence=cv,
                        current_arousal=ca,
                    )
                    prog_dir = spec.name
                    prog_strength = event.new_strength or prog_strength
                    prog_target = initialize_progression_target(
                        anchor=anchor,
                        direction_spec=spec,
                        strength=prog_strength,
                        prog_cfg=self.prog_cfg,
                        current_valence=cv,
                        current_arousal=ca,
                        custom_target_valence=event.custom_target_valence,
                        custom_target_arousal=event.custom_target_arousal,
                    )
                else:
                    prog_dir = None
                    prog_target = None

        elif ev == "change_direction":
            curr_idx = r.id_to_idx[curr_id]
            cv, ca, _ = self._current_emotion(curr_idx, emotion_source)
            spec = resolve_progression_direction(
                event.new_direction or prog_dir or default_dir,
                self.prog_cfg,
                default_direction=default_dir,
                custom_target_valence=event.custom_target_valence,
                custom_target_arousal=event.custom_target_arousal,
                current_valence=cv,
                current_arousal=ca,
            )
            prog_dir = spec.name
            prog_strength = event.new_strength or prog_strength
            if mode == "deeper":
                # Recalculate bounded target cleanly without advancing progression_step_count
                prog_target = initialize_progression_target(
                    anchor=anchor,
                    direction_spec=spec,
                    strength=prog_strength,
                    prog_cfg=self.prog_cfg,
                    current_valence=cv,
                    current_arousal=ca,
                    custom_target_valence=event.custom_target_valence,
                    custom_target_arousal=event.custom_target_arousal,
                )

        recent_pca, recent_emo = compute_recent_centroids(
            repo=r,
            recent_ids=accepted,
            emotion_source=emotion_source,
        )

        return SessionStateModel(
            session_id=state.session_id,
            state_revision=state.state_revision + 1,
            original_anchor=anchor,
            current_recording_id=curr_id,
            selected_mode=mode,
            mode_config_version=state.mode_config_version,
            progression_direction=prog_dir,
            progression_strength=prog_strength,
            current_progression_target=prog_target,
            accepted_recording_history=accepted,
            recommended_recording_ids=state.recommended_recording_ids[-MAX_RECOMMENDED_CACHE:],
            queued_recording_ids=queued[-MAX_QUEUED_CACHE:],
            played_recording_ids=played,
            skipped_recording_ids=skipped,
            recent_artists=artists,
            recent_acoustic_pca_centroid=recent_pca,
            recent_emotional_centroid=recent_emo,
            excluded_recording_ids=excluded,
            progression_step_count=step_count,
            active_playback_occurrence_id=active_occ_id,
            active_occurrence_recording_id=active_occ_rec,
            advanced_occurrence_ids=adv_occ_ids,
            progression_advancement_policy=state.progression_advancement_policy,
            processed_event_ids=processed,
            fallback_status=fb_status,
            updated_at=now_iso,
        )
