# Phase 6 Readiness Report — Feature Input Contract

**Status:** **CONSUMED & COMPLETED BY PHASE 6** — See [PHASE_7_READINESS.md](PHASE_7_READINESS.md) and [PHASE_6_TEST_REPORT.md](../testing/PHASE_6_TEST_REPORT.md) for verified Phase 6 emotion models, hybrid scoring, ablation diagnostics, and benchmarks.

## 1. Unified Feature Contract (`phase6_feature_inputs.parquet`)

- **Artifact Path:** `research/data/features/unified/phase6_feature_inputs.parquet` (`10.56 MiB`, **`2,802` rows × `492` columns**)
- **Contract Manifest:** `research/data/features/manifests/phase6_feature_input_contract.json` (`contract_version: 1.0.0`, `feature_schema_version: 1.0.0`, `extraction_pipeline_version: 0.5.0`)
- **Verified Checksums (SHA-256):**
  - `phase6_feature_inputs.parquet`: `a2b1d371b9989ff4acac2810950c19f7937416d68df22fd98ad6500b820d689f`
  - `normalization_params.json`: `c9e8c8d6422d1842934156c8725f565d74c3af3e47939d3364a9a18ee9ffc1a5`
  - `pca_params.json`: `72ccd4181caa56df6ab99eaee553263fefaa0a65283ed079ab877c822a9303bc`

## 2. Preserved Dataset Split Breakdown (Zero Leakage)

| Dataset                             |     Train | Validation |    Test |     Total | Human Emotion Targets                                    |
| ----------------------------------- | --------: | ---------: | ------: | --------: | -------------------------------------------------------- |
| `deam`                              |     1,261 |        270 |     271 | **1,802** | Static (`1,802`) + 2 Hz dynamic (`129,995` aligned rows) |
| `fma_small` (Approved 1,000 cohort) |       791 |         78 |     131 | **1,000** | Strictly `null` (`annotation_namespace: "unavailable"`)  |
| **Total Unified Phase 6 Inputs**    | **2,052** |    **348** | **402** | **2,802** | `1,802` labeled / `1,000` unlabeled acoustic             |

- Scalers (`normalization_params.json`) and `PCA-32` (`pca_params.json`, **`74.9102%`** explained variance) were fitted strictly on the **`2,052` training rows** (`0` constant columns, `0` NaN/Inf, zero emotion targets inside acoustic input vectors).

## 3. Verified Phase 6 Capability Matrix

| Downstream Phase 6 Research Task                       | Eligible Real Tracks | Provenance & Quality Notes                                                                              |
| ------------------------------------------------------ | -------------------: | ------------------------------------------------------------------------------------------------------- |
| **Acoustic / Timbral / Spectral Similarity**           |            **2,802** | Full 212-dim standardized + 32-dim PCA baseline (`1,642` clean valid + `1,160` weak-percussion partial) |
| **Harmonic Compatibility**                             |            **2,802** | Chroma (`12`), Tonnetz (`6`), HPSS ratios, & unverified Krumhansl key estimates w/ confidence           |
| **Rhythmic Compatibility (High-Confidence Beats)**     |            **1,642** | Filters out `1,160` recordings flagged `unreliable_rhythm_weak_percussion`                              |
| **Emotional Similarity & Supervised Emotion Modeling** |            **1,802** | Complete DEAM corpus (`1,261 / 270 / 271` splits) + `129,995` causal 2s aligned temporal windows        |
| **Transition Compatibility (True Song Boundaries)**    |               **56** | DEAM full-length songs (`>= 60s`) with authentic intro/outro boundaries (`boundary_confidence: 0.95`)   |
| **Transition Compatibility (Excerpt Boundaries)**      |            **2,746** | DEAM 45s & FMA 30s clips (`boundary_status: "dataset_excerpt"`) — down-weight/flag in Phase 6           |
| **Pretrained Neural Audio Embeddings**                 |     **0 (Deferred)** | `MERT-v1-95M` / `OpenL3` / `YAMNet` explicitly deferred by owner; Approach A `engineered_pca_v1` active |

## 4. Remaining Scope & Research Caveats for Phase 6

- **Hindi, Bollywood & Indian Cross-Cultural Gap:** Zero real Hindi/Bollywood audio exists in the extracted feature store; `saraga_hindustani` remains paused/deferred.
- **Unextracted FMA Balance:** `6,994` additional `fma_small` tracks remain validated in Phase 4 (`phase5_feature_inputs.parquet`) and can be appended later via `--resume` if Phase 6 needs larger acoustic catalog scale.
- **No Recommendation Logic Built Yet:** Nearest-neighbor scoring, emotion model training, Stay in the Vibe, Go Deeper, and session-aware ranking begin strictly in **Phase 6** after owner approval.
