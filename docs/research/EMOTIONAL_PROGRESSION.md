# Emotional Progression, Target Generation & Boundaries

**Modules:** [direction.py](../../research/src/recommendation/progression/direction.py), [target.py](../../research/src/recommendation/progression/target.py), [trajectory.py](../../research/src/recommendation/progression/trajectory.py), [boundary_controller.py](../../research/src/recommendation/progression/boundary_controller.py)

## 1. Bounded Target Formulation

Each explicit accepted event updates the progression target deterministically:

$$T_{\text{next}} = \text{project\_to\_allowed\_region}\!\left(T_{\text{current}} + s \cdot \hat{u}\right)$$

where:

- $\hat{u}$ is the unit direction vector (`calmer`, `energetic`, `uplifting`, `reflective`, or normalized `custom_target`).
- $s \in \{0.05\text{ (gentle)},\; 0.10\text{ (moderate)},\; 0.15\text{ (strong)}\}$ controls step size only—it is **not** a claim of psychological depth magnitude. Notice `0.05` lies well inside static model RMSE (`0.182` valence / `0.187` arousal) and serves as a smooth multi-step steering increment, evaluated over 5–10 steps rather than single-step perceptual claims.

## 2. Empirical Corpus Bounds & Saturation

- **`corpus_effective_bounds`:** Valence $[-0.75, 0.65]$, Arousal $[-0.75, 0.60]$ (matching the verified Phase 6 corpus prediction range $[-0.7531, 0.6424] \times [-0.7499, 0.5980]$).
- **`max_cumulative_displacement`:** **`0.45`** unweighted Euclidean V/A radius around `original_anchor` (`target_cap_violation_count = 0.0` verified across all `2,500` held-out progression steps).
- **Candidate Tolerance Bands (`candidate_displacement_tolerance: 0.08`, `candidate_step_tolerance: 0.06`):** Real catalog candidates sit discretely around saturated targets, so candidates in $(0.45, 0.53]$ remain eligible within a bounded tolerance buffer (`candidate_tolerance_band_count`) while anything $> 0.53$ or step $> 0.41$ is hard-rejected (`hard_boundary_violation_count = 0.0`).
- **Saturation (`is_saturated = True`):** Once projection reaches the `0.45` cap (or edge of `corpus_effective_bounds` within `saturation_epsilon = 0.015`), target advancement stops (`T_next` holds constant) while `GoDeeperMode` continues recommending compatible recordings near the bounded target.

## 3. Non-Monotonic Tolerance

`compute_direction_alignment_vectorized` combines `target_compatibility = exp(-d_target / 0.45)`, `perpendicular_deviation`, and `step_projection`, tolerating small non-monotonic detours whenever required to maintain acoustic and transition compatibility (`min_musical_compatibility = 0.45`).
