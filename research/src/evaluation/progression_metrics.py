from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.context.recent_history import normalize_artist_tokens
from src.recommendation.feature_repository import FeatureRepository


def compute_sequence_deeper_metrics(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    step_dicts: list[dict[str, Any]],
    expected_horizon: int,
    dir_v_unit: float,
    dir_a_unit: float,
    max_cum_disp: float = 0.45,
    max_step_dist: float = 0.35,
    cand_disp_tol: float = 0.08,
    cand_step_tol: float = 0.06,
) -> dict[str, Any]:
    """
    Compute computational progression diagnostics for Go Deeper sequences.
    Explicitly separates:
      - target_cap_violation_count (target T_next > max_cum_disp from anchor)
      - candidate_tolerance_band_count (permitted buffer [max_cum_disp, max_cum_disp + cand_disp_tol])
      - hard_boundary_violation_count / boundary_violation_count (strictly exceeding cap+tol or step+tol)
    """
    if not step_dicts:
        return {
            "step_count": 0,
            "completion_rate": 0.0,
            "mean_target_error": None,
            "final_target_error": None,
            "directional_alignment_rate": None,
            "final_direction_projection": None,
            "max_consecutive_displacement": None,
            "cumulative_anchor_displacement": None,
            "target_cap_violation_count": 0,
            "candidate_tolerance_band_count": 0,
            "hard_boundary_violation_count": 0,
            "boundary_violation_count": 0,
            "boundary_violation_step_rate": 0.0,
            "saturation_occurred": False,
            "mean_acoustic_compat": None,
            "mean_transition_compat": None,
            "uncertainty_fallback_rate": 1.0,
            "unique_artist_count": 0,
        }

    av = float(repo.pred_valence[seed_idx]) if repo.has_pred_emotion[seed_idx] else None
    aa = float(repo.pred_arousal[seed_idx]) if repo.has_pred_emotion[seed_idx] else None
    has_dir = (dir_v_unit * dir_v_unit + dir_a_unit * dir_a_unit) > 1e-9

    target_errs: list[float] = []
    step_dists: list[float] = []
    anchor_disps: list[float] = []
    dir_projs: list[float] = []
    ac_scores: list[float] = []
    tr_scores: list[float] = []
    aligned_hits = 0
    target_cap_viols = 0
    tol_band_hits = 0
    boundary_viols = 0
    fallback_hits = 0
    artists: set[str] = set()
    prev_idx = seed_idx
    prev_tv = None
    prev_ta = None
    saturated = False

    for st in step_dicts:
        cid = str(st["recording_id"])
        c_idx = repo.id_to_idx[cid]
        ac_scores.append(float(st.get("acoustic_compatibility", 0.0)))
        tr_scores.append(float(st.get("transition_compatibility", 0.0)))
        artists.update(normalize_artist_tokens((repo.metadata_by_id.get(cid) or {}).get("artists")))

        fb_lvl = str(st.get("fallback_level", "LEVEL_1_PREFERRED"))
        if fb_lvl in ("LEVEL_3_ACOUSTIC_CONTINUITY", "LEVEL_4_LIMITED_CANDIDATES"):
            fallback_hits += 1

        tv = st.get("target_valence")
        ta = st.get("target_arousal")
        if prev_tv is not None and tv is not None and np.hypot(float(tv) - float(prev_tv), float(ta) - float(prev_ta)) < 1e-4:
            saturated = True
        if av is not None and aa is not None and tv is not None and ta is not None:
            t_disp = float(np.hypot(float(tv) - av, float(ta) - aa))
            if t_disp > max_cum_disp + 1e-4:
                target_cap_viols += 1
        prev_tv, prev_ta = tv, ta

        if repo.has_pred_emotion[c_idx]:
            cv = float(repo.pred_valence[c_idx])
            ca = float(repo.pred_arousal[c_idx])
            if tv is not None and ta is not None:
                err = float(np.hypot(cv - float(tv), ca - float(ta)))
                target_errs.append(err)
            if av is not None and aa is not None:
                disp = float(np.hypot(cv - av, ca - aa))
                anchor_disps.append(disp)
                if max_cum_disp < disp <= max_cum_disp + cand_disp_tol:
                    tol_band_hits += 1
                if disp > max_cum_disp + cand_disp_tol:
                    boundary_viols += 1
                if has_dir:
                    proj = float((cv - av) * dir_v_unit + (ca - aa) * dir_a_unit)
                    dir_projs.append(proj)
                    if proj > 0.0:
                        aligned_hits += 1
            if repo.has_pred_emotion[prev_idx]:
                sd = float(np.hypot(cv - float(repo.pred_valence[prev_idx]), ca - float(repo.pred_arousal[prev_idx])))
                step_dists.append(sd)
                if sd > max_step_dist + cand_step_tol:
                    boundary_viols += 1
        prev_idx = c_idx

    n = len(step_dicts)
    return {
        "step_count": n,
        "completion_rate": round(n / max(1, expected_horizon), 5),
        "mean_target_error": round(float(np.mean(target_errs)), 5) if target_errs else None,
        "final_target_error": round(float(target_errs[-1]), 5) if target_errs else None,
        "directional_alignment_rate": round(aligned_hits / n, 5) if (has_dir and dir_projs) else None,
        "final_direction_projection": round(float(dir_projs[-1]), 5) if dir_projs else None,
        "max_consecutive_displacement": round(float(np.max(step_dists)), 5) if step_dists else None,
        "cumulative_anchor_displacement": round(float(anchor_disps[-1]), 5) if anchor_disps else None,
        "target_cap_violation_count": target_cap_viols,
        "candidate_tolerance_band_count": tol_band_hits,
        "hard_boundary_violation_count": boundary_viols,
        "boundary_violation_count": boundary_viols,
        "boundary_violation_step_rate": round(boundary_viols / n, 5),
        "saturation_occurred": saturated,
        "mean_acoustic_compat": round(float(np.mean(ac_scores)), 5),
        "mean_transition_compat": round(float(np.mean(tr_scores)), 5),
        "uncertainty_fallback_rate": round(fallback_hits / n, 5),
        "unique_artist_count": len(artists),
    }
