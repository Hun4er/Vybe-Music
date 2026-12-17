# Stay in the Vibe Algorithm

**Module:** [stay_in_vibe.py](../../research/src/recommendation/modes/stay_in_vibe.py) | **Config:** [vibe_modes.yaml](../../research/configs/vibe_modes.yaml)

## 1. Objective

Maintain the listener's selected emotional and acoustic atmosphere across multi-track sequences without collapsing into single-artist repetition or cumulative emotional drift.

## 2. Emotional Target Region & Uncertainty Margins

Using Phase 6 predicted static Valence-Arousal coordinates (`D(x, y) = sqrt(0.5*(vx - vy)^2 + 0.5*(ax - ay)^2)`):

- **Preferred anchor radius:** `0.25`; **Hard max anchor radius:** `0.40 + tol_margin`
- **Preferred step distance:** `0.20`; **Hard max step distance:** `0.35 + tol_margin`
- **Reliability-aware tolerance:** `tol_margin = min(0.08, 0.25 * min(0.32, mean_uncertainty_margin))` so regions are never sliced finer than model prediction uncertainty.
- **Boundary enforcement:** Candidates inside `[preferred, hard_max]` incur a smooth linear penalty (`soft_anchor_penalty_max = 0.25`, `soft_step_penalty_max = 0.20`). Reliable candidates outside `hard_max` are excluded rather than silently expanding the region forever. If `0` or fewer than `top_k` candidates remain, the engine returns `LEVEL_4_LIMITED_CANDIDATES`.

## 3. Experimental Scoring Weights (`vibe_modes.yaml`)

- **Anchor emotional compatibility:** `30%` (boosted up to `+20%` by [drift_controller.py](../../research/src/recommendation/progression/drift_controller.py) when drift triggers)
- **Current-track acoustic compatibility:** `25%`
- **Current-track emotional compatibility:** `20%`
- **Closing-to-opening transition compatibility:** `15%`
- **Recent-context centroid compatibility:** `10%`

Active component weights are confidence-renormalized per candidate using `reliable_feature_coverage` and `emotional_reliability`, and `BaseVibeMode` falls back to `LEVEL_3_ACOUSTIC_CONTINUITY` when emotional evidence is absent.

## 4. Measured Held-Out Test Performance (`50` Stratified Seeds, `10` Steps)

- **Mean Anchor V/A Distance:** **`0.04668`** (95% CI `[0.04319, 0.05054]`) vs Phase 6 pairwise chaining **`0.10342`**, acoustic-only **`0.29137`**, random **`0.39311`**.
- **Max / Final Anchor Distance:** `0.08719` / `0.05071` (`target_region_violation_rate = 0.0`, vs `25.2%` acoustic-only and `42.8%` random).
- **Mean Acoustic / Transition Compatibility:** `0.73855` / `0.71877` (vs `0.57314` / `0.59848` emotion-only).
- **Unique Artists / Artist Repeats (per 10-track sequence):** `10.48` / `0.52` (vs `2.74` repeats for Phase 6 hybrid).
- **DEAM Human Annotation Proxy Only (`n = 24` DEAM sequences):** `0.27767` mean human anchor distance (`[0.24493, 0.31413]`) vs `0.30430` Phase 6 hybrid and `0.57485` random.
