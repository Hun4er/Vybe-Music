# Phase 7 Mode Evaluation, Ablation & Dataset Exposure Investigation

**Outputs:** [phase7_validation_experiments.json](../../research/data/evaluation/phase7_validation_experiments.json), [phase7_test_evaluation.json](../../research/data/evaluation/phase7_test_evaluation.json), [phase7_bias_investigation.json](../../research/data/evaluation/phase7_bias_investigation.json)

> **Split Reuse Transparency Note:** Both held-out `DEAM` (`271`) and `FMA Small` (`131`) test splits were previously evaluated in Phase 6. Phase 7 tuned configurations solely on the `validation` split (`n = 40` stratified seeds) and ran locked configurations **once** on `50` held-out `test` seeds (`25` DEAM + `25` FMA Small). No human listening evaluations have been executed yet.

## 1. Held-Out Stay in the Vibe vs Baselines (`50` Test Seeds, `10` Steps, `greedy`)

| Strategy                  | Mean Anchor Dist [95% CI]      | Max Anchor Dist | Acoustic Compat | Transition Compat | Region Violations | Artist Repeats | Human DEAM Proxy Dist (`n=23–25`) |
| ------------------------- | ------------------------------ | --------------: | --------------: | ----------------: | ----------------: | -------------: | --------------------------------: |
| `random_eligible`         | `0.39311` `[0.365, 0.422]`     |       `0.75134` |       `0.54607` |         `0.54787` |           `42.8%` |         `0.14` |                         `0.57485` |
| `acoustic_only_baseline`  | `0.29137` `[0.262, 0.324]`     |       `0.54254` |       `0.80940` |         `0.71629` |           `25.2%` |         `2.90` |                         `0.46016` |
| `emotion_only_baseline`   | `0.02408` `[0.021, 0.028]`     |       `0.04254` |       `0.57314` |         `0.59848` |            `0.0%` |         `0.44` |                         `0.28062` |
| `phase6_hybrid_baseline`  | `0.10342` `[0.091, 0.118]`     |       `0.17718` |       `0.77307` |         `0.74238` |            `0.8%` |         `2.74` |                         `0.30430` |
| **`stay_in_vibe_greedy`** | **`0.04668`** `[0.043, 0.051]` |   **`0.08719`** |   **`0.73855`** |     **`0.71894`** |        **`0.0%`** |     **`0.52`** |    **`0.27767`** `[0.245, 0.314]` |

- `stay_in_vibe_greedy` halves anchor drift vs pairwise Phase 6 chaining (`0.04668` vs `0.10342`), keeps region violations at `0.0%`, reduces artist repeats by `5.3x` (`0.52` vs `2.74`), preserves `0.739` acoustic & `0.719` transition compatibility (unlike `emotion_only` at `0.573 / 0.598`), and achieves the lowest DEAM human-annotation proxy drift (`0.27767`).

## 2. Validation Ablations (`20` Val Seeds) & Progression Strength Sweep (`20` Val Seeds)

- **`no_anchor`:** `mean_anchor_dist` more than doubles from `0.05965` (`default`) to `0.11547` (`final_anchor_dist` jumps `0.08450 -> 0.14084`).
- **`no_diversity_repetition`:** Artist repeats jump `0.30 -> 1.10`; unique artists drop `10.70 -> 9.90`.
- **`no_transition`:** `mean_transition_compat` drops `0.70889 -> 0.68578`.
- **`no_drift_control`:** `mean_anchor_dist = 0.04540` vs `0.05965` (`default`) because greedy steps naturally remain inside `0.22`, so `drift_control` serves as an outlier safety pull-back rather than altering well-centered sequences.
- **Strength sweep (`gentle 0.05` -> `moderate 0.10` -> `strong 0.15`):** On `calmer` (`n = 20`), `max_consecutive_displacement` scales strictly cleanly (`0.08062 -> 0.12170 -> 0.16123`) while `boundary_violation_count = 0.0` across all three; similarly on `energetic` (`0.08219 -> 0.12606 -> 0.16566`).

## 3. Dataset Exposure Investigation (`phase7_bias_investigation.json`, `50` Test Seeds)

| Corpus / Variant                            | DEAM Exposure (%) | FMA Exposure (%) | Mean Acoustic Compat | Mean Anchor Dist |
| ------------------------------------------- | ----------------: | ---------------: | -------------------: | ---------------: |
| Corpus Baseline Share (`1,802 / 1,000`)     |          `64.31%` |         `35.69%` |                    — |                — |
| `stay` Baseline Top-10                      |           `53.2%` |          `46.8%` |            `0.69618` |        `0.04625` |
| `reduced_loudness_weight` (`dynamics=0.05`) |           `54.6%` |          `45.4%` |            `0.69193` |        `0.04453` |
| `balanced_acoustic_groups` (`all=0.20`)     |           `53.0%` |          `47.0%` |            `0.71005` |        `0.04601` |
| `strict_reliability_weighting`              |           `54.8%` |          `45.2%` |            `0.69889` |        `0.04757` |

- **Empirical observation:** On stratified `50/50` DEAM+FMA seeds (`25` DEAM + `25` FMA), Stay in the Vibe top-10 balances closely (`53.2%` DEAM / `46.8%` FMA vs `56.2% / 43.8%` in 10-step Stay sequences), whereas un-stratified DEAM-heavy seed mixes elevate DEAM exposure (`80.5%` on validation 20-seed pool) due to DEAM's quieter homogeneity (`-21.084 dB` mean RMS, `4.88%` OOD) vs FMA's noisier diversity (`-16.775 dB` RMS, `13.10%` OOD). Equal dataset quotas remain intentionally disabled.
