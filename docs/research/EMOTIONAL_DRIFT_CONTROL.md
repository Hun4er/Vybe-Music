# Emotional Drift Control

**Module:** [drift_controller.py](../../research/src/recommendation/progression/drift_controller.py)

## 1. Drift Signals Monitored

At every step, `assess_drift_and_adjust_weights` measures:

1. **`current_anchor_emotional_distance`:** $\lVert (v_{\text{cur}}, a_{\text{cur}}) - (v_{\text{anc}}, a_{\text{anc}}) \rVert_2$
2. **`recent_mean_anchor_distance`:** Distance between the rolling recent-5 emotional centroid and the original anchor.
3. **`current_acoustic_drift_from_anchor`:** Cosine distance in PCA-32 acoustic space: $0.5 \cdot (1 - \cos(\mathbf{z}_{\text{cur}}, \mathbf{z}_{\text{anc}}))$.

## 2. Soft & Hard Restoration Regimes (`vibe_modes.yaml`)

- **`within_anchor_region` (`signal <= 0.22`):** Uses nominal `0.30` anchor weight and `0.20` current-emotion weight.
- **`soft_correction` (`0.22 < signal < 0.32`):** Linearly boosts `anchor_emotion` weight up to `+0.20` (`max_anchor_weight_boost`) while shifting weight down from `current_emotion` (floor `0.05`).
- **`hard_restoration` (`signal >= 0.32`):** Applies full `+0.20` anchor weight boost plus an explicit `away_from_anchor_penalty` (`up to 0.18`) for candidates moving farther from the original anchor than the current track, restoring the vibe smoothly without allowing an abrupt transition jump (`max_step_distance = 0.35`).

## 3. Empirical Validation Finding

On 10-step Stay in the Vibe validation sequences (`n = 20`), `default` vs `no_drift_control` showed `mean_anchor_dist = 0.05965` vs `0.04540`, whereas disabling the anchor completely (`no_anchor`) caused anchor drift to nearly double to `0.11547`. Because `StayInTheVibeMode` kept nearly all greedy steps tightly inside `0.05–0.11`, drift restoration acts primarily as an essential safety guardrail during long or manually edited sessions where tracks push past `0.22` (`stay_in_vibe_region_drift_control_fallbacks_and_diversity` verifies restoration triggers cleanly above `0.32`).
