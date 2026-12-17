from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.mode_contracts import (
    ModeRecommendationCandidate,
    ProgressionTargetModel,
    SessionStateModel,
)
from src.recommendation.mode_explanations import build_mode_explanation
from src.recommendation.modes.base import BaseVibeMode
from src.recommendation.progression.direction import resolve_progression_direction
from src.recommendation.progression.target import initialize_progression_target
from src.recommendation.progression.trajectory import compute_direction_alignment_vectorized
from src.recommendation.sequencing.fallback import assess_mode_fallback


class GoDeeperMode(BaseVibeMode):
    """
    Go Deeper recommendation policy:
      - Gradually progresses along a configured objective direction within explicit bounded caps
      - Never assumes lower valence / darker sound == deeper emotion (defaults to acoustic_immersion)
      - Combines progression-target compatibility (30%), current acoustic (25%), transition (20%),
        anchor compatibility (15%), and recent context (10%) with reliability-aware renormalization
      - Suppresses unreliable emotional progression automatically into acoustic continuity fallback
      - Saturation stops target expansion cleanly while continuing compatible recommendations near cap
    """

    def rank_candidates(
        self,
        *,
        state: SessionStateModel,
        top_k: int = 10,
        progression_direction: str | None = None,
        progression_strength: str | None = None,
        custom_target_valence: float | None = None,
        custom_target_arousal: float | None = None,
        extra_excluded_ids: list[str] | None = None,
        allowed_splits: list[str] | None = None,
        dataset_filter: list[str] | None = None,
        allowed_recording_ids: list[str] | None = None,
        emotion_source: str = "predicted",
        ablation_variant: str = "default",
        custom_component_weights: dict[str, float] | None = None,
        acoustic_group_weights_override: dict[str, float] | None = None,
    ) -> dict[str, Any]:
        guards = self.prog_cfg.get("confidence_guards") or {}
        if bool(guards.get("allow_dynamic_valence", False)):
            raise RuntimeError("Scientific integrity violation: dynamic valence cannot be enabled for active progression.")

        r = self.repo
        cur_idx = r.id_to_idx[state.current_recording_id]
        deeper_cfg = dict(self.modes_cfg.get("go_deeper") or {})
        base_w = dict(custom_component_weights or deeper_cfg.get("weights") or {})
        pen_cfg = dict(deeper_cfg.get("penalties") or {})
        default_dir = str(deeper_cfg.get("default_direction", "acoustic_immersion"))
        strength = progression_strength or state.progression_strength or str(deeper_cfg.get("default_strength", "moderate"))

        max_step = float(pen_cfg.get("max_step_distance", 0.35))
        min_music_compat = float(pen_cfg.get("min_musical_compatibility", 0.45))
        max_cum_disp = float(self.prog_cfg.get("max_cumulative_displacement", 0.45))
        cand_disp_tol = float(self.prog_cfg.get("candidate_displacement_tolerance", 0.08))
        cand_step_tol = float(self.prog_cfg.get("candidate_step_tolerance", 0.06))
        target_sigma = float(self.prog_cfg.get("target_decay_sigma", 0.45))
        min_prog_rel = float(guards.get("min_emotional_reliability_for_progression", 0.50))

        # Current position & reliability
        if emotion_source == "oracle_human":
            cur_v = float(r.human_valence[cur_idx]) if r.has_human_emotion[cur_idx] else None
            cur_a = float(r.human_arousal[cur_idx]) if r.has_human_emotion[cur_idx] else None
            cur_rel = 1.0 if cur_v is not None else 0.0
        else:
            cur_v = float(r.pred_valence[cur_idx]) if r.has_pred_emotion[cur_idx] else None
            cur_a = float(r.pred_arousal[cur_idx]) if r.has_pred_emotion[cur_idx] else None
            cur_rel = 1.0 if cur_v is not None else 0.0
            if cur_v is not None:
                if bool(r.ood_warnings[cur_idx]):
                    cur_rel *= float((self.engine.emo_cfg or {}).get("ood_reliability_discount", 0.60))
                if r.reliability_tiers[cur_idx] == "low":
                    cur_rel *= float((self.engine.emo_cfg or {}).get("low_tier_reliability_discount", 0.70))

        dir_name = progression_direction or state.progression_direction or default_dir
        dir_spec = resolve_progression_direction(
            dir_name,
            self.prog_cfg,
            default_direction=default_dir,
            custom_target_valence=custom_target_valence,
            custom_target_arousal=custom_target_arousal,
            current_valence=cur_v,
            current_arousal=cur_a,
        )

        # Use state's active target if direction matches, otherwise initialize non-mutating view
        if (
            state.current_progression_target is not None
            and state.current_progression_target.direction == dir_spec.name
            and progression_strength is None
            and custom_target_valence is None
        ):
            target_model: ProgressionTargetModel = state.current_progression_target
        else:
            target_model = initialize_progression_target(
                anchor=state.original_anchor,
                direction_spec=dir_spec,
                strength=strength,
                prog_cfg=self.prog_cfg,
                current_valence=cur_v,
                current_arousal=cur_a,
                custom_target_valence=custom_target_valence,
                custom_target_arousal=custom_target_arousal,
            )

        anchor_em_ok = state.original_anchor.predicted_valence is not None and state.original_anchor.predicted_arousal is not None
        anchor_rel_ok = anchor_em_ok and (state.original_anchor.reliability_tier != "low")
        cur_rel_ok = (cur_v is not None) and (cur_rel >= min_prog_rel)
        acoustic_only_fallback = (
            (not anchor_em_ok)
            or (cur_v is None)
            or (dir_spec.objective_type != "acoustic_exploration" and not cur_rel_ok)
            or (ablation_variant == "acoustic_only")
        )

        eligible, excluded_cnt = self.get_eligible_indices(
            state=state,
            extra_excluded_ids=extra_excluded_ids,
            allowed_splits=allowed_splits,
            dataset_filter=dataset_filter,
            allowed_recording_ids=allowed_recording_ids,
        )
        if eligible.size == 0:
            fb = assess_mode_fallback(
                requested_top_k=top_k,
                returned_count=0,
                emotion_available=anchor_em_ok and cur_v is not None,
                emotional_reliability_ok=anchor_rel_ok and cur_rel_ok,
                acoustic_only_fallback=acoustic_only_fallback,
            )
            return {
                "candidates": [],
                "eligible_count": 0,
                "excluded_count": excluded_cnt,
                "progression_target": target_model,
                "progression_status": "insufficient_candidates",
                "fallback": fb,
                "threshold_configuration": {
                    "max_cumulative_displacement": max_cum_disp,
                    "max_step_distance": max_step,
                    "min_musical_compatibility": min_music_compat,
                },
            }

        full_pair = self._get_cached_full_scores(
            current_idx=cur_idx,
            emotion_source=emotion_source,
            acoustic_group_weights_override=acoustic_group_weights_override,
        )
        vec = self._slice_eligible(full_scores=full_pair, eligible_indices=eligible)
        anc = self._compute_anchor_emotion_metrics(
            eligible_indices=eligible, state=state, emotion_source=emotion_source
        )
        rec_scores, rec_valid = self._compute_recent_context_scores(
            eligible_indices=eligible, state=state, emotion_source=emotion_source
        )
        rep, div = self._compute_rep_and_div(
            state=state,
            current_idx=cur_idx,
            eligible_indices=eligible,
            acoustic_scores=vec["acoustic_scores"],
            disable_rep_div=(ablation_variant == "no_diversity_repetition"),
        )

        # Trajectory alignment arrays
        cand_v = r.human_valence[eligible] if emotion_source == "oracle_human" else r.pred_valence[eligible]
        cand_a = r.human_arousal[eligible] if emotion_source == "oracle_human" else r.pred_arousal[eligible]
        cand_em_ok = r.has_human_emotion[eligible] if emotion_source == "oracle_human" else r.has_pred_emotion[eligible]

        align = compute_direction_alignment_vectorized(
            anchor_v=state.original_anchor.predicted_valence,
            anchor_a=state.original_anchor.predicted_arousal,
            current_v=cur_v,
            current_a=cur_a,
            target_v=target_model.target_valence,
            target_a=target_model.target_arousal,
            cand_v=cand_v,
            cand_a=cand_a,
            cand_valid=cand_em_ok,
            dir_v_unit=dir_spec.valence_unit,
            dir_a_unit=dir_spec.arousal_unit,
            target_decay_sigma=target_sigma,
        )

        # Acoustic exploration target score for conservative `acoustic_immersion`
        if dir_spec.objective_type == "acoustic_exploration":
            nov_target = float(dir_spec.acoustic_novelty_target or 0.72)
            # Peak near nov_target (smooth acoustic exploration without harsh jumps)
            ac_target_sc = np.exp(-np.square(vec["acoustic_scores"] - nov_target) / (2.0 * 0.14 * 0.14))
            # Combined with keeping emotional region within `emotional_anchor_radius`
            em_radius = float(dir_spec.emotional_anchor_radius or 0.28)
            anc_within = np.where(
                anc["anchor_valid"],
                np.exp(-np.maximum(0.0, np.nan_to_num(anc["anchor_distances"], 0.0) - em_radius * 0.5) / 0.35),
                1.0,
            )
            prog_sc = np.clip(0.65 * ac_target_sc + 0.35 * anc_within, 0.0, 1.0)
            prog_valid = np.ones(eligible.size, dtype=bool)
            prog_rel = np.ones(eligible.size, dtype=np.float64)
        else:
            prog_sc = align["target_compatibility"]
            prog_valid = np.isfinite(prog_sc) & (not acoustic_only_fallback)
            prog_rel = np.where(prog_valid, vec["emotional_reliability"], 0.0)

        # Unweighted Euclidean anchor & step distances (matching boundary_controller & progression_metrics scale)
        av_f = state.original_anchor.predicted_valence
        aa_f = state.original_anchor.predicted_arousal
        if av_f is not None and aa_f is not None and np.isfinite(av_f) and np.isfinite(aa_f):
            anc_hypot_dist = np.where(
                cand_em_ok,
                np.hypot(np.nan_to_num(cand_v, 0.0) - float(av_f), np.nan_to_num(cand_a, 0.0) - float(aa_f)),
                np.nan,
            )
        else:
            anc_hypot_dist = np.full(eligible.size, np.nan, dtype=np.float64)
        step_hypot_dist = align["step_distance"]

        # Hard musical compatibility & displacement safety gates (no low-reliability bypass on predicted coords)
        music_compat = 0.65 * vec["acoustic_scores"] + 0.35 * vec["transition_scores"]
        valid_mask = (~rep["consecutive_same_group"]) & (music_compat >= min_music_compat)

        if not acoustic_only_fallback and dir_spec.objective_type != "acoustic_exploration":
            step_ok = (~cand_em_ok) | (~np.isfinite(step_hypot_dist)) | (step_hypot_dist <= max_step + cand_step_tol)
            cap_ok = (~cand_em_ok) | (~np.isfinite(anc_hypot_dist)) | (anc_hypot_dist <= max_cum_disp + cand_disp_tol)
            valid_mask = valid_mask & step_ok & cap_ok

        work_idx = np.where(valid_mask)[0]
        if work_idx.size == 0:
            fb = assess_mode_fallback(
                requested_top_k=top_k,
                returned_count=0,
                emotion_available=anchor_em_ok and cur_v is not None,
                emotional_reliability_ok=anchor_rel_ok and cur_rel_ok,
                acoustic_only_fallback=acoustic_only_fallback,
            )
            return {
                "candidates": [],
                "eligible_count": int(eligible.size),
                "excluded_count": excluded_cnt,
                "progression_target": target_model,
                "progression_status": "insufficient_candidates",
                "fallback": fb,
                "threshold_configuration": {
                    "max_cumulative_displacement": max_cum_disp,
                    "max_step_distance": max_step,
                    "min_musical_compatibility": min_music_compat,
                },
            }

        e_sub = eligible[work_idx]
        ac_sc = vec["acoustic_scores"][work_idx]
        ac_cov = vec["acoustic_coverage"][work_idx]
        em_sc = vec["emotional_scores"][work_idx]
        em_val = vec["emotional_valid"][work_idx]
        em_rel = vec["emotional_reliability"][work_idx]
        st_dist = align["step_distance"][work_idx]
        tr_sc = vec["transition_scores"][work_idx]
        tr_conf = vec["transition_confidence"][work_idx]
        tr_tb = vec["boundary_is_true_pair"][work_idx]

        an_sc = anc["anchor_scores"][work_idx]
        an_val = anc["anchor_valid"][work_idx]
        an_dist = anc_hypot_dist[work_idx]
        an_rel = anc["anchor_reliability"][work_idx]

        pr_sc = prog_sc[work_idx]
        pr_val = prog_valid[work_idx]
        pr_rel = prog_rel[work_idx]
        t_dist = align["target_distance"][work_idx]
        d_proj = align["projection_onto_direction"][work_idx]
        perp = align["perpendicular_deviation"][work_idx]
        st_proj = align["step_projection"][work_idx]

        rc_sc = rec_scores[work_idx]
        rc_val = rec_valid[work_idx]
        rep_pen = rep["repetition_penalties"][work_idx]
        artist_rep_cnt = rep["artist_repeat_counts"][work_idx]
        red_pen = div["redundancy_penalty"][work_idx]
        div_c = div["diversity_contribution"][work_idx]

        n_w = e_sub.size
        w_pr_base = 0.0 if (ablation_variant == "no_progression_target" or acoustic_only_fallback) else float(base_w.get("progression_target", 0.30))
        w_ac_base = float(base_w.get("current_acoustic", 0.25))
        w_tr_base = 0.0 if ablation_variant == "no_transition" else float(base_w.get("transition", 0.20))
        w_anc_base = 0.0 if (ablation_variant == "no_anchor" or acoustic_only_fallback) else float(base_w.get("anchor_compatibility", 0.15))
        w_rec_base = float(base_w.get("recent_context", 0.10))

        # Adaptive boost to acoustic+transition when in emotional fallback
        if acoustic_only_fallback:
            w_ac_base += 0.25
            w_tr_base += 0.15

        w_pr = np.where(pr_val & (w_pr_base > 0.0), w_pr_base * np.maximum(0.20, pr_rel), 0.0)
        w_ac = w_ac_base * np.maximum(0.25, ac_cov)
        w_tr = w_tr_base * np.maximum(0.25, tr_conf) if w_tr_base > 0.0 else np.zeros(n_w, dtype=np.float64)
        w_anc = np.where(an_val & (w_anc_base > 0.0), w_anc_base * np.maximum(0.20, an_rel), 0.0)
        w_rec = np.where(rc_val & (w_rec_base > 0.0), w_rec_base, 0.0)

        w_sum = np.maximum(1e-9, w_pr + w_ac + w_tr + w_anc + w_rec)
        ew_pr = w_pr / w_sum
        ew_ac = w_ac / w_sum
        ew_tr = w_tr / w_sum
        ew_anc = w_anc / w_sum
        ew_rec = w_rec / w_sum

        raw_blend = (
            ew_pr * np.nan_to_num(pr_sc, 0.0)
            + ew_ac * ac_sc
            + ew_tr * tr_sc
            + ew_anc * np.nan_to_num(an_sc, 0.0)
            + ew_rec * rc_sc
        )

        # Progression & boundary penalties (non-monotonic small deviations tolerated; large jumps/excesses damped)
        disp_pen_w = float(pen_cfg.get("excessive_displacement_penalty", 0.25))
        abrupt_pen_w = float(pen_cfg.get("abrupt_step_penalty", 0.22))
        perp_pen_w = float(pen_cfg.get("perpendicular_deviation_weight", 0.12))
        unc_dir_pen_w = float(pen_cfg.get("uncertain_direction_penalty", 0.12))
        low_cov_pen_w = float(pen_cfg.get("low_coverage_penalty", 0.15))

        excess_disp = np.maximum(0.0, np.nan_to_num(an_dist, 0.0) - max_cum_disp)
        pen_disp = np.where(an_val, disp_pen_w * np.minimum(1.0, excess_disp / 0.20), 0.0)

        step_excess = np.maximum(0.0, np.nan_to_num(st_dist, 0.0) - max_step * 0.70)
        pen_abrupt = np.where(em_val & (st_dist > max_step * 0.70), abrupt_pen_w * np.minimum(1.0, step_excess / 0.25), 0.0)

        if dir_spec.objective_type != "acoustic_exploration" and not acoustic_only_fallback:
            pen_perp = np.where(np.isfinite(perp), perp_pen_w * np.minimum(1.0, np.nan_to_num(perp, 0.0) / 0.45), 0.0)
            # Mild penalty only if candidate jumps sharply opposite to progression direction (>0.12 opposite)
            neg_move = np.maximum(0.0, -np.nan_to_num(st_proj, 0.0) - 0.08)
            pen_opp = np.where(np.isfinite(st_proj) & (neg_move > 0.0), 0.10 * np.minimum(1.0, neg_move / 0.25), 0.0)
            pen_unc = np.where(pr_val & (pr_rel < min_prog_rel), unc_dir_pen_w * (1.0 - pr_rel), 0.0)
        else:
            pen_perp = np.zeros(n_w, dtype=np.float64)
            pen_opp = np.zeros(n_w, dtype=np.float64)
            pen_unc = np.zeros(n_w, dtype=np.float64)

        pen_cov = np.where(ac_cov < 0.40, low_cov_pen_w * (1.0 - ac_cov / 0.40), 0.0)

        final_scores = np.clip(
            raw_blend - pen_disp - pen_abrupt - pen_perp - pen_opp - pen_unc - pen_cov - rep_pen - red_pen,
            0.0,
            1.0,
        )

        order = sorted(range(n_w), key=lambda i: (-float(final_scores[i]), r.track_ids[int(e_sub[i])]))[:top_k]

        candidates: list[ModeRecommendationCandidate] = []
        for rank_idx, pos in enumerate(order, start=1):
            c_idx = int(e_sub[pos])
            cand_em_sc = float(em_sc[pos]) if bool(em_val[pos]) else None
            cand_an_sc = float(an_sc[pos]) if bool(an_val[pos]) else None
            cand_pr_sc = float(pr_sc[pos]) if bool(pr_val[pos]) else None
            cand_rc_sc = float(rc_sc[pos]) if bool(rc_val[pos]) else None
            cand_an_dist = float(an_dist[pos]) if bool(an_val[pos]) else None
            cand_st_dist = float(st_dist[pos]) if np.isfinite(st_dist[pos]) else None
            cand_t_dist = float(t_dist[pos]) if np.isfinite(t_dist[pos]) else None
            cand_d_proj = float(d_proj[pos]) if np.isfinite(d_proj[pos]) else None
            low_em_item = (bool(pr_val[pos] and pr_rel[pos] < min_prog_rel)) or acoustic_only_fallback

            codes, expl_text = build_mode_explanation(
                mode="deeper",
                progression_direction=dir_spec.name,
                acoustic_score=float(ac_sc[pos]),
                emotional_score=cand_em_sc,
                anchor_score=cand_an_sc,
                anchor_distance=cand_an_dist,
                preferred_anchor_radius=max_cum_disp,
                progression_target_score=cand_pr_sc,
                direction_projection=cand_d_proj,
                transition_score=float(tr_sc[pos]),
                boundary_provenance="true_boundary_pair" if bool(tr_tb[pos]) else "excerpt_boundary_pair",
                recent_context_score=cand_rc_sc,
                diversity_contribution=float(div_c[pos]),
                artist_repeated=bool(artist_rep_cnt[pos] > 0),
                drift_restoration_active=False,
                is_saturated=target_model.is_saturated,
                low_emotion_reliability=low_em_item,
                acoustic_fallback_used=acoustic_only_fallback,
            )

            eff_w_dict = {
                "progression_target": round(float(ew_pr[pos]), 5),
                "current_acoustic": round(float(ew_ac[pos]), 5),
                "transition": round(float(ew_tr[pos]), 5),
                "anchor_compatibility": round(float(ew_anc[pos]), 5),
                "recent_context": round(float(ew_rec[pos]), 5),
            }
            candidates.append(
                self._build_candidate_model(
                    idx=c_idx,
                    rank=rank_idx,
                    mode_score=float(final_scores[pos]),
                    acoustic_score=float(ac_sc[pos]),
                    emotional_score=cand_em_sc,
                    anchor_score=cand_an_sc,
                    prog_target_score=cand_pr_sc,
                    transition_score=float(tr_sc[pos]),
                    recent_score=cand_rc_sc,
                    eff_weights=eff_w_dict,
                    rep_penalty=float(rep_pen[pos] + red_pen[pos]),
                    div_contrib=float(div_c[pos]),
                    coverage=float(ac_cov[pos]),
                    boundary_is_true=bool(tr_tb[pos]),
                    anchor_dist=cand_an_dist,
                    step_dist=cand_st_dist,
                    target_dist=cand_t_dist,
                    dir_proj=cand_d_proj,
                    codes=codes,
                    explanation_text=expl_text,
                )
            )

        fb = assess_mode_fallback(
            requested_top_k=top_k,
            returned_count=len(candidates),
            emotion_available=anchor_em_ok and cur_v is not None,
            emotional_reliability_ok=anchor_rel_ok and cur_rel_ok,
            acoustic_only_fallback=acoustic_only_fallback,
        )
        if acoustic_only_fallback:
            prog_status = "limited_low_confidence_acoustic_fallback"
        elif dir_spec.objective_type == "acoustic_exploration":
            prog_status = "acoustic_exploration"
        elif target_model.is_saturated:
            prog_status = "saturated_at_boundary"
        else:
            prog_status = "progressing"

        return {
            "candidates": candidates,
            "eligible_count": int(e_sub.size),
            "excluded_count": excluded_cnt,
            "progression_target": target_model,
            "progression_status": prog_status,
            "fallback": fb,
            "threshold_configuration": {
                "direction": dir_spec.name,
                "strength": strength,
                "max_cumulative_displacement": max_cum_disp,
                "candidate_displacement_tolerance": cand_disp_tol,
                "max_step_distance": max_step,
                "candidate_step_tolerance": cand_step_tol,
                "min_musical_compatibility": min_music_compat,
                "target_decay_sigma": target_sigma,
            },
        }
