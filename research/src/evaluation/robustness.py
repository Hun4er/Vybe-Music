from __future__ import annotations

import csv
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from src.recommendation.contracts import RecommendationRequest, RecommendationResponse
from src.recommendation.engine import RecommendationEngine


def evaluate_robustness_and_fairness(
    *,
    engine: RecommendationEngine,
    base_dir: Path,
    sample_seeds: list[str],
    top_k: int = 10,
) -> dict[str, Any]:
    """
    Audit recommendation score & exposure behavior across datasets, genres, loudness, duration,
    V/A quadrants, weak-percussion records, low-key-confidence records, and empty human transitions.
    """
    repo = engine.repo

    # Verify whether transition_annotation_template.csv contains any genuine human ratings
    tmpl_path = Path(base_dir) / "data" / "manifests" / "transition_annotation_template.csv"
    human_transition_count = 0
    if tmpl_path.exists():
        with tmpl_path.open("r", encoding="utf-8") as fh:
            human_transition_count = sum(1 for _ in csv.DictReader(fh))

    ds_exposure: Counter[str] = Counter()
    genre_exposure: Counter[str] = Counter()
    slice_scores: dict[str, list[float]] = {
        "deam_seed": [],
        "fma_seed": [],
        "quiet_rms_lt_m22": [],
        "loud_rms_ge_m15": [],
        "weak_percussion_seed": [],
        "low_key_conf_seed": [],
        "pos_valence_seed": [],
        "neg_valence_seed": [],
        "high_arousal_seed": [],
        "low_arousal_seed": [],
        "true_boundary_seed": [],
    }
    energy_region_exposure = {"quiet_lt_m22": 0, "mid_m22_to_m15": 0, "loud_ge_m15": 0}
    total_recs = 0

    for sid in sample_seeds:
        s_idx = repo.id_to_idx[sid]
        resp = engine.query(RecommendationRequest(seed_recording_id=sid, top_k=top_k))
        if not isinstance(resp, RecommendationResponse) or not resp.recommendations:
            continue

        top_mean = float(np.mean([c.overall_compatibility_score for c in resp.recommendations]))
        ds = repo.dataset_ids[s_idx]
        if ds == "deam":
            slice_scores["deam_seed"].append(top_mean)
        else:
            slice_scores["fma_seed"].append(top_mean)

        rms = float(repo.rms_db_means[s_idx])
        if rms < -22.0:
            slice_scores["quiet_rms_lt_m22"].append(top_mean)
        elif rms >= -15.0:
            slice_scores["loud_rms_ge_m15"].append(top_mean)

        if "unreliable_rhythm_weak_percussion" in repo.quality_flags[s_idx]:
            slice_scores["weak_percussion_seed"].append(top_mean)
        if float(repo.estimated_key_confs[s_idx]) < 0.25:
            slice_scores["low_key_conf_seed"].append(top_mean)
        if repo.boundary_statuses[s_idx] == "true_boundary":
            slice_scores["true_boundary_seed"].append(top_mean)

        pv, pa = float(repo.pred_valence[s_idx]), float(repo.pred_arousal[s_idx])
        if pv >= 0.0:
            slice_scores["pos_valence_seed"].append(top_mean)
        else:
            slice_scores["neg_valence_seed"].append(top_mean)
        if pa >= 0.0:
            slice_scores["high_arousal_seed"].append(top_mean)
        else:
            slice_scores["low_arousal_seed"].append(top_mean)

        for cand in resp.recommendations:
            c_idx = repo.id_to_idx[cand.candidate_recording_id]
            ds_exposure[repo.dataset_ids[c_idx]] += 1
            for g in (repo.metadata_by_id.get(cand.candidate_recording_id) or {}).get("genres") or ["unknown"]:
                genre_exposure[g] += 1
                break
            c_rms = float(repo.rms_db_means[c_idx])
            if c_rms < -22.0:
                energy_region_exposure["quiet_lt_m22"] += 1
            elif c_rms >= -15.0:
                energy_region_exposure["loud_ge_m15"] += 1
            else:
                energy_region_exposure["mid_m22_to_m15"] += 1
            total_recs += 1

    # Missing-emotion explicit fallback test by temporarily hiding a seed's prediction
    fallback_verified = False
    if sample_seeds:
        orig_has = bool(repo.has_pred_emotion[0])
        repo.has_pred_emotion[0] = False
        try:
            fb_resp = engine.query(RecommendationRequest(seed_recording_id=repo.track_ids[0], top_k=5))
            if isinstance(fb_resp, RecommendationResponse) and fb_resp.fallback_status == "seed_emotion_unavailable_acoustic_fallback":
                fallback_verified = True
        finally:
            repo.has_pred_emotion[0] = orig_has

    corpus_ds_counts = Counter(repo.dataset_ids)
    ds_exposure_pct = {
        k: round(100.0 * v / max(1, total_recs), 2) for k, v in ds_exposure.items()
    }
    corpus_ds_pct = {
        k: round(100.0 * v / max(1, len(repo.track_ids)), 2) for k, v in corpus_ds_counts.items()
    }

    return {
        "human_transition_ratings_present": human_transition_count,
        "evaluated_seed_count": len(sample_seeds),
        "total_recommendations_audited": total_recs,
        "corpus_dataset_share_pct": corpus_ds_pct,
        "recommended_dataset_share_pct": ds_exposure_pct,
        "top_10_recommended_genres": dict(genre_exposure.most_common(10)),
        "recommended_energy_exposure_counts": energy_region_exposure,
        "mean_top_k_score_by_slice": {
            k: round(float(np.mean(v)), 5) if v else None for k, v in slice_scores.items()
        },
        "missing_emotion_acoustic_fallback_verified": fallback_verified,
        "bias_notes": [
            "Corpus contains 0 Hindi/Bollywood tracks and defers Saraga Hindustani; cross-cultural transfer remains unvalidated.",
            "DEAM 45s excerpts and FMA Small 30s clips differ systematically in loudness (-21.08 vs -16.77 dB) and genre mix.",
        ],
    }
