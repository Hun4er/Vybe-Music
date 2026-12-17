# Bounded Sequence Planning (Greedy vs Beam Search)

**Modules:** [sequence_planner.py](../../research/src/recommendation/sequencing/sequence_planner.py), [beam_search.py](../../research/src/recommendation/sequencing/beam_search.py) | **Config:** [sequence.yaml](../../research/configs/sequence.yaml)

## 1. Architecture & Safeguards

Both Stay in the Vibe and Go Deeper evaluate multi-step lookahead sequences using immutable cloned `SessionStateModel` states (never mutating the caller's session):

- **Sequence objective:** $\text{score} = \frac{\sum_{t=0}^{H-1} \gamma^t s_t}{\sum_{t=0}^{H-1} \gamma^t}$ with discount factor $\gamma = 0.90$.
- **Per-step safety gates:** Candidates are ineligible for any step if `mode_compatibility_score < 0.35` (`min_individual_step_score`) or `transition_compatibility < 0.30` (`min_individual_transition_score`), preventing a high average from hiding a poor transition.
- **Pairwise LRU Cache:** `BaseVibeMode` caches full-corpus `score_candidates_vectorized` slices in an `OrderedDict` (max `256` entries).

## 2. Greedy vs Bounded Beam Search (`horizon = 3`, `beam_width = 5`, `branch = 10`)

| Cohort & Mode                         | Greedy Score | Beam Score | Greedy Latency (Mean / P95) | Beam Latency (Mean / P95) | Step-1 Diff Rate |
| ------------------------------------- | -----------: | ---------: | --------------------------: | ------------------------: | ---------------: |
| Validation `stay` (`n = 25`)          |    `0.86322` |  `0.86700` |      `72.15 ms / 131.56 ms` |   `291.01 ms / 388.50 ms` |          `36.0%` |
| Validation `deeper calmer` (`n = 25`) |    `0.81557` |  `0.82169` |      `97.45 ms / 129.95 ms` |   `366.31 ms / 433.88 ms` |          `64.0%` |
| Held-out Test `stay` (`n = 25`)       |    `0.86538` |  `0.86857` |     `109.14 ms / 128.06 ms` |   `324.88 ms / 387.72 ms` |          `44.0%` |

- **Decision (`default_planner: 'greedy'`):** Beam search meets its `< 2,000 ms` P95 engineering target (`387–434 ms` P95) and improves `discounted_sequence_score` by `+0.003` to `+0.006` (`0` budget overruns at `max_node_expansions = 120`, `runtime_budget_ms = 1500.0`). Because greedy already achieves `0.816–0.865` compatibility at ~`3–4x` lower latency (`~79–109 ms`), **`greedy` remains the default** with bounded `beam` available opt-in. Tight budget triggers automatically fall back to `greedy_budget_fallback`.
