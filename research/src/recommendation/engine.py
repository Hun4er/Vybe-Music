from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np

from src.recommendation.acoustic_similarity import compute_group_acoustic_similarity
from src.recommendation.candidate_filters import filter_eligible_candidates
from src.recommendation.candidate_retrieval import retrieve_pooled_candidates
from src.recommendation.confidence_weighting import assess_pairwise_feature_confidence
from src.recommendation.contracts import (
    Phase7EngineCandidatePayload,
    RecommendationCandidate,
    RecommendationRequest,
    RecommendationResponse,
    UnsupportedSeedResponse,
)
from src.recommendation.emotional_similarity import compute_emotional_compatibility
from src.recommendation.explanations import build_candidate_explanation
from src.recommendation.feature_repository import FeatureRepository
from src.recommendation.hybrid_scoring import combine_hybrid_components
from src.recommendation.reranking import rank_candidates_deterministically
from src.recommendation.transition_compatibility import compute_directional_transition_compatibility


def _batch_cosine_unit(vec: np.ndarray, mat: np.ndarray) -> np.ndarray:
    na = float(np.linalg.norm(vec))
    nbs = np.linalg.norm(mat, axis=1)
    if na < 1e-9:
        return np.where(nbs < 1e-9, 1.0, 0.0)
    denom = na * nbs
    safe_cos = np.where(denom > 1e-12, (mat @ vec) / np.maximum(denom, 1e-12), 0.0)
    return np.clip((safe_cos + 1.0) * 0.5, 0.0, 1.0)


def _batch_euc_unit(vec: np.ndarray, mat: np.ndarray, gamma: float = 0.75) -> np.ndarray:
    if vec.size == 0 or mat.shape[1] == 0:
        return np.zeros(mat.shape[0], dtype=np.float64)
    rms_d = np.sqrt(np.mean(np.square(mat - vec[None, :]), axis=1))
    return np.exp(-gamma * rms_d)


def _batch_circular_key(ka: int, ma: int, kbs: np.ndarray, mbs: np.ndarray) -> np.ndarray:
    ka_mod = int(ka) % 12
    kb_mod = kbs % 12
    same = (kb_mod == ka_mod) & (mbs == int(ma))
    if int(ma) == 1:
        rel = (kb_mod == (ka_mod + 9) % 12) & (mbs == 0)
    else:
        rel = (kb_mod == (ka_mod + 3) % 12) & (mbs == 1)

    pos_a = (ka_mod * 7) % 12
    pos_b = (kb_mod * 7) % 12
    steps = np.minimum((pos_a - pos_b) % 12, (pos_b - pos_a) % 12)
    fifth_sim = 1.0 - (steps / 6.0)
    mode_bonus = np.where(mbs == int(ma), 0.05, -0.05)
    score = np.clip(fifth_sim + mode_bonus, 0.0, 1.0)
    score = np.where(rel, 0.92, score)
    return np.where(same, 1.0, score)


def _batch_tempo_compat(bpm_a: float, bpm_bs: np.ndarray) -> np.ndarray:
    if bpm_a <= 1.0:
        return np.zeros(bpm_bs.shape[0], dtype=np.float64)
    valid = bpm_bs > 1.0
    safe_b = np.where(valid, bpm_bs, 1.0)
    d0 = np.abs(bpm_a - safe_b) / np.maximum(bpm_a, safe_b)
    d1 = np.abs(bpm_a - 2.0 * safe_b) / np.maximum(bpm_a, 2.0 * safe_b) + 0.04
    d2 = np.abs(2.0 * bpm_a - safe_b) / np.maximum(2.0 * bpm_a, safe_b) + 0.04
    best_rel = np.minimum(d0, np.minimum(d1, d2))
    out = np.exp(-4.0 * np.maximum(0.0, best_rel))
    return np.where(valid, out, 0.0)


