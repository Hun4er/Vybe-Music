# Dynamic Catalog Strategy (Two-Partition Design)

VYBE expands its acoustic recommendation corpus cleanly without mutating or invalidating Phases 4–8 benchmark reproducibility.

## Two Separate Partitions

### 1. Immutable Research Baseline Partition (`2,802` Recordings)

- Stored under `research/data/features/` and `research/data/predictions/`.
- Preserves the frozen `1,802` DEAM + `1,000` FMA Small recordings, official train/validation/test splits, trained Phase 6 `HistGradientBoostingRegressor` models, and `2,797` local-playable / `5` `Sampling Plus` audit state.
- Transition boundary standardization (`tr_mean`, `tr_std`) in `FeatureRepository.load()` is computed strictly across the `2,802` baseline tracks before loading dynamic entries, keeping all baseline-to-baseline transition scores invariant.

### 2. Dynamic Expansion Partition (`research/data/dynamic_catalog/`)

- Versioned snapshots under `data/dynamic_catalog/versions/<version_id>/` governed atomically by `data/dynamic_catalog/catalog_manifest.json`.
- Stores compatible `212`-dim raw features, frozen `212`-dim normalized features, frozen `PCA-32` embeddings, transition boundary descriptors, frozen static valence/arousal + OOD predictions (`human_valence = None`, `has_human_emotion = False`), and license/provider provenance (`active`, `revoked`, `revocation_reason`).
- Boundary provenance distinguishes `fma_small` 30-second `dataset_excerpt` (`0.25`) from verified full-length external CC recordings (`true_boundary` when `is_full_track=True` and `duration >= 60s`).

## Smoke-Test Pilot Results (`5` Newly Processed CC FMA Small Recordings)

All `5` tracks were selected from previously unprocessed local `fma_small` files (`0 MB` additional downloads, `0` overlap with the `2,802` baseline, `0` `Sampling Plus` tracks):

| Track ID        | Title              | License                                         | Valence | Arousal | OOD Warning | Reliability Tier | Wall Time (ms) |
| --------------- | ------------------ | ----------------------------------------------- | ------: | ------: | ----------- | ---------------- | -------------: |
| `fma_small:2`   | Food               | Attribution-NonCommercial-ShareAlike 3.0 Intl   |  0.3162 |  0.2338 | `false`     | `high`           |      `6392.06` |
| `fma_small:5`   | This World         | Attribution-NonCommercial-ShareAlike 3.0 Intl   |  0.2131 |  0.2294 | `false`     | `moderate`       |      `5869.75` |
| `fma_small:140` | Queen Of The Wires | Attribution-Noncommercial-No Derivative Works 3 | -0.1180 | -0.2557 | `false`     | `moderate`       |      `6002.91` |
| `fma_small:141` | Ohio               | Attribution-Noncommercial-No Derivative Works 3 | -0.1812 | -0.2621 | `false`     | `moderate`       |      `6030.40` |
| `fma_small:148` | Blackout 2         | Attribution-Noncommercial-Share Alike 3.0 US    |  0.1457 | -0.2333 | `true`      | `low`            |      `5965.73` |

- **Post-Ingestion Catalog Totals (`dyn_20261218T084945Z_308be5`):**
  - `baseline_count`: `2,802`
  - `dynamic_count`: `5`
  - `corpus_size`: `2,807`
  - `playable_count`: `2,802` (`2,797` baseline + `5` dynamic)
- **Seed & Candidate Behavior:** All `5` recordings act as valid **Stay in the Vibe** and **Go Deeper** (`calmer`) seeds and appear as eligible candidates, while baseline-to-baseline compatibility scores remain invariant (`before_scores == after_scores`).
