from __future__ import annotations

from typing import Any

import numpy as np

from src.recommendation.context.recent_history import normalize_artist_tokens
from src.recommendation.feature_repository import FeatureRepository


def bootstrap_mean_ci(
    values: list[float],
    *,
    n_boot: int = 500,
    seed: int = 42,
) -> dict[str, Any]:
    clean = [float(v) for v in values if v is not None and np.isfinite(v)]
    if not clean:
        return {"n": 0, "mean": None, "ci_low": None, "ci_high": None}
    arr = np.asarray(clean, dtype=np.float64)
    mean_v = float(np.mean(arr))
    if arr.size == 1:
        return {"n": 1, "mean": round(mean_v, 5), "ci_low": round(mean_v, 5), "ci_high": round(mean_v, 5)}
    rng = np.random.default_rng(seed)
    boots = np.empty(n_boot, dtype=np.float64)
    for b in range(n_boot):
        samp = rng.choice(arr, size=arr.size, replace=True)
        boots[b] = float(np.mean(samp))
    return {
        "n": int(arr.size),
        "mean": round(mean_v, 5),
        "ci_low": round(float(np.quantile(boots, 0.025)), 5),
        "ci_high": round(float(np.quantile(boots, 0.975)), 5),
    }


def summarize_seed_level_metrics(
    per_seed_records: list[dict[str, Any]],
    metric_keys: list[str],
    *,
    n_boot: int = 500,
    seed: int = 42,
) -> dict[str, Any]:
    summary: dict[str, Any] = {"seed_count": len(per_seed_records)}
    for idx, key in enumerate(metric_keys):
        vals = [rec[key] for rec in per_seed_records if rec.get(key) is not None]
        summary[key] = bootstrap_mean_ci(vals, n_boot=n_boot, seed=seed + idx)
    return summary


def compute_sequence_stay_metrics(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    step_dicts: list[dict[str, Any]],
    max_anchor_radius: float = 0.40,
) -> dict[str, Any]:
    """
    Compute Stay in the Vibe sequence metrics from recording-grouped simulated steps.
    Uses predicted emotions consistently for realistic evaluation; never mutates repo.
    """
    if not step_dicts:
        return {
            "step_count": 0,
            "mean_anchor_dist": None,
            "max_anchor_dist": None,
            "final_anchor_dist": None,
            "cumulative_drift": None,
            "mean_step_dist": None,
            "mean_acoustic_compat": None,
            "mean_transition_compat": None,
            "target_region_violation_rate": None,
            "duplicate_recording_rate": 0.0,
            "unique_artist_count": 0,
            "artist_repeat_count": 0,
            "fallback_rate": 1.0,
            "deam_share": 0.0,
            "fma_share": 0.0,
        }

    av = float(repo.pred_valence[seed_idx]) if repo.has_pred_emotion[seed_idx] else None
    aa = float(repo.pred_arousal[seed_idx]) if repo.has_pred_emotion[seed_idx] else None

    anchor_dists: list[float] = []
    step_dists: list[float] = []
    ac_scores: list[float] = []
    tr_scores: list[float] = []
    fallback_hits = 0
    ids: list[str] = []
    prev_idx = seed_idx
    seen_artists: set[str] = set(normalize_artist_tokens((repo.metadata_by_id.get(repo.track_ids[seed_idx]) or {}).get("artists")))
    artist_repeats = 0
    all_artists: set[str] = set(seen_artists)
    ds_counts = {"deam": 0, "fma_small": 0}

    for st in step_dicts:
        cid = str(st["recording_id"])
        ids.append(cid)
        c_idx = repo.id_to_idx[cid]
        ds = repo.dataset_ids[c_idx]
        if ds in ds_counts:
            ds_counts[ds] += 1

        ac_scores.append(float(st.get("acoustic_compatibility", 0.0)))
        tr_scores.append(float(st.get("transition_compatibility", 0.0)))
        if str(st.get("fallback_level", "LEVEL_1_PREFERRED")) != "LEVEL_1_PREFERRED":
            fallback_hits += 1

        if av is not None and aa is not None and repo.has_pred_emotion[c_idx]:
            ad = float(np.hypot(float(repo.pred_valence[c_idx]) - av, float(repo.pred_arousal[c_idx]) - aa))
            anchor_dists.append(ad)
        if repo.has_pred_emotion[prev_idx] and repo.has_pred_emotion[c_idx]:
            sd = float(
                np.hypot(
                    float(repo.pred_valence[c_idx]) - float(repo.pred_valence[prev_idx]),
                    float(repo.pred_arousal[c_idx]) - float(repo.pred_arousal[prev_idx]),
                )
            )
            step_dists.append(sd)

        c_artists = normalize_artist_tokens((repo.metadata_by_id.get(cid) or {}).get("artists"))
        for art in c_artists:
            if art in seen_artists:
                artist_repeats += 1
            seen_artists.add(art)
            all_artists.add(art)
        prev_idx = c_idx

    n = len(step_dicts)
    dup_rate = 1.0 - (len(set(ids)) / n)
    viol_rate = (sum(1 for d in anchor_dists if d > max_anchor_radius) / len(anchor_dists)) if anchor_dists else None

    return {
        "step_count": n,
        "mean_anchor_dist": round(float(np.mean(anchor_dists)), 5) if anchor_dists else None,
        "max_anchor_dist": round(float(np.max(anchor_dists)), 5) if anchor_dists else None,
        "final_anchor_dist": round(float(anchor_dists[-1]), 5) if anchor_dists else None,
        "cumulative_drift": round(float(anchor_dists[-1] - anchor_dists[0]), 5) if len(anchor_dists) >= 2 else 0.0,
        "mean_step_dist": round(float(np.mean(step_dists)), 5) if step_dists else None,
        "mean_acoustic_compat": round(float(np.mean(ac_scores)), 5),
        "mean_transition_compat": round(float(np.mean(tr_scores)), 5),
        "target_region_violation_rate": round(float(viol_rate), 5) if viol_rate is not None else None,
        "duplicate_recording_rate": round(float(dup_rate), 5),
        "unique_artist_count": len(all_artists),
        "artist_repeat_count": artist_repeats,
        "fallback_rate": round(fallback_hits / n, 5),
        "deam_share": round(ds_counts["deam"] / n, 5),
        "fma_share": round(ds_counts["fma_small"] / n, 5),
    }


def compute_deam_human_proxy_sequence_metrics(
    *,
    repo: FeatureRepository,
    seed_idx: int,
    step_ids: list[str],
) -> dict[str, Any]:
    """
    Annotation-based proxy ONLY on DEAM seeds and DEAM candidates with verified human labels.
    Never treats FMA unlabeled tracks as having human labels.
    """
    if not repo.has_human_emotion[seed_idx]:
        return {"human_anchor_available": False, "human_deam_step_count": 0, "human_mean_anchor_dist": None}
    hv0 = float(repo.human_valence[seed_idx])
    ha0 = float(repo.human_arousal[seed_idx])
    dists: list[float] = []
    for cid in step_ids:
        idx = repo.id_to_idx[cid]
        if repo.has_human_emotion[idx]:
            dists.append(float(np.hypot(float(repo.human_valence[idx]) - hv0, float(repo.human_arousal[idx]) - ha0)))
    return {
        "human_anchor_available": True,
        "human_deam_step_count": len(dists),
        "human_mean_anchor_dist": round(float(np.mean(dists)), 5) if dists else None,
        "human_max_anchor_dist": round(float(np.max(dists)), 5) if dists else None,
    }
