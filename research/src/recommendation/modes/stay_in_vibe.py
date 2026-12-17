from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.mode_contracts import (
    ModeRecommendationCandidate,
    SessionStateModel,
)
from src.recommendation.mode_explanations import build_mode_explanation
from src.recommendation.modes.base import BaseVibeMode
from src.recommendation.progression.drift_controller import (
    DriftDiagnostics,
    assess_drift_and_adjust_weights,
)
from src.recommendation.sequencing.fallback import FallbackAssessment, assess_mode_fallback


class StayInTheVibeMode(BaseVibeMode):
    """
    Stay in the Vibe recommendation policy:
      - Preserves original VibeAnchor emotional region (soft preferred radius 0.25, hard cap 0.40)
      - Maintains consecutive transition continuity (preferred step 0.20, hard cap 0.35)
      - Applies reliability-aware tolerance margins & confidence renormalization
      - Actively pulls back cumulative sequence drift without abrupt jumps
      - Enforces artist diversity & consecutive recording-group exclusion
    """

    def rank_candidates(
        self,
        *,
        state: SessionStateModel,
        top_k: int = 10,
        extra_excluded_ids: list[str] | None = None,
        allowed_splits: list[str] | None = None,
        dataset_filter: list[str] | None = None,
        allowed_recording_ids: list[str] | None = None,
        emotion_source: str = "predicted",
        ablation_variant: str = "default",
        custom_component_weights: dict[str, float] | None = None,
        acoustic_group_weights_override: dict[str, float] | None = None,
    ) -> dict[str, Any]:
        # Guard: dynamic valence must NEVER enter active ranking
        if bool((self.prog_cfg.get("confidence_guards") or {}).get("allow_dynamic_valence", False)):
            raise RuntimeError("Scientific integrity violation: dynamic valence cannot be enabled for active ranking.")

        r = self.repo
        cur_idx = r.id_to_idx[state.current_recording_id]
        anchor_idx = r.id_to_idx[state.original_anchor.seed_recording_id]

        stay_cfg = dict(self.modes_cfg.get("stay_in_vibe") or {})
        base_w = dict(custom_component_weights or stay_cfg.get("weights") or {})
        thresh_cfg = dict(stay_cfg.get("thresholds") or {})
        drift_cfg = dict(stay_cfg.get("drift_control") or {})
        pen_cfg = dict(stay_cfg.get("penalties") or {})

        pref_anchor = float(thresh_cfg.get("preferred_anchor_distance", 0.25))
        max_anchor = float(thresh_cfg.get("max_anchor_distance", 0.40))
        pref_step = float(thresh_cfg.get("preferred_step_distance", 0.20))
        max_step = float(thresh_cfg.get("max_step_distance", 0.35))
        unc_scale = float(thresh_cfg.get("uncertainty_tolerance_scale", 0.25))
        min_cov = float(pen_cfg.get("min_evidence_coverage", 0.40))

        # Current emotional coordinates
        if emotion_source == "oracle_human":
            cur_v = float(r.human_valence[cur_idx]) if r.has_human_emotion[cur_idx] else None
            cur_a = float(r.human_arousal[cur_idx]) if r.has_human_emotion[cur_idx] else None
            cur_rel_ok = cur_v is not None
        else:
            cur_v = float(r.pred_valence[cur_idx]) if r.has_pred_emotion[cur_idx] else None
            cur_a = float(r.pred_arousal[cur_idx]) if r.has_pred_emotion[cur_idx] else None
            cur_rel_ok = (cur_v is not None) and (r.reliability_tiers[cur_idx] != "low")

        # Drift assessment (optionally bypassed for ablation testing)
        if ablation_variant == "no_drift_control":
            drift_diag = DriftDiagnostics(
                current_anchor_emotional_distance=None,
                recent_mean_anchor_distance=None,
                current_acoustic_drift_from_anchor=None,
                drift_regime="ablation_disabled",
                effective_anchor_weight=float(base_w.get("anchor_emotion", 0.30)),
                effective_current_emotion_weight=float(base_w.get("current_emotion", 0.20)),
                anchor_weight_boost_applied=0.0,
                drift_restoration_active=False,
            )
        else:
            drift_diag = assess_drift_and_adjust_weights(
                anchor_v=state.original_anchor.predicted_valence,
                anchor_a=state.original_anchor.predicted_arousal,
                current_v=cur_v,
                current_a=cur_a,
                recent_emotional_centroid=state.recent_emotional_centroid,
                anchor_pca=r.pca_matrix[anchor_idx],
                current_pca=r.pca_matrix[cur_idx],
                base_weights=base_w,
                drift_cfg=drift_cfg,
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
                emotion_available=cur_rel_ok,
                emotional_reliability_ok=cur_rel_ok,
                acoustic_only_fallback=not cur_rel_ok,
            )
            return {
                "candidates": [],
                "eligible_count": 0,
                "excluded_count": excluded_cnt,
                "drift_diagnostics": drift_diag.__dict__,
                "fallback": fb,
                "threshold_configuration": thresh_cfg,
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

        # Compute uncertainty-aware tolerance so we do not cut regions narrower than prediction error
        anchor_unc = 0.0
        if state.original_anchor.emotional_uncertainty_valence is not None:
            anchor_unc = float(
                0.5
                * (
                    state.original_anchor.emotional_uncertainty_valence
                    + (state.original_anchor.emotional_uncertainty_arousal or 0.0)
                )
            )
        tol_margin = min(0.08, unc_scale * min(0.32, anchor_unc)) if emotion_source != "oracle_human" else 0.0
        hard_anchor_limit = max_anchor + tol_margin
        hard_step_limit = max_step + tol_margin

        # Check emotional availability on anchor & current
        anchor_em_ok = state.original_anchor.predicted_valence is not None and state.original_anchor.predicted_arousal is not None
        anchor_em_reliable = anchor_em_ok and (state.original_anchor.reliability_tier != "low")
        acoustic_only_fallback = (not anchor_em_ok) or (ablation_variant == "acoustic_only")

        # Region & group gates (unweighted Euclidean V/A distances matching drift_controller & mode_metrics)
        # 1) Never pick consecutive track from same recording group
        valid_mask = ~rep["consecutive_same_group"]
        cand_v_arr = r.human_valence[eligible] if emotion_source == "oracle_human" else r.pred_valence[eligible]
        cand_a_arr = r.human_arousal[eligible] if emotion_source == "oracle_human" else r.pred_arousal[eligible]
        cand_em_mask = r.has_human_emotion[eligible] if emotion_source == "oracle_human" else r.has_pred_emotion[eligible]
        av_f = state.original_anchor.predicted_valence
        aa_f = state.original_anchor.predicted_arousal
        if av_f is not None and aa_f is not None and np.isfinite(av_f) and np.isfinite(aa_f):
            anc_dist = np.where(
                cand_em_mask,
                np.hypot(np.nan_to_num(cand_v_arr, 0.0) - float(av_f), np.nan_to_num(cand_a_arr, 0.0) - float(aa_f)),
                np.nan,
            )
        else:
            anc_dist = np.full(eligible.size, np.nan, dtype=np.float64)
        if cur_v is not None and cur_a is not None and np.isfinite(cur_v) and np.isfinite(cur_a):
            step_dist = np.where(
                cand_em_mask,
                np.hypot(np.nan_to_num(cand_v_arr, 0.0) - float(cur_v), np.nan_to_num(cand_a_arr, 0.0) - float(cur_a)),
                np.nan,
            )
        else:
            step_dist = np.full(eligible.size, np.nan, dtype=np.float64)

        if ablation_variant != "no_anchor" and not acoustic_only_fallback and anchor_em_reliable:
            anc_ok_mask = (~anc["anchor_valid"]) | (anc_dist <= hard_anchor_limit)
            step_ok_mask = (~vec["emotional_valid"]) | (step_dist <= hard_step_limit)
            # Only apply hard emotion cutoffs to candidates with reliable predictions; unreliable ones get damped
            cand_rel_em = anc["anchor_reliability"] >= 0.50
            hard_gate = (~cand_rel_em) | (anc_ok_mask & step_ok_mask)
            valid_mask = valid_mask & hard_gate

        work_idx = np.where(valid_mask)[0]
        if work_idx.size == 0:
            # Explicit insufficient-coverage result rather than silently expanding boundary indefinitely
            fb = assess_mode_fallback(
                requested_top_k=top_k,
                returned_count=0,
                emotion_available=anchor_em_ok,
                emotional_reliability_ok=anchor_em_reliable and cur_rel_ok,
                acoustic_only_fallback=acoustic_only_fallback,
            )
            return {
                "candidates": [],
                "eligible_count": int(eligible.size),
                "excluded_count": excluded_cnt,
                "drift_diagnostics": drift_diag.__dict__,
                "fallback": fb,
                "threshold_configuration": {
                    **thresh_cfg,
                    "effective_max_anchor_distance": round(hard_anchor_limit, 4),
                    "effective_max_step_distance": round(hard_step_limit, 4),
                },
            }

        # Slice arrays down to boundary-gated subset
        e_sub = eligible[work_idx]
        ac_sc = vec["acoustic_scores"][work_idx]
        ac_cov = vec["acoustic_coverage"][work_idx]
        em_sc = vec["emotional_scores"][work_idx]
        em_val = vec["emotional_valid"][work_idx]
        em_rel = vec["emotional_reliability"][work_idx]
        st_dist = step_dist[work_idx]
        tr_sc = vec["transition_scores"][work_idx]
        tr_conf = vec["transition_confidence"][work_idx]
        tr_tb = vec["boundary_is_true_pair"][work_idx]

        an_sc = anc["anchor_scores"][work_idx]
        an_val = anc["anchor_valid"][work_idx]
        an_dist = anc_dist[work_idx]
        an_rel = anc["anchor_reliability"][work_idx]

        rc_sc = rec_scores[work_idx]
        rc_val = rec_valid[work_idx]
        rep_pen = rep["repetition_penalties"][work_idx]
        artist_rep_cnt = rep["artist_repeat_counts"][work_idx]
        red_pen = div["redundancy_penalty"][work_idx]
        div_c = div["diversity_contribution"][work_idx]

        # Base mode weights with dynamic drift restoration
        w_anc_base = 0.0 if ablation_variant == "no_anchor" else drift_diag.effective_anchor_weight
        w_ac_base = float(base_w.get("current_acoustic", 0.25))
        w_cur_em_base = drift_diag.effective_current_emotion_weight
        w_tr_base = 0.0 if ablation_variant == "no_transition" else float(base_w.get("transition", 0.15))
        w_rec_base = float(base_w.get("recent_context", 0.10))

        if acoustic_only_fallback:
            w_anc_base = 0.0
            w_cur_em_base = 0.0

        n_w = e_sub.size
        w_anc = np.where(an_val & (w_anc_base > 0.0), w_anc_base * np.maximum(0.20, an_rel), 0.0)
        w_ac = w_ac_base * np.maximum(0.25, ac_cov)
        w_cur_em = np.where(em_val & (w_cur_em_base > 0.0), w_cur_em_base * np.maximum(0.20, em_rel), 0.0)
        w_tr = w_tr_base * np.maximum(0.25, tr_conf) if w_tr_base > 0.0 else np.zeros(n_w, dtype=np.float64)
        w_rec = np.where(rc_val & (w_rec_base > 0.0), w_rec_base, 0.0)

        w_sum = np.maximum(1e-9, w_anc + w_ac + w_cur_em + w_tr + w_rec)
        ew_anc = w_anc / w_sum
        ew_ac = w_ac / w_sum
        ew_cur = w_cur_em / w_sum
        ew_tr = w_tr / w_sum
        ew_rec = w_rec / w_sum

        raw_blend = (
            ew_anc * np.nan_to_num(an_sc, 0.0)
            + ew_ac * ac_sc
            + ew_cur * np.nan_to_num(em_sc, 0.0)
            + ew_tr * tr_sc
            + ew_rec * rc_sc
        )

        # Soft boundary & drift penalties
        soft_anc_max = float(pen_cfg.get("soft_anchor_penalty_max", 0.25))
        soft_step_max = float(pen_cfg.get("soft_step_penalty_max", 0.20))
        low_cov_pen = float(pen_cfg.get("low_coverage_penalty", 0.15))
        low_em_pen = float(pen_cfg.get("low_emotion_reliability_penalty", 0.10))

        # Soft penalty inside [pref_anchor, hard_anchor_limit]
        anc_excess = np.maximum(0.0, np.nan_to_num(an_dist, 0.0) - pref_anchor)
        anc_span = max(1e-6, hard_anchor_limit - pref_anchor)
        soft_anc_pen = np.where(
            an_val & (an_dist > pref_anchor) & (ablation_variant != "no_anchor"),
            soft_anc_max * np.minimum(1.0, anc_excess / anc_span),
            0.0,
        )

        # Extra drift penalty if drift restoration is active and candidate moves *farther* than current from anchor
        drift_away_pen = np.zeros(n_w, dtype=np.float64)
        if drift_diag.drift_restoration_active and drift_diag.current_anchor_emotional_distance is not None:
            away_pen_w = float(drift_cfg.get("away_from_anchor_penalty", 0.18))
            away_excess = np.maximum(0.0, np.nan_to_num(an_dist, 0.0) - drift_diag.current_anchor_emotional_distance)
            drift_away_pen = np.where(an_val, away_pen_w * np.minimum(1.0, away_excess / 0.20), 0.0)

        step_excess = np.maximum(0.0, np.nan_to_num(st_dist, 0.0) - pref_step)
        step_span = max(1e-6, hard_step_limit - pref_step)
        soft_step_pen = np.where(em_val & (st_dist > pref_step), soft_step_max * np.minimum(1.0, step_excess / step_span), 0.0)

        # Acoustic drift penalty relative to anchor PCA cosine drift
        ac_drift_w = 0.0 if ablation_variant == "no_drift_control" else float(drift_cfg.get("acoustic_drift_penalty_weight", 0.08))
        if ac_drift_w > 0.0:
            anc_pca = r.pca_matrix[anchor_idx]
            anc_norm = float(np.linalg.norm(anc_pca))
            cand_p = r.pca_matrix[e_sub]
            denom_p = anc_norm * self._pca_norms[e_sub]
            cos_p = np.where(denom_p > 1e-12, (cand_p @ anc_pca) / np.maximum(denom_p, 1e-12), 0.0)
            ac_drift_pen = ac_drift_w * np.maximum(0.0, (1.0 - cos_p) * 0.5 - 0.15)
        else:
            ac_drift_pen = np.zeros(n_w, dtype=np.float64)

        cov_pen = np.where(ac_cov < min_cov, low_cov_pen * (1.0 - ac_cov / max(1e-6, min_cov)), 0.0)
        rel_pen = np.where(em_val & (an_rel < 0.70), low_em_pen * (1.0 - an_rel), 0.0)

        final_scores = np.clip(
            raw_blend - soft_anc_pen - drift_away_pen - soft_step_pen - ac_drift_pen - cov_pen - rel_pen - rep_pen - red_pen,
            0.0,
            1.0,
        )

        # Deterministic sort: primary descending score, secondary ascending track_id
        order = sorted(range(n_w), key=lambda i: (-float(final_scores[i]), r.track_ids[int(e_sub[i])]))[:top_k]

        candidates: list[ModeRecommendationCandidate] = []
        any_low_em_rel = (not anchor_em_reliable) or (not cur_rel_ok)
        for rank_idx, pos in enumerate(order, start=1):
            c_idx = int(e_sub[pos])
            cand_an_dist = float(an_dist[pos]) if bool(an_val[pos]) else None
            cand_st_dist = float(st_dist[pos]) if bool(em_val[pos]) else None
            cand_em_sc = float(em_sc[pos]) if bool(em_val[pos]) else None
            cand_an_sc = float(an_sc[pos]) if bool(an_val[pos]) else None
            cand_rc_sc = float(rc_sc[pos]) if bool(rc_val[pos]) else None
            low_em_item = bool(an_val[pos] and an_rel[pos] < 0.70) or any_low_em_rel

            codes, expl_text = build_mode_explanation(
                mode="stay",
                progression_direction=None,
                acoustic_score=float(ac_sc[pos]),
                emotional_score=cand_em_sc,
                anchor_score=cand_an_sc,
                anchor_distance=cand_an_dist,
                preferred_anchor_radius=pref_anchor,
                progression_target_score=None,
                direction_projection=None,
                transition_score=float(tr_sc[pos]),
                boundary_provenance="true_boundary_pair" if bool(tr_tb[pos]) else "excerpt_boundary_pair",
                recent_context_score=cand_rc_sc,
                diversity_contribution=float(div_c[pos]),
                artist_repeated=bool(artist_rep_cnt[pos] > 0),
                drift_restoration_active=drift_diag.drift_restoration_active,
                is_saturated=False,
                low_emotion_reliability=low_em_item,
                acoustic_fallback_used=acoustic_only_fallback,
            )

            eff_w_dict = {
                "anchor_emotion": round(float(ew_anc[pos]), 5),
                "current_acoustic": round(float(ew_ac[pos]), 5),
                "current_emotion": round(float(ew_cur[pos]), 5),
                "transition": round(float(ew_tr[pos]), 5),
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
                    prog_target_score=None,
                    transition_score=float(tr_sc[pos]),
                    recent_score=cand_rc_sc,
                    eff_weights=eff_w_dict,
                    rep_penalty=float(rep_pen[pos] + red_pen[pos]),
                    div_contrib=float(div_c[pos]),
                    coverage=float(ac_cov[pos]),
                    boundary_is_true=bool(tr_tb[pos]),
                    anchor_dist=cand_an_dist,
                    step_dist=cand_st_dist,
                    target_dist=None,
                    dir_proj=None,
                    codes=codes,
                    explanation_text=expl_text,
                )
            )

        fb: FallbackAssessment = assess_mode_fallback(
            requested_top_k=top_k,
            returned_count=len(candidates),
            emotion_available=anchor_em_ok,
            emotional_reliability_ok=anchor_em_reliable and cur_rel_ok,
            acoustic_only_fallback=acoustic_only_fallback,
        )
        return {
            "candidates": candidates,
            "eligible_count": int(e_sub.size),
            "excluded_count": excluded_cnt,
            "drift_diagnostics": drift_diag.__dict__,
            "fallback": fb,
            "threshold_configuration": {
                **thresh_cfg,
                "effective_max_anchor_distance": round(hard_anchor_limit, 4),
                "effective_max_step_distance": round(hard_step_limit, 4),
            },
        }
