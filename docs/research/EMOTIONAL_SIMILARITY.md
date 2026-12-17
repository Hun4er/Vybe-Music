# Emotional Similarity Engine

Module: [emotional_similarity.py](../../research/src/recommendation/emotional_similarity.py)

## 1. Compatibility Formulation

For any seed-candidate pair with valid `(valence, arousal)` coordinates:

$$d_{\text{emo}}(a, b) = \sqrt{w_v (v_a - v_b)^2 + w_a (a_a - a_b)^2}, \qquad s_{\text{emo}}(a, b) = \exp\!\left(-\frac{d_{\text{emo}}}{\sigma}\right)$$

with experimental defaults $w_v = 0.50$, $w_a = 0.50$, and $\sigma = 0.75$.

## 2. Uncertainty, Provenance & Fallback Rules

- **Deployment vs Oracle separation:** Production-realistic mode queries `predicted_valence` / `predicted_arousal` across all `2,802` tracks; diagnostic oracle mode reads `human_valence` / `human_arousal` strictly on DEAM alone.
- **Reliability discounting:** Emotional reliability starts at `1.0` and is multiplied by `0.60` when either track triggers an OOD acoustic warning, and by `0.70` when either carries `reliability_tier == "low"`.
- **No neutral zero fill:** Missing coordinates never become `(0.0, 0.0)`; `fallback_used = True` triggers automatic renormalization onto acoustic and transition components in [hybrid_scoring.py](../../research/src/recommendation/hybrid_scoring.py).
