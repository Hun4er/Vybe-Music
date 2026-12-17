# Hybrid Recommendation Scoring & Ablation Config

Modules: [hybrid_scoring.py](../../research/src/recommendation/hybrid_scoring.py), [reranking.py](../../research/src/recommendation/reranking.py), [engine.py](../../research/src/recommendation/engine.py)  
Configuration: [recommendation.yaml](../../research/configs/recommendation.yaml)

## 1. Reliability-Aware Combination

Default experimental component weights: **Acoustic (`0.45`)**, **Emotional (`0.40`)**, **Transition (`0.15`)**:

$$w_{\text{eff}, k} = w_{\text{base}, k} \cdot \max(r_{\min}, \text{reliability}_k), \qquad S_{\text{hybrid}} = \sum_{k} \frac{w_{\text{eff}, k}}{\sum_j w_{\text{eff}, j}} \, s_k$$

with conservative damping applied if `acoustic_coverage < min_reliable_coverage (0.40)`. When emotional prediction is unavailable (`emotional_score is None`), `w_emotional` drops to `0.0`, weight shifts proportionally onto acoustic/transition (`emotion_unavailable_acoustic_fallback`), and rankings sort deterministically by `(-overall_compatibility_score, candidate_recording_id)`.

Compatibility scores lie in `[0.0, 1.0]` and represent normalized feature/model alignment — **never** probabilities of user enjoyment.
