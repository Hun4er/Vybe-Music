# Phase 9 Human Listening Evaluation Protocol

**Blank Schema Artifact:** [human_listening_eval_template.csv](../../research/data/manifests/human_listening_eval_template.csv) (`0` rows — no synthetic ratings generated)

## 1. Objective

Phase 6 and Phase 7 contain **`0` genuine human listening ratings**. Proxy V/A distance experiments validate computational cohesion on DEAM only; they do not establish listener enjoyment or subjective emotional depth.

## 2. Blinded Experimental Design

1. **Randomized Presentation:** Present 10-track sequences per seed in randomized order (`blinded_condition_label` hiding `stay_greedy`, `deeper_calmer`, `phase6_hybrid`, `random_eligible`).
2. **Evaluated Dimensions (`1–5` Likert scales):**
   - `atmosphere_consistency_1to5`: Did the sequence hold a coherent vibe?
   - `emotional_progression_naturalness_1to5`: For Go Deeper, did shifts feel gradual and natural?
   - `acoustic_compatibility_1to5`: Did instrumentation, tempo, and texture fit?
   - `transition_smoothness_1to5`: Were song-to-song boundaries natural? (Evaluated specifically over the `56` true full-song boundaries vs `dataset_excerpt` slices!)
   - `perceived_repetition_1to5`: Reverse-scored artist/sound monotony check.
3. **Licensing Guardrail:** Internal research audio (`DEAM`, `FMA Small`) is never publicly redistributed outside permitted research evaluation environments.