class RecommendationEngine:
    """
    Core VYBE Phase 6 hybrid music compatibility engine.
    Uses vectorized batch scoring over eligible candidates (<25 ms warm latency) and builds
    rich Pydantic candidate payloads & explanations for selected top-K recommendations.
    """

    def __init__(self, repo: FeatureRepository, configs: dict[str, Any]) -> None:
        self.repo = repo
        self.configs = configs
        self.sim_cfg = configs.get("similarity") or {}
        self.rec_cfg = configs.get("recommendation") or {}
        self.engine_version = str(self.rec_cfg.get("recommendation_engine_version", "0.6.0"))
        self.config_version = str(self.rec_cfg.get("configuration_version", "1.0.0"))
        self.base_group_weights = dict(
            self.sim_cfg.get("acoustic_groups")
            or {"spectral_timbral": 0.30, "dynamics": 0.20, "harmonic": 0.20, "rhythm": 0.15, "temporal": 0.15}
        )
        self.conf_cfg = dict(self.sim_cfg.get("confidence_weighting") or {})
        self.emo_cfg = dict(self.sim_cfg.get("emotional") or {})
        self.trans_cfg = dict(self.sim_cfg.get("transition") or {})
        self.hybrid_weights = dict(
            self.rec_cfg.get("hybrid_weights") or {"acoustic": 0.45, "emotional": 0.40, "transition": 0.15}
        )
        self.filtering_cfg = dict(self.rec_cfg.get("filtering") or {})
        self.retrieval_cfg = dict(self.rec_cfg.get("candidate_retrieval") or {})

        # Precompute per-track flag arrays once at engine initialization for fast vector scoring
        self._flag_weak_rhythm = np.array(
            ["unreliable_rhythm_weak_percussion" in f for f in repo.quality_flags], dtype=bool
        )
        self._flag_amp_issue = np.array(
            [("near_silent_audio" in f or "excessive_clipping" in f) for f in repo.quality_flags],
            dtype=bool,
        )
        self._is_tier_low = np.array([t == "low" for t in repo.reliability_tiers], dtype=bool)
        self._is_true_boundary = np.array([b == "true_boundary" for b in repo.boundary_statuses], dtype=bool)
        self._is_synth_boundary = np.array([b == "synthetic_test" for b in repo.boundary_statuses], dtype=bool)

    @classmethod
    def from_base_dir(cls, base_dir: Path, configs: dict[str, Any]) -> "RecommendationEngine":
        repo = FeatureRepository.load(base_dir)
        return cls(repo=repo, configs=configs)

    def _validate_seed(self, seed_id: str, req_id: str) -> int | UnsupportedSeedResponse:
        if seed_id in self.repo.id_to_idx:
            idx = self.repo.id_to_idx[seed_id]
            if self.repo.processing_statuses[idx] == "failed":
                return UnsupportedSeedResponse(
                    request_id=req_id,
                    seed_recording_id=seed_id,
                    reason_code="UNSUPPORTED_MISSING_FEATURES",
                    message=f"Recording '{seed_id}' failed acoustic feature extraction.",
                    recommendation_engine_version=self.engine_version,
                )
            return idx
        if seed_id in self.repo.ambiguous_track_ids and seed_id not in self.repo.all_canonical_ids:
            return UnsupportedSeedResponse(
                request_id=req_id,
                seed_recording_id=seed_id,
                reason_code="AMBIGUOUS_RECORDING_IDENTITY",
                message=f"Recording '{seed_id}' is flagged for manual identity resolution.",
                recommendation_engine_version=self.engine_version,
            )
        if seed_id in self.repo.all_canonical_ids:
            return UnsupportedSeedResponse(
                request_id=req_id,
                seed_recording_id=seed_id,
                reason_code="UNSUPPORTED_MISSING_FEATURES",
                message=(
                    f"Recording '{seed_id}' exists in canonical Phase 4 metadata but was deferred from Phase 5 feature extraction "
                    "(e.g., remaining FMA Small or metadata-only MTG-Jamendo)."
                ),
                recommendation_engine_version=self.engine_version,
            )
        return UnsupportedSeedResponse(
            request_id=req_id,
            seed_recording_id=seed_id,
            reason_code="UNSUPPORTED_SEED_UNKNOWN_ID",
            message=f"Recording '{seed_id}' has no verified entry in VYBE's research feature corpus.",
            suggestions=[
                "Verify the research_track_id prefix (`deam:<id>` or `fma_small:<id>`).",
                "External catalog / YouTube queries require future provider-to-research ingestion before acoustic recommendation.",
            ],
            recommendation_engine_version=self.engine_version,
        )

    def score_candidates_vectorized(
        self,
        *,
        seed_idx: int,
        eligible_indices: list[int] | np.ndarray,
        emotion_source: str = "predicted",
        acoustic_group_weights_override: dict[str, float] | None = None,
    ) -> dict[str, Any]:
        """
        Reusable vectorized pairwise engine scoring (acoustic 5-group confidence-aware,
        predicted/oracle emotional distance, directional closing->opening transition).
        Shared across Phase 6 baseline queries and Phase 7 mode/sequence scoring.
        """
        r = self.repo
        c_idx = np.asarray(eligible_indices, dtype=np.int64)
        n = c_idx.size
        if n == 0:
            empty_f = np.empty(0, dtype=np.float64)
            empty_b = np.empty(0, dtype=bool)
            return {
                "c_idx": c_idx,
                "acoustic_scores": empty_f,
                "acoustic_coverage": empty_f,
                "group_scores": {g: empty_f for g in ("spectral_timbral", "dynamics", "harmonic", "rhythm", "temporal")},
                "effective_group_weights": {g: empty_f for g in ("spectral_timbral", "dynamics", "harmonic", "rhythm", "temporal")},
                "emotional_scores": empty_f,
                "emotional_distances": empty_f,
                "emotional_valid": empty_b,
                "emotional_reliability": empty_f,
                "transition_scores": empty_f,
                "transition_confidence": empty_f,
                "boundary_is_true_pair": empty_b,
                "flag_weak_rhythm_pair": empty_b,
                "flag_amp_issue_pair": empty_b,
                "key_below_thresh_pair": empty_b,
            }

        # 1) Confidence weighting (exact bit-parity with assess_pairwise_feature_confidence)
        key_thresh = float(self.conf_cfg.get("key_conf_min_threshold", 0.25))
        weak_factor = float(self.conf_cfg.get("weak_percussion_rhythm_factor", 0.20))
        amp_factor = float(self.conf_cfg.get("clipping_or_silence_dynamics_factor", 0.50))

        weak_rhy_pair = self._flag_weak_rhythm[seed_idx] | self._flag_weak_rhythm[c_idx]
        amp_bad = self._flag_amp_issue[seed_idx] | self._flag_amp_issue[c_idx]
        key_bad = np.minimum(float(r.estimated_key_confs[seed_idx]), r.estimated_key_confs[c_idx]) < key_thresh

        rel_spec = np.ones(n, dtype=np.float64)
        rel_rhy = np.where(weak_rhy_pair, weak_factor, 1.0)
        rel_dyn = np.where(amp_bad, amp_factor, 1.0)
        rel_tmp = np.where(amp_bad, 0.75, 1.0)
        rel_hrm = np.where(key_bad, 0.75, 1.0)

        bw = acoustic_group_weights_override or self.base_group_weights
        raw_spec = float(bw.get("spectral_timbral", 0.30)) * rel_spec
        raw_dyn = float(bw.get("dynamics", 0.20)) * rel_dyn
        raw_hrm = float(bw.get("harmonic", 0.20)) * rel_hrm
        raw_rhy = float(bw.get("rhythm", 0.15)) * rel_rhy
        raw_tmp = float(bw.get("temporal", 0.15)) * rel_tmp

        total_base = sum(float(v) for v in bw.values()) or 1.0
        total_eff = raw_spec + raw_dyn + raw_hrm + raw_rhy + raw_tmp
        ac_cov = total_eff / total_base
        safe_eff = np.maximum(total_eff, 1e-9)

        # 2) Vectorized 5-group acoustic similarity
        ds = self.sim_cfg.get("distance_scaling") or {}
        gamma = float(ds.get("group_euclidean_gamma", 0.75))
        cos_w = float(ds.get("cosine_weight", 0.45))
        euc_w = float(ds.get("euclidean_weight", 0.55))

        mat_c = r.norm_matrix[c_idx]
        s_vec = r.norm_matrix[seed_idx]

        def _grp_sim(grp: str) -> np.ndarray:
            cols = r.group_indices[grp]
            return cos_w * _batch_cosine_unit(s_vec[cols], mat_c[:, cols]) + euc_w * _batch_euc_unit(
                s_vec[cols], mat_c[:, cols], gamma=gamma
            )

        sc_spec = _grp_sim("spectral_timbral")
        sc_dyn = _grp_sim("dynamics")
        sc_tmp = _grp_sim("temporal")

        # Harmonic
        h_cw = float(ds.get("harmonic_chroma_weight", 0.55))
        h_tw = float(ds.get("harmonic_tonnetz_weight", 0.25))
        h_kw = float(ds.get("harmonic_key_weight", 0.20))
        chroma_sim = _batch_cosine_unit(r.chroma_matrix[seed_idx], r.chroma_matrix[c_idx])
        tonnetz_sim = _batch_euc_unit(r.tonnetz_matrix[seed_idx], r.tonnetz_matrix[c_idx], gamma=1.2)
        key_sim = _batch_circular_key(
            int(r.estimated_key_indices[seed_idx]),
            int(r.estimated_modes[seed_idx]),
            r.estimated_key_indices[c_idx],
            r.estimated_modes[c_idx],
        )
        eff_kw = h_kw * np.minimum(1.0, np.minimum(float(r.estimated_key_confs[seed_idx]), r.estimated_key_confs[c_idx]) / 0.25)
        sc_hrm = np.clip((h_cw * chroma_sim + h_tw * tonnetz_sim + eff_kw * key_sim) / np.maximum(1e-9, h_cw + h_tw + eff_kw), 0.0, 1.0)

        # Rhythm
        r_tw = float(ds.get("rhythm_tempo_weight", 0.45))
        r_rw = float(ds.get("rhythm_regularity_weight", 0.30))
        r_ow = float(ds.get("rhythm_onset_weight", 0.25))
        tempo_sim = _batch_tempo_compat(float(r.tempo_bpms[seed_idx]), r.tempo_bpms[c_idx])
        reg_sim = np.maximum(0.0, 1.0 - np.abs(float(r.rhythmic_regularities[seed_idx]) - r.rhythmic_regularities[c_idx]))
        stab_sim = np.maximum(0.0, 1.0 - np.abs(float(r.tempo_stabilities[seed_idx]) - r.tempo_stabilities[c_idx]))
        r_cols = r.group_indices["rhythm"]
        onset_sim = _batch_euc_unit(s_vec[r_cols], mat_c[:, r_cols], gamma=gamma)
        sc_rhy = np.clip(r_tw * tempo_sim + r_rw * (0.5 * reg_sim + 0.5 * stab_sim) + r_ow * onset_sim, 0.0, 1.0)

        acoustic_scores = np.clip(
            (raw_spec * sc_spec + raw_dyn * sc_dyn + raw_hrm * sc_hrm + raw_rhy * sc_rhy + raw_tmp * sc_tmp)
            / safe_eff,
            0.0,
            1.0,
        )

        # 3) Vectorized emotional similarity
        wv = float(self.emo_cfg.get("valence_weight", 0.5))
        wa = float(self.emo_cfg.get("arousal_weight", 0.5))
        sigma = max(0.1, float(self.emo_cfg.get("decay_sigma", 0.75)))
        ood_disc = float(self.emo_cfg.get("ood_reliability_discount", 0.60))
        low_disc = float(self.emo_cfg.get("low_tier_reliability_discount", 0.70))

        if emotion_source == "oracle_human":
            seed_has_em = bool(r.has_human_emotion[seed_idx])
            cand_has_em = r.has_human_emotion[c_idx]
            sv, sa = float(r.human_valence[seed_idx]), float(r.human_arousal[seed_idx])
            cv, ca = r.human_valence[c_idx], r.human_arousal[c_idx]
            ood_pair = np.zeros(n, dtype=bool)
            low_pair = np.zeros(n, dtype=bool)
        else:
            seed_has_em = bool(r.has_pred_emotion[seed_idx])
            cand_has_em = r.has_pred_emotion[c_idx]
            sv, sa = float(r.pred_valence[seed_idx]), float(r.pred_arousal[seed_idx])
            cv, ca = r.pred_valence[c_idx], r.pred_arousal[c_idx]
            ood_pair = bool(r.ood_warnings[seed_idx]) | r.ood_warnings[c_idx]
            low_pair = bool(self._is_tier_low[seed_idx]) | self._is_tier_low[c_idx]

        em_valid = cand_has_em if seed_has_em else np.zeros(n, dtype=bool)
        d_em = np.sqrt(wv * np.square(sv - np.nan_to_num(cv, 0.0)) + wa * np.square(sa - np.nan_to_num(ca, 0.0)))
        em_scores = np.where(em_valid, np.clip(np.exp(-d_em / sigma), 0.0, 1.0), np.nan)
        em_rel = np.where(em_valid, 1.0, 0.0)
        em_rel = np.where(ood_pair & em_valid, em_rel * ood_disc, em_rel)
        em_rel = np.where(low_pair & em_valid, em_rel * low_disc, em_rel)

        # 4) Vectorized directional transition compatibility (seed.closing -> cand.opening)
        s_cl = r.closing_vectors[seed_idx]
        c_op = r.opening_vectors[c_idx]
        e_sim = _batch_euc_unit(s_cl[:2], c_op[:, :2], gamma=0.75)
        sil_pen = np.maximum(
            0.0,
            1.0
            - 0.5
            * (
                np.abs(float(r.closing_silence[seed_idx]) - r.opening_silence[c_idx])
                + 0.5 * np.maximum(0.0, r.opening_silence[c_idx] - 0.5)
            ),
        )
        t_energy = 0.75 * e_sim + 0.25 * sil_pen
        t_spec = _batch_euc_unit(s_cl[2:4], c_op[:, 2:4], gamma=0.75)
        t_timb = 0.5 * _batch_cosine_unit(s_cl[5:13], c_op[:, 5:13]) + 0.5 * _batch_euc_unit(
            s_cl[5:13], c_op[:, 5:13], gamma=0.75
        )
        t_harm = _batch_cosine_unit(s_cl[13:25], c_op[:, 13:25])
        t_rhy = 0.65 * _batch_tempo_compat(float(r.closing_tempo[seed_idx]), r.opening_tempo[c_idx]) + 0.35 * _batch_euc_unit(
            s_cl[4:5], c_op[:, 4:5], gamma=0.75
        )

        s_emo_end = r.closing_emo[seed_idx]
        c_emo_start = r.opening_emo[c_idx]
        seed_ep_ok = bool(np.all(np.isfinite(s_emo_end)))
        has_ep = seed_ep_ok & np.all(np.isfinite(c_emo_start), axis=1)
        ep_diff = np.linalg.norm(np.nan_to_num(c_emo_start, 0.0) - np.nan_to_num(s_emo_end, 0.0)[None, :], axis=1)
        emo_ep_score = np.where(has_ep, np.exp(-ep_diff / 0.75), 0.0)

        w_e = float(self.trans_cfg.get("energy_weight", 0.25))
        w_s = float(self.trans_cfg.get("spectral_weight", 0.20))
        w_t = float(self.trans_cfg.get("timbre_weight", 0.25))
        w_h = float(self.trans_cfg.get("harmonic_weight", 0.15))
        w_r = float(self.trans_cfg.get("rhythm_weight", 0.10))
        w_em_ep = np.where(has_ep, float(self.trans_cfg.get("emotion_endpoint_weight", 0.05)), 0.0)
        tr_scores = np.clip(
            (w_e * t_energy + w_s * t_spec + w_t * t_timb + w_h * t_harm + w_r * t_rhy + w_em_ep * emo_ep_score)
            / np.maximum(1e-9, w_e + w_s + w_t + w_h + w_r + w_em_ep),
            0.0,
            1.0,
        )

        true_conf = float(self.trans_cfg.get("true_boundary_confidence", 0.95))
        exc_cap = float(self.trans_cfg.get("excerpt_confidence_cap", 0.35))
        syn_cap = float(self.trans_cfg.get("synthetic_confidence_cap", 0.20))
        s_tb = bool(self._is_true_boundary[seed_idx])
        c_tb = self._is_true_boundary[c_idx]
        synth = bool(self._is_synth_boundary[seed_idx]) | self._is_synth_boundary[c_idx]
        pair_true_tb = s_tb & c_tb
        tr_conf = np.where(
            pair_true_tb,
            true_conf,
            np.where(synth, syn_cap, np.where(s_tb | c_tb, round(0.5 * (true_conf + exc_cap), 3), exc_cap)),
        )

        return {
            "c_idx": c_idx,
            "acoustic_scores": acoustic_scores,
            "acoustic_coverage": ac_cov,
            "group_scores": {
                "spectral_timbral": sc_spec,
                "dynamics": sc_dyn,
                "harmonic": sc_hrm,
                "rhythm": sc_rhy,
                "temporal": sc_tmp,
            },
            "effective_group_weights": {
                "spectral_timbral": raw_spec / safe_eff,
                "dynamics": raw_dyn / safe_eff,
                "harmonic": raw_hrm / safe_eff,
                "rhythm": raw_rhy / safe_eff,
                "temporal": raw_tmp / safe_eff,
            },
            "emotional_scores": em_scores,
            "emotional_distances": np.where(em_valid, d_em, np.nan),
            "emotional_valid": em_valid,
            "emotional_reliability": em_rel,
            "transition_scores": tr_scores,
            "transition_confidence": tr_conf,
            "boundary_is_true_pair": pair_true_tb,
            "flag_weak_rhythm_pair": weak_rhy_pair,
            "flag_amp_issue_pair": amp_bad,
            "key_below_thresh_pair": key_bad,
        }

    def _select_top_k_indices_vectorized(
        self,
        *,
        seed_idx: int,
        eligible_indices: list[int],
        top_k: int,
        emotion_source: str,
        ablation_mode: str,
        weights_override: dict[str, float] | None,
    ) -> list[int]:
        if not eligible_indices:
            return []

        vec = self.score_candidates_vectorized(
            seed_idx=seed_idx,
            eligible_indices=eligible_indices,
            emotion_source=emotion_source,
        )
        c_idx = vec["c_idx"]
        n = c_idx.size
        acoustic_scores = vec["acoustic_scores"]
        ac_cov = vec["acoustic_coverage"]
        em_scores = vec["emotional_scores"]
        em_valid = vec["emotional_valid"]
        em_rel = vec["emotional_reliability"]
        tr_scores = vec["transition_scores"]
        tr_conf = vec["transition_confidence"]
        min_cov = float(self.filtering_cfg.get("min_reliable_coverage", 0.40))

        # 5) Hybrid scoring vector (exact parity with combine_hybrid_components)
        hw = weights_override or self.hybrid_weights
        w_ac_base = float(hw.get("acoustic", 0.45))
        w_em_base = float(hw.get("emotional", 0.40))
        w_tr_base = float(hw.get("transition", 0.15))

        if ablation_mode == "acoustic_only":
            overall = acoustic_scores
        elif ablation_mode == "emotion_only":
            overall = np.where(em_valid, em_scores, 0.0)
        elif ablation_mode == "transition_only":
            overall = tr_scores
        else:
            use_conf = ablation_mode != "hybrid_unweighted"
            if ablation_mode == "acoustic_plus_emotion":
                w_tr_base = 0.0
            elif ablation_mode == "acoustic_plus_transition":
                w_em_base = 0.0

            w_ac = w_ac_base * (np.maximum(0.25, ac_cov) if use_conf else 1.0)
            if w_em_base > 0.0:
                w_em = np.where(em_valid, w_em_base * (np.maximum(0.20, em_rel) if use_conf else 1.0), 0.0)
                em_v = np.where(em_valid, em_scores, 0.0)
            else:
                w_em = np.zeros(n, dtype=np.float64)
                em_v = np.zeros(n, dtype=np.float64)

            if w_tr_base > 0.0:
                w_tr = w_tr_base * (np.maximum(0.25, tr_conf) if use_conf else 1.0)
            else:
                w_tr = np.zeros(n, dtype=np.float64)

            w_sum = np.maximum(1e-9, w_ac + w_em + w_tr)
            blend = (w_ac / w_sum) * acoustic_scores + (w_em / w_sum) * em_v + (w_tr / w_sum) * tr_scores
            if use_conf:
                damping = np.where(
                    ac_cov < min_cov,
                    0.55 + 0.45 * (ac_cov / max(1e-6, min_cov)),
                    1.0,
                )
                blend = blend * damping
            overall = np.clip(blend, 0.0, 1.0)

        # Pick top (k + safety margin 20 for any tiny rounding boundary tie) then exact sort via _score_pair
        take_n = min(n, max(top_k + 20, top_k * 2))
        if take_n < n:
            top_rel = np.argpartition(-overall, take_n - 1)[:take_n]
            return [int(c_idx[j]) for j in top_rel]
        return [int(x) for x in c_idx]

    def _score_pair(
        self,
        *,
        seed_idx: int,
        cand_idx: int,
        req_id: str,
        emotion_source: str,
        ablation_mode: str,
        weights_override: dict[str, float] | None,
    ) -> RecommendationCandidate:
        r = self.repo
        conf = assess_pairwise_feature_confidence(
            seed_flags=r.quality_flags[seed_idx],
            cand_flags=r.quality_flags[cand_idx],
            seed_key_conf=float(r.estimated_key_confs[seed_idx]),
            cand_key_conf=float(r.estimated_key_confs[cand_idx]),
            base_group_weights=self.base_group_weights,
            conf_cfg=self.conf_cfg,
        )
        ac_score, group_scores = compute_group_acoustic_similarity(
            seed_norm=r.norm_matrix[seed_idx],
            cand_norm=r.norm_matrix[cand_idx],
            group_indices=r.group_indices,
            seed_chroma=r.chroma_matrix[seed_idx],
            cand_chroma=r.chroma_matrix[cand_idx],
            seed_tonnetz=r.tonnetz_matrix[seed_idx],
            cand_tonnetz=r.tonnetz_matrix[cand_idx],
            seed_key_info=(
                int(r.estimated_key_indices[seed_idx]),
                int(r.estimated_modes[seed_idx]),
                float(r.estimated_key_confs[seed_idx]),
            ),
            cand_key_info=(
                int(r.estimated_key_indices[cand_idx]),
                int(r.estimated_modes[cand_idx]),
                float(r.estimated_key_confs[cand_idx]),
            ),
            seed_rhythm_info=(
                float(r.tempo_bpms[seed_idx]),
                float(r.rhythmic_regularities[seed_idx]),
                float(r.onset_densities[seed_idx]),
                float(r.tempo_stabilities[seed_idx]),
            ),
            cand_rhythm_info=(
                float(r.tempo_bpms[cand_idx]),
                float(r.rhythmic_regularities[cand_idx]),
                float(r.onset_densities[cand_idx]),
                float(r.tempo_stabilities[cand_idx]),
            ),
            effective_weights=conf.effective_group_weights,
            sim_cfg=self.sim_cfg,
        )

        if emotion_source == "oracle_human":
            sv = float(r.human_valence[seed_idx]) if r.has_human_emotion[seed_idx] else None
            sa = float(r.human_arousal[seed_idx]) if r.has_human_emotion[seed_idx] else None
            cv = float(r.human_valence[cand_idx]) if r.has_human_emotion[cand_idx] else None
            ca = float(r.human_arousal[cand_idx]) if r.has_human_emotion[cand_idx] else None
            s_ood, c_ood = False, False
            s_tier, c_tier = "high", "high"
        else:
            sv = float(r.pred_valence[seed_idx]) if r.has_pred_emotion[seed_idx] else None
            sa = float(r.pred_arousal[seed_idx]) if r.has_pred_emotion[seed_idx] else None
            cv = float(r.pred_valence[cand_idx]) if r.has_pred_emotion[cand_idx] else None
            ca = float(r.pred_arousal[cand_idx]) if r.has_pred_emotion[cand_idx] else None
            s_ood, c_ood = bool(r.ood_warnings[seed_idx]), bool(r.ood_warnings[cand_idx])
            s_tier, c_tier = r.reliability_tiers[seed_idx], r.reliability_tiers[cand_idx]

        em_res = compute_emotional_compatibility(
            seed_v=sv,
            seed_a=sa,
            cand_v=cv,
            cand_a=ca,
            seed_ood=s_ood,
            cand_ood=c_ood,
            seed_tier=s_tier,
            cand_tier=c_tier,
            em_cfg=self.emo_cfg,
        )

        tr_res = compute_directional_transition_compatibility(
            seed_closing_vec=r.closing_vectors[seed_idx],
            cand_opening_vec=r.opening_vectors[cand_idx],
            seed_closing_tempo=float(r.closing_tempo[seed_idx]),
            cand_opening_tempo=float(r.opening_tempo[cand_idx]),
            seed_closing_silence=float(r.closing_silence[seed_idx]),
            cand_opening_silence=float(r.opening_silence[cand_idx]),
            seed_closing_emo=r.closing_emo[seed_idx],
            cand_opening_emo=r.opening_emo[cand_idx],
            seed_boundary_status=r.boundary_statuses[seed_idx],
            cand_boundary_status=r.boundary_statuses[cand_idx],
            trans_cfg=self.trans_cfg,
        )

        hybrid = combine_hybrid_components(
            acoustic_score=ac_score,
            acoustic_coverage=conf.reliable_feature_coverage,
            emotional_score=em_res.score,
            emotional_reliability=em_res.reliability,
            transition_score=tr_res.score,
            transition_confidence=tr_res.confidence,
            base_weights=weights_override or self.hybrid_weights,
            ablation_mode=ablation_mode,
            min_evidence_coverage=float(self.filtering_cfg.get("min_reliable_coverage", 0.40)),
        )

        codes, text = build_candidate_explanation(
            group_scores=group_scores,
            emotional_score=em_res.score,
            emotional_fallback=em_res.fallback_used,
            transition_score=tr_res.score,
            boundary_provenance=tr_res.boundary_provenance,
            quality_warnings=conf.quality_warnings,
            suppressed_groups=conf.suppressed_groups,
        )

        cand_id = r.track_ids[cand_idx]
        cand_meta = dict(r.metadata_by_id.get(cand_id) or {})
        cand_meta.update(
            {
                "dataset_id": r.dataset_ids[cand_idx],
                "dataset_split": r.dataset_splits[cand_idx],
                "tempo_bpm": round(float(r.tempo_bpms[cand_idx]), 2),
                "rms_db_mean": round(float(r.rms_db_means[cand_idx]), 2),
                "predicted_valence": round(float(r.pred_valence[cand_idx]), 4) if r.has_pred_emotion[cand_idx] else None,
                "predicted_arousal": round(float(r.pred_arousal[cand_idx]), 4) if r.has_pred_emotion[cand_idx] else None,
                "human_valence": round(float(r.human_valence[cand_idx]), 4) if r.has_human_emotion[cand_idx] else None,
                "human_arousal": round(float(r.human_arousal[cand_idx]), 4) if r.has_human_emotion[cand_idx] else None,
            }
        )

        return RecommendationCandidate(
            request_id=req_id,
            seed_recording_id=r.track_ids[seed_idx],
            candidate_recording_id=cand_id,
            candidate_rank=0,
            overall_compatibility_score=hybrid.overall_score,
            acoustic_score=ac_score,
            emotional_score=em_res.score,
            transition_score=tr_res.score,
            feature_group_scores=group_scores,
            effective_component_weights=hybrid.effective_weights,
            effective_acoustic_group_weights=conf.effective_group_weights,
            active_feature_groups=conf.active_groups,
            suppressed_feature_groups=conf.suppressed_groups,
            reliable_feature_coverage=conf.reliable_feature_coverage,
            prediction_uncertainty=c_tier,
            feature_quality_flags=r.quality_flags[cand_idx],
            boundary_provenance=tr_res.boundary_provenance,
            explanation_codes=codes,
            human_readable_explanation=text,
            recommendation_engine_version=self.engine_version,
            feature_schema_version=r.feature_schema_version,
            emotion_model_version=r.emotion_model_version if emotion_source == "predicted" else "human_deam_oracle",
            configuration_version=self.config_version,
            playback_mapping_status=r.provider_status_by_id.get(cand_id, "research_only:unmapped"),
            candidate_metadata=cand_meta,
        )

    def query(self, request: RecommendationRequest) -> RecommendationResponse | UnsupportedSeedResponse:
        t0 = time.perf_counter()
        req_id = f"rec-{uuid.uuid4().hex[:10]}"
        seed_or_err = self._validate_seed(request.seed_recording_id, req_id)
        if isinstance(seed_or_err, UnsupportedSeedResponse):
            return seed_or_err
        seed_idx = seed_or_err

        t_ret0 = time.perf_counter()
        if request.use_pooled_retrieval or not bool(
            self.retrieval_cfg.get("use_full_corpus_exact_default", True)
        ):
            pool = retrieve_pooled_candidates(
                repo=self.repo,
                seed_idx=seed_idx,
                acoustic_pool_size=int(self.retrieval_cfg.get("acoustic_pool_size", 100)),
                emotional_pool_size=int(self.retrieval_cfg.get("emotional_pool_size", 100)),
                emotion_source=request.emotion_source,
            )
        else:
            pool = None

        eligible, excluded_cnt = filter_eligible_candidates(
            repo=self.repo,
            seed_idx=seed_idx,
            candidate_indices=pool,
            excluded_recording_ids=request.excluded_recording_ids,
            recently_played_ids=request.recently_played_ids,
            allowed_splits=request.allowed_splits,
            dataset_filter=request.dataset_filter,
            exclude_same_recording_group=bool(
                self.filtering_cfg.get("exclude_same_recording_group", True)
            ),
        )
        t_ret_ms = (time.perf_counter() - t_ret0) * 1000.0

        t_score0 = time.perf_counter()
        shortlist_indices = self._select_top_k_indices_vectorized(
            seed_idx=seed_idx,
            eligible_indices=eligible,
            top_k=request.top_k,
            emotion_source=request.emotion_source,
            ablation_mode=request.ablation_mode,
            weights_override=request.custom_component_weights,
        )
        scored = [
            self._score_pair(
                seed_idx=seed_idx,
                cand_idx=c_idx,
                req_id=req_id,
                emotion_source=request.emotion_source,
                ablation_mode=request.ablation_mode,
                weights_override=request.custom_component_weights,
            )
            for c_idx in shortlist_indices
        ]
        ranked = rank_candidates_deterministically(scored, top_k=request.top_k)
        t_score_ms = (time.perf_counter() - t_score0) * 1000.0
        total_ms = (time.perf_counter() - t0) * 1000.0

        r = self.repo
        seed_id = r.track_ids[seed_idx]
        seed_meta = dict(r.metadata_by_id.get(seed_id) or {})
        seed_meta.update(
            {
                "dataset_id": r.dataset_ids[seed_idx],
                "dataset_split": r.dataset_splits[seed_idx],
                "quality_flags": r.quality_flags[seed_idx],
                "boundary_status": r.boundary_statuses[seed_idx],
                "tempo_bpm": round(float(r.tempo_bpms[seed_idx]), 2),
                "rms_db_mean": round(float(r.rms_db_means[seed_idx]), 2),
                "predicted_valence": round(float(r.pred_valence[seed_idx]), 4) if r.has_pred_emotion[seed_idx] else None,
                "predicted_arousal": round(float(r.pred_arousal[seed_idx]), 4) if r.has_pred_emotion[seed_idx] else None,
                "human_valence": round(float(r.human_valence[seed_idx]), 4) if r.has_human_emotion[seed_idx] else None,
                "human_arousal": round(float(r.human_arousal[seed_idx]), 4) if r.has_human_emotion[seed_idx] else None,
                "reliability_tier": r.reliability_tiers[seed_idx],
            }
        )

        fb = "none"
        if not eligible:
            fb = "empty_eligible_candidates"
        elif request.emotion_source == "predicted" and not r.has_pred_emotion[seed_idx]:
            fb = "seed_emotion_unavailable_acoustic_fallback"

        return RecommendationResponse(
            request_id=req_id,
            seed_recording_id=seed_id,
            seed_metadata=seed_meta,
            recommendations=ranked,
            candidate_pool_size=len(pool) if pool is not None else len(r.track_ids),
            eligible_candidate_count=len(eligible),
            excluded_candidate_count=excluded_cnt,
            retrieval_latency_ms=round(t_ret_ms, 3),
            scoring_latency_ms=round(t_score_ms, 3),
            total_execution_latency_ms=round(total_ms, 3),
            fallback_status=fb,
            recommendation_engine_version=self.engine_version,
            configuration_version=self.config_version,
        )

    def compare_pair(
        self,
        *,
        seed_id: str,
        candidate_id: str,
        emotion_source: str = "predicted",
    ) -> dict[str, Any]:
        req_id = f"cmp-{uuid.uuid4().hex[:10]}"
        s_res = self._validate_seed(seed_id, req_id)
        if isinstance(s_res, UnsupportedSeedResponse):
            return s_res.model_dump()
        c_res = self._validate_seed(candidate_id, req_id)
        if isinstance(c_res, UnsupportedSeedResponse):
            return c_res.model_dump()

        fwd = self._score_pair(
            seed_idx=s_res,
            cand_idx=c_res,
            req_id=req_id,
            emotion_source=emotion_source,
            ablation_mode="hybrid_confidence_aware",
            weights_override=None,
        )
        rev = self._score_pair(
            seed_idx=c_res,
            cand_idx=s_res,
            req_id=req_id,
            emotion_source=emotion_source,
            ablation_mode="hybrid_confidence_aware",
            weights_override=None,
        )
        return {
            "forward": fwd.model_dump(),
            "reverse": rev.model_dump(),
            "transition_asymmetry_delta": round(abs(fwd.transition_score - rev.transition_score), 6),
        }

    def export_phase7_contract(self, *, base_dir: Path, sample_seeds: int = 10) -> dict[str, Any]:
        """
        Export versioned Phase 7 interface contract & sample candidate payloads showing the
        exact fields available to future Stay in the Vibe / Go Deeper policies.
        """
        out_dir = Path(base_dir) / "data" / "recommendations"
        out_dir.mkdir(parents=True, exist_ok=True)

        deam_seeds = [t for t, d in zip(self.repo.track_ids, self.repo.dataset_ids) if d == "deam"][: max(1, sample_seeds // 2)]
        fma_seeds = [t for t, d in zip(self.repo.track_ids, self.repo.dataset_ids) if d == "fma_small"][: max(1, sample_seeds // 2)]
        sample_payloads: list[dict[str, Any]] = []

        for sid in deam_seeds + fma_seeds:
            resp = self.query(RecommendationRequest(seed_recording_id=sid, top_k=5))
            if isinstance(resp, RecommendationResponse):
                s_idx = self.repo.id_to_idx[sid]
                for cand in resp.recommendations:
                    c_idx = self.repo.id_to_idx[cand.candidate_recording_id]
                    p = Phase7EngineCandidatePayload(
                        seed_recording_id=sid,
                        candidate_recording_id=cand.candidate_recording_id,
                        seed_acoustic_pca=[round(float(x), 5) for x in self.repo.pca_matrix[s_idx]],
                        candidate_acoustic_pca=[round(float(x), 5) for x in self.repo.pca_matrix[c_idx]],
                        seed_emotion={
                            "predicted_valence": round(float(self.repo.pred_valence[s_idx]), 4),
                            "predicted_arousal": round(float(self.repo.pred_arousal[s_idx]), 4),
                            "reliability_tier": self.repo.reliability_tiers[s_idx],
                        },
                        candidate_emotion={
                            "predicted_valence": round(float(self.repo.pred_valence[c_idx]), 4),
                            "predicted_arousal": round(float(self.repo.pred_arousal[c_idx]), 4),
                            "reliability_tier": self.repo.reliability_tiers[c_idx],
                        },
                        acoustic_compatibility=cand.acoustic_score,
                        emotional_compatibility=cand.emotional_score,
                        transition_compatibility=cand.transition_score,
                        feature_group_scores=cand.feature_group_scores,
                        effective_component_weights=cand.effective_component_weights,
                        reliable_feature_coverage=cand.reliable_feature_coverage,
                        quality_flags=cand.feature_quality_flags,
                        prediction_uncertainty=cand.prediction_uncertainty,
                        boundary_provenance=cand.boundary_provenance,
                        explanation_codes=cand.explanation_codes,
                    )
                    sample_payloads.append(p.model_dump())

        out_path = out_dir / "phase7_recommendation_contract.json"
        contract = {
            "contract_version": "1.0.0",
            "recommendation_engine_version": self.engine_version,
            "configuration_version": self.config_version,
            "corpus_size": len(self.repo.track_ids),
            "sample_seed_ids": deam_seeds + fma_seeds,
            "sample_candidate_payloads": sample_payloads[:20],
            "schema_fields": list(Phase7EngineCandidatePayload.model_fields.keys()),
            "phase7_notes": [
                "Stay in the Vibe & Go Deeper policies may supply custom_component_weights and emotional progression targets.",
                "Go Deeper does not monotonically assume darker valence or slower tempo.",
            ],
        }
        tmp = out_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(contract, indent=2), encoding="utf-8")
        os.replace(tmp, out_path)
        return {"contract_path": str(out_path), "sample_payloads_exported": len(sample_payloads[:20])}
