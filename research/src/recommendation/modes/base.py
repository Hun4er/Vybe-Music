from __future__ import annotations

import json
import os
from collections import OrderedDict
from pathlib import Path
from typing import Any

import numpy as np

from src.recommendation.candidate_filters import filter_eligible_candidates
from src.recommendation.context.recent_history import DEFAULT_UNKNOWN_ARTIST_TOKENS
from src.recommendation.engine import RecommendationEngine
from src.recommendation.mode_contracts import (
    ModeRecommendationCandidate,
    SessionStateModel,
)
from src.recommendation.sequencing.diversity import compute_diversity_contributions
from src.recommendation.sequencing.repetition import compute_repetition_penalties


def atomic_write_json(path: Path, payload: Any) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
    os.replace(tmp, target)


class BaseVibeMode:
    """
    Shared vectorized feature lookup, bounded pairwise LRU cache, and context helpers
    for Stay in the Vibe and Go Deeper recommendation policies.
    """

    def __init__(self, engine: RecommendationEngine, configs: dict[str, Any]) -> None:
        self.engine = engine
        self.repo = engine.repo
        self.configs = configs
        self.modes_cfg = configs.get("vibe_modes") or {}
        self.prog_cfg = configs.get("progression") or {}
        self.seq_cfg = configs.get("sequence") or {}
        self.div_cfg = dict(self.modes_cfg.get("diversity") or {})
        self.algorithm_version = str(self.modes_cfg.get("mode_algorithm_version", "0.7.0"))
        self.config_version = str(self.modes_cfg.get("configuration_version", "1.0.0"))

        max_cache = int(self.seq_cfg.get("max_pairwise_cache_entries", 256))
        self._max_cache_entries = max(16, max_cache)
        self._pairwise_cache: OrderedDict[tuple[int, str, tuple[tuple[str, float], ...]], dict[str, Any]] = OrderedDict()

        # Precompute mapping arrays once for constant-time boolean masking
        n = len(self.repo.track_ids)
        self._all_indices = np.arange(n, dtype=np.int64)
        self._not_failed_mask = np.array([s != "failed" for s in self.repo.processing_statuses], dtype=bool)
        self._pca_norms = np.linalg.norm(self.repo.pca_matrix, axis=1)

    def _get_cached_full_scores(
        self,
        *,
        current_idx: int,
        emotion_source: str,
        acoustic_group_weights_override: dict[str, float] | None = None,
    ) -> dict[str, Any]:
        w_key = (
            tuple(sorted((k, float(v)) for k, v in acoustic_group_weights_override.items()))
            if acoustic_group_weights_override
            else ()
        )
        cache_key = (current_idx, emotion_source, w_key)
        cached = self._pairwise_cache.get(cache_key)
        if cached is not None:
            self._pairwise_cache.move_to_end(cache_key)
            return cached

        full = self.engine.score_candidates_vectorized(
            seed_idx=current_idx,
            eligible_indices=self._all_indices,
            emotion_source=emotion_source,
            acoustic_group_weights_override=acoustic_group_weights_override,
        )
        self._pairwise_cache[cache_key] = full
        if len(self._pairwise_cache) > self._max_cache_entries:
            self._pairwise_cache.popitem(last=False)
        return full

    def _slice_eligible(
        self,
        *,
        full_scores: dict[str, Any],
        eligible_indices: np.ndarray,
    ) -> dict[str, Any]:
        c = eligible_indices
        return {
            "c_idx": c,
            "acoustic_scores": full_scores["acoustic_scores"][c],
            "acoustic_coverage": full_scores["acoustic_coverage"][c],
            "group_scores": {g: arr[c] for g, arr in full_scores["group_scores"].items()},
            "effective_group_weights": {g: arr[c] for g, arr in full_scores["effective_group_weights"].items()},
            "emotional_scores": full_scores["emotional_scores"][c],
            "emotional_distances": full_scores["emotional_distances"][c],
            "emotional_valid": full_scores["emotional_valid"][c],
            "emotional_reliability": full_scores["emotional_reliability"][c],
            "transition_scores": full_scores["transition_scores"][c],
            "transition_confidence": full_scores["transition_confidence"][c],
            "boundary_is_true_pair": full_scores["boundary_is_true_pair"][c],
            "flag_weak_rhythm_pair": full_scores["flag_weak_rhythm_pair"][c],
            "flag_amp_issue_pair": full_scores["flag_amp_issue_pair"][c],
            "key_below_thresh_pair": full_scores["key_below_thresh_pair"][c],
        }

    def get_eligible_indices(
        self,
        *,
        state: SessionStateModel,
        extra_excluded_ids: list[str] | None = None,
        allowed_splits: list[str] | None = None,
        dataset_filter: list[str] | None = None,
        allowed_recording_ids: list[str] | None = None,
    ) -> tuple[np.ndarray, int]:
        r = self.repo
        cur_idx = r.id_to_idx[state.current_recording_id]
        recent_window = int(self.div_cfg.get("exclude_recent_recordings_window", 20))

        # Exclude anchor & accepted recent recordings when sufficient corpus exists
        blocked = (
            list(state.excluded_recording_ids)
            + list(state.accepted_recording_history[-recent_window:])
            + list(state.played_recording_ids[-recent_window:])
            + list(extra_excluded_ids or [])
            + [state.original_anchor.seed_recording_id]
        )
        eligible_list, excluded_cnt = filter_eligible_candidates(
            repo=r,
            seed_idx=cur_idx,
            candidate_indices=None,
            excluded_recording_ids=blocked,
            recently_played_ids=None,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            allowed_recording_ids=allowed_recording_ids,
            exclude_same_recording_group=True,
        )
        return np.asarray(eligible_list, dtype=np.int64), excluded_cnt

    def _compute_recent_context_scores(
        self,
        *,
        eligible_indices: np.ndarray,
        state: SessionStateModel,
        emotion_source: str,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Vectorized recent-context PCA & emotional centroid compatibility."""
        n = eligible_indices.size
        if n == 0:
            return np.empty(0, dtype=np.float64), np.zeros(0, dtype=bool)

        if state.recent_acoustic_pca_centroid is not None:
            cent = np.asarray(state.recent_acoustic_pca_centroid, dtype=np.float64)
            cnorm = float(np.linalg.norm(cent))
            cand_pca = self.repo.pca_matrix[eligible_indices]
            denom = cnorm * self._pca_norms[eligible_indices]
            cos = np.where(denom > 1e-12, (cand_pca @ cent) / np.maximum(denom, 1e-12), 0.0)
            ac_rec = np.clip((cos + 1.0) * 0.5, 0.0, 1.0)
            has_recent = np.ones(n, dtype=bool)
        else:
            ac_rec = np.zeros(n, dtype=np.float64)
            has_recent = np.zeros(n, dtype=bool)

        if state.recent_emotional_centroid is not None:
            rv = float(state.recent_emotional_centroid["valence"])
            ra = float(state.recent_emotional_centroid["arousal"])
            if emotion_source == "oracle_human":
                cv = self.repo.human_valence[eligible_indices]
                ca = self.repo.human_arousal[eligible_indices]
                cok = self.repo.has_human_emotion[eligible_indices]
            else:
                cv = self.repo.pred_valence[eligible_indices]
                ca = self.repo.pred_arousal[eligible_indices]
                cok = self.repo.has_pred_emotion[eligible_indices]
            d_rec = np.hypot(np.nan_to_num(cv, 0.0) - rv, np.nan_to_num(ca, 0.0) - ra)
            sigma = max(0.1, float((self.engine.emo_cfg or {}).get("decay_sigma", 0.75)))
            em_rec = np.exp(-d_rec / sigma)
            score = np.where(cok & has_recent, 0.5 * ac_rec + 0.5 * em_rec, np.where(has_recent, ac_rec, em_rec))
            return np.clip(score, 0.0, 1.0), (has_recent | cok)

        return np.clip(ac_rec, 0.0, 1.0), has_recent

    def _compute_anchor_emotion_metrics(
        self,
        *,
        eligible_indices: np.ndarray,
        state: SessionStateModel,
        emotion_source: str,
    ) -> dict[str, np.ndarray]:
        n = eligible_indices.size
        av = state.original_anchor.predicted_valence
        aa = state.original_anchor.predicted_arousal
        if av is None or aa is None or not (np.isfinite(av) and np.isfinite(aa)) or n == 0:
            return {
                "anchor_valid": np.zeros(n, dtype=bool),
                "anchor_distances": np.full(n, np.nan, dtype=np.float64),
                "anchor_scores": np.full(n, np.nan, dtype=np.float64),
                "anchor_reliability": np.zeros(n, dtype=np.float64),
            }

        if emotion_source == "oracle_human":
            cv = self.repo.human_valence[eligible_indices]
            ca = self.repo.human_arousal[eligible_indices]
            cok = self.repo.has_human_emotion[eligible_indices]
            rel = np.where(cok, 1.0, 0.0)
        else:
            cv = self.repo.pred_valence[eligible_indices]
            ca = self.repo.pred_arousal[eligible_indices]
            cok = self.repo.has_pred_emotion[eligible_indices]
            ood_disc = float((self.engine.emo_cfg or {}).get("ood_reliability_discount", 0.60))
            low_disc = float((self.engine.emo_cfg or {}).get("low_tier_reliability_discount", 0.70))
            rel = np.where(cok, 1.0, 0.0)
            ood_pair = bool(state.original_anchor.ood_warning) | self.repo.ood_warnings[eligible_indices]
            low_pair = (state.original_anchor.reliability_tier == "low") | np.array(
                [self.repo.reliability_tiers[int(idx)] == "low" for idx in eligible_indices], dtype=bool
            )
            rel = np.where(ood_pair & cok, rel * ood_disc, rel)
            rel = np.where(low_pair & cok, rel * low_disc, rel)

        wv = float((self.engine.emo_cfg or {}).get("valence_weight", 0.5))
        wa = float((self.engine.emo_cfg or {}).get("arousal_weight", 0.5))
        sigma = max(0.1, float((self.engine.emo_cfg or {}).get("decay_sigma", 0.75)))
        dist = np.sqrt(wv * np.square(np.nan_to_num(cv, 0.0) - float(av)) + wa * np.square(np.nan_to_num(ca, 0.0) - float(aa)))
        score = np.clip(np.exp(-dist / sigma), 0.0, 1.0)
        return {
            "anchor_valid": cok,
            "anchor_distances": np.where(cok, dist, np.nan),
            "anchor_scores": np.where(cok, score, np.nan),
            "anchor_reliability": rel,
        }

    def _compute_rep_and_div(
        self,
        *,
        state: SessionStateModel,
        current_idx: int,
        eligible_indices: np.ndarray,
        acoustic_scores: np.ndarray,
        disable_rep_div: bool = False,
    ) -> tuple[dict[str, np.ndarray], dict[str, np.ndarray]]:
        if disable_rep_div:
            n = eligible_indices.size
            return (
                {
                    "consecutive_same_group": np.zeros(n, dtype=bool),
                    "artist_repeat_counts": np.zeros(n, dtype=np.int64),
                    "repetition_penalties": np.zeros(n, dtype=np.float64),
                },
                {
                    "redundancy_penalty": np.zeros(n, dtype=np.float64),
                    "diversity_contribution": np.ones(n, dtype=np.float64) * 0.5,
                    "is_cross_genre": np.zeros(n, dtype=bool),
                },
            )
        rep = compute_repetition_penalties(
            repo=self.repo,
            current_recording_id=state.current_recording_id,
            eligible_indices=eligible_indices,
            accepted_history=state.accepted_recording_history,
            div_cfg=self.div_cfg,
        )
        div = compute_diversity_contributions(
            repo=self.repo,
            current_idx=current_idx,
            eligible_indices=eligible_indices,
            acoustic_scores=acoustic_scores,
            div_cfg=self.div_cfg,
        )
        return rep, div

    def _build_candidate_metadata(self, idx: int) -> dict[str, Any]:
        r = self.repo
        cid = r.track_ids[idx]
        meta = dict(r.metadata_by_id.get(cid) or {})
        meta.update(
            {
                "dataset_id": r.dataset_ids[idx],
                "dataset_split": r.dataset_splits[idx],
                "tempo_bpm": round(float(r.tempo_bpms[idx]), 2),
                "rms_db_mean": round(float(r.rms_db_means[idx]), 2),
                "predicted_valence": round(float(r.pred_valence[idx]), 4) if r.has_pred_emotion[idx] else None,
                "predicted_arousal": round(float(r.pred_arousal[idx]), 4) if r.has_pred_emotion[idx] else None,
                "human_valence": round(float(r.human_valence[idx]), 4) if r.has_human_emotion[idx] else None,
                "human_arousal": round(float(r.human_arousal[idx]), 4) if r.has_human_emotion[idx] else None,
            }
        )
        return meta

    def _build_candidate_model(
        self,
        *,
        idx: int,
        rank: int,
        mode_score: float,
        acoustic_score: float,
        emotional_score: float | None,
        anchor_score: float | None,
        prog_target_score: float | None,
        transition_score: float,
        recent_score: float | None,
        eff_weights: dict[str, float],
        rep_penalty: float,
        div_contrib: float,
        coverage: float,
        boundary_is_true: bool,
        anchor_dist: float | None,
        step_dist: float | None,
        target_dist: float | None,
        dir_proj: float | None,
        codes: list[str],
        explanation_text: str,
    ) -> ModeRecommendationCandidate:
        r = self.repo
        cid = r.track_ids[idx]
        return ModeRecommendationCandidate(
            recording_id=cid,
            rank=rank,
            mode_compatibility_score=round(float(mode_score), 6),
            acoustic_compatibility=round(float(acoustic_score), 6),
            emotional_compatibility=round(float(emotional_score), 6) if emotional_score is not None else None,
            anchor_compatibility=round(float(anchor_score), 6) if anchor_score is not None else None,
            progression_target_compatibility=round(float(prog_target_score), 6) if prog_target_score is not None else None,
            transition_compatibility=round(float(transition_score), 6),
            recent_context_compatibility=round(float(recent_score), 6) if recent_score is not None else None,
            effective_component_weights=eff_weights,
            repetition_penalty=round(float(rep_penalty), 5),
            diversity_contribution=round(float(div_contrib), 5),
            reliable_feature_coverage=round(float(coverage), 5),
            prediction_uncertainty=r.reliability_tiers[idx],
            feature_quality_flags=r.quality_flags[idx],
            boundary_provenance="true_boundary_pair" if boundary_is_true else "excerpt_boundary_pair",
            anchor_emotional_distance=round(float(anchor_dist), 5) if anchor_dist is not None else None,
            step_emotional_distance=round(float(step_dist), 5) if step_dist is not None else None,
            target_emotional_distance=round(float(target_dist), 5) if target_dist is not None else None,
            direction_projection=round(float(dir_proj), 5) if dir_proj is not None else None,
            explanation_codes=codes,
            human_readable_explanation=explanation_text,
            playback_mapping_status=r.provider_status_by_id.get(cid, "research_only:unmapped"),
            candidate_metadata=self._build_candidate_metadata(idx),
        )
