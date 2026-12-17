# Phase 7 Performance Benchmarks & Resource Consumption

**Artifact:** [phase7_benchmarks.json](../../research/data/evaluation/phase7_benchmarks.json)  
Host: Windows, `15.25 GB` RAM, `12` logical CPUs, Python `3.12.10` CPU-only (`1` worker, `OMP_NUM_THREADS=1`).

## 1. Latency Measurements (`50` Single-Step / `25` Sequence / `20` 10-Step Runs)

| Operation                                               |     Mean (ms) | Median (ms) |      P95 (ms) |  Max (ms) | Target       | Status   |
| ------------------------------------------------------- | ------------: | ----------: | ------------: | --------: | ------------ | -------- |
| Cold load (`VibeModeEngine.from_base_dir`)              |     `321.673` |           — |             — |         — | —            | Measured |
| **Warm Stay Single-Step (`n = 50`, `top_k = 10`)**      |  **`29.998`** |    `27.582` |  **`40.953`** | `102.084` | `< 250 ms`   | **PASS** |
| **Warm Go Deeper Single-Step (`n = 50`, `top_k = 10`)** |  **`29.481`** |    `27.164` |  **`36.270`** |  `91.557` | `< 250 ms`   | **PASS** |
| Warm 3-Step Greedy Sequence (`n = 25`)                  |      `78.936` |    `81.018` |      `99.394` | `100.783` | `< 2,000 ms` | **PASS** |
| **Warm 3-Step Beam Search (`n = 25`, `width = 5`)**     | **`338.674`** |   `345.626` | **`406.624`** | `435.448` | `< 2,000 ms` | **PASS** |
| Warm 10-Step Greedy Simulation (`n = 20`)               |     `268.409` |   `264.040` |     `315.245` | `318.749` | —            | **PASS** |
| `SessionStateModel` JSON Round-Trip (`n = 25`)          |       `0.139` |     `0.124` |       `0.166` |   `0.414` | —            | **PASS** |

## 2. Resource & Storage Profile

- **Benchmark Peak RSS:** **`462.80 MB`** (`11.3%` of `4,096 MB` ceiling); available RAM **`4.96 GB`** (`>= 2.0 GB`).
- **Full Validation + Test + Bias Evaluation Peak RSS (`250.553s`):** **`488.29 MB`** (`11.9%` of ceiling); available RAM **`5.12 GB`**.
- **Phase 7 Artifacts:** `phase7_validation_experiments.json` (`29,265 B`), `phase7_test_evaluation.json` (`27,600 B`), `phase7_bias_investigation.json` (`2,082 B`), `phase7_benchmarks.json` (`1,305 B`), `phase8_mode_contract.json` (`72,096 B`), and 2 diagnostic charts (`80,976 B`). Free space on `C:`: **`187.38–187.77 GiB`**. Zero audio re-decoding occurred.
