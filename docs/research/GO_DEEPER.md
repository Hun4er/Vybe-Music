# Go Deeper Algorithm

**Module:** [go_deeper.py](../../research/src/recommendation/modes/go_deeper.py) | **Configs:** [vibe_modes.yaml](../../research/configs/vibe_modes.yaml), [progression.yaml](../../research/configs/progression.yaml)

## 1. Objective & Scientific Guardrails

`Go Deeper` gradually develops a listening session toward an explicit bounded musical or emotional objective. It explicitly rejects naive heuristics (never assuming lower valence means "deeper emotion", higher arousal means "better", or uncontrolled mood escalation).

- **Default Conservative Direction (`acoustic_immersion`):** When no direction is specified, explores compatible acoustic atmosphere (`acoustic_novelty_target = 0.72` around current track) while keeping emotional distance within `0.28` of the original anchor (`direction_valence_unit = 0.0`).
- **Dynamic Valence Disabled:** `confidence_guards.allow_dynamic_valence: false` is asserted at runtime; Phase 6 showed 2 Hz dynamic valence has low held-out track Pearson (`0.077`).

## 2. Supported Directions & Scoring Policy

- **Progression directions:** `acoustic_immersion` (default), `calmer` `(0.0, -1.0)`, `energetic` `(0.0, 1.0)`, `uplifting` `(1.0, 0.25)`, `reflective` `(-0.55, -0.835)` (explicit heuristic proxy), and `custom_target`.
- **Scoring weights (`go_deeper.weights`):**
  - Progression-target compatibility: **`30%`**
  - Current-song acoustic compatibility: **`25%`**
  - Transition compatibility: **`20%`**
  - Anchor compatibility: **`15%`**
  - Recent-context compatibility: **`10%`**
- **Safety Gates:** Candidates must satisfy `0.65 * acoustic + 0.35 * transition >= 0.45`, unweighted Euclidean consecutive step distance `<= 0.35 + 0.06` (`candidate_step_tolerance`), and unweighted Euclidean cumulative anchor displacement `<= 0.45 + 0.08` (`candidate_displacement_tolerance`) across **all** predicted-emotion candidates (no low-reliability bypass).
- **Confidence Fallback:** If anchor or current emotional reliability `< 0.50`, `GoDeeperMode` activates `LEVEL_3_ACOUSTIC_CONTINUITY` (up-weighting acoustic/transition compatibility) and `SessionManager` holds the current progression target rather than advancing on noisy predictions.

## 3. Held-Out Test Summary (`50` Stratified Seeds, `10` Steps, `moderate`)

| Direction            | Completion | Mean Target Error | Alignment Rate | Final Projection | Cum. Anchor Disp | Hard Boundary Violations | Acoustic / Transition |
| -------------------- | ---------: | ----------------: | -------------: | ---------------: | ---------------: | -----------------------: | --------------------: |
| `acoustic_immersion` |    `1.000` |         `0.05287` |              — |                — |        `0.05697` |                    `0.0` |   `0.73392 / 0.74715` |
| `calmer`             |    `1.000` |         `0.08365` |        `0.994` |        `0.36572` |        `0.37193` |                    `0.0` |   `0.71587 / 0.69027` |
| `energetic`          |    `1.000` |         `0.09879` |        `0.992` |        `0.30505` |        `0.31075` |                    `0.0` |   `0.73000 / 0.70544` |
| `uplifting`          |    `1.000` |         `0.09623` |        `0.992` |        `0.35442` |        `0.36447` |                    `0.0` |   `0.73030 / 0.69252` |
| `reflective`         |    `1.000` |         `0.06650` |        `0.994` |        `0.38434` |        `0.38612` |                    `0.0` |   `0.70448 / 0.69374` |
