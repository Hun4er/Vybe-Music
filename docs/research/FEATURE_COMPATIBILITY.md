# Acoustic & Emotional Feature Compatibility Specification

VYBE's dynamic expansion guarantees **exact representation compatibility** between newly analyzed recordings and the immutable Phase 5/6 research cohort (`2,802` recordings). Dynamic recordings never refit scalers, PCA matrices, or emotion regression weights.

## 1. Frozen Normalization Transformation Audit

- **Artifact:** `research/data/features/manifests/normalization_params.json` (`sha256: c9e8c8d6422d1842934156c8725f565d74c3af3e47939d3364a9a18ee9ffc1a5`)
- **Audit Report:** `research/data/features/manifests/normalization_audit_v1.json`
- **Provenance & Constraints:**
  - `normalization_version`: `1.0.0` (`method: standard`)
  - `fitted_on_splits`: `["train"]` (`train_row_count: 2,052`)
  - `excluded_datasets_from_fit`: `["local_cc0_audio"]`
  - `feature_count`: `212` alphabetical acoustic/temporal columns
  - `log1p_column_count`: `21` non-negative skewed columns transformed via `log1p(max(0, x))` prior to z-score
  - `constant_columns`: `[]` (`0` zero-variance columns; `stds` strictly positive and finite)
- **Full-Corpus Parity Check (`2,802` rows × `212` dims):**
  - `max_abs_error`: `0.0`
  - `mae`: `0.0`
  - `rmse`: `0.0`
  - `tolerance`: `1e-9` (**PASSED**)

## 2. Frozen PCA-32 Transformation Reconstruction

- **Persisted Artifacts:**
  - Weights (`.npz`): `research/data/features/manifests/pca_v1_frozen_model.npz` (`sha256: 2c7f80c9f2df69847f090a39f696628e179bad33f04e0d2fe789777754c63216`)
  - Metadata & Provenance: `research/data/features/manifests/pca_v1_frozen_model.json`
- **Configuration & Reproducibility:**
  - `embedding_model_version`: `engineered_pca_v1`
  - `transformation_version`: `1.0.0`
  - `feature_schema_version`: `1.0.0`
  - `n_components`: `32`, `svd_solver`: `auto`, `whiten`: `false`, `random_state`: `42`
  - `fit_split`: `train` (`training_row_count: 2,052`, excluding `local_cc0_audio`)
  - `explained_variance_ratio_sum`: `0.749102`
  - Runtime stack: `numpy 2.2.6`, `pandas 2.3.3`, `scikit-learn 1.6.1`, `librosa 1.0.1`
- **Full-Corpus Parity Check (`2,802` rows × `32` dims vs `baseline_pca_v1.parquet`):**
  - `max_abs_error`: `0.0` (requirement `< 1e-6`)
  - `mae`: `0.0`
  - `rmse`: `0.0`
- **Reproducibility Procedure:** Run `python -m src.features.transforms` inside `research/` (`verify_frozen_normalization` + `reconstruct_and_persist_frozen_pca`), then load via `FrozenFeatureTransformer.load(base_dir)` which enforces SHA-256 verification on `.npz` weights and exact `feature_order` alignment before transforming any vector.

## 3. Existing-Recording Re-Extraction Parity (`4` Real Tracks)

Four already-indexed recordings (`deam:10`, `deam:1000`, `fma_small:10`, `fma_small:100478`) were decoded from scratch through `DynamicAcousticExtractor` without mutating any baseline Parquet file:

| Track ID           | Dataset     | Raw 212 Max Diff | Norm 212 Max Diff | PCA-32 Max Diff | Transition Max Diff | V / A Pred Diff | Flags & OOD Match |
| ------------------ | ----------- | ---------------: | ----------------: | --------------: | ------------------: | --------------: | ----------------- |
| `deam:10`          | `deam`      |       `1.53e-05` |        `9.62e-07` |      `4.17e-07` |          `1.91e-06` |   `0.0` / `0.0` | Exact match       |
| `deam:1000`        | `deam`      |       `1.53e-05` |        `8.11e-07` |      `3.58e-07` |          `1.91e-06` |   `0.0` / `0.0` | Exact match       |
| `fma_small:10`     | `fma_small` |       `7.63e-06` |        `2.38e-06` |      `4.99e-07` |          `9.54e-07` |   `0.0` / `0.0` | Exact match       |
| `fma_small:100478` | `fma_small` |       `3.81e-06` |        `9.18e-07` |      `4.77e-07` |          `3.81e-06` |   `0.0` / `0.0` | Exact match       |

Minor ~`1e-5` / `1e-6` acoustic feature differences stem solely from float32 vs float64 Parquet serialization round-tripping; frozen HGB valence & arousal predictions matched to `0.0` across all 4 recordings.

## 4. Preserved AcousticBrainz Live Probe Evidence (Checkpoint 2 Reference Tracks)

HTTP `200` on AcousticBrainz provides pre-2022 Essentia descriptors (`CC0 1.0`, `musicbrainz`/legacy JSON), **never** equivalent to VYBE's 212-dim normalized space or HGB valence/arousal predictions, and is intentionally deferred to a separate partial-feature scorer in **Checkpoint 4**:

| Track                     | Verified MBID                                                                            | Artists                                    | ISRC                           | MB Status          | AB `/low-level` & `/high-level` | Observed AB Musical Descriptors                                                     | Usage & Level 2 Status                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------ | ------------------ | ------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| _Phir Mohabbat_           | `dd3415e6-cc1d-4034-a395-3c51d4ffa5e3`                                                   | Mohammed Irfan, Mithoon, Saim Bhat, Arijit | `INS181101313`                 | 200                | **200** / **200**               | `bpm=99.92`, `C/minor`, 18 high-level mood/timbre/genre                             | CC0 partial features (`LEVEL_2_PARTIAL_FEATURES`); Go Deeper disabled; audio blocked                                               |
| _Tum Hi Ho_               | `3e5bc764-dfa4-454d-a2a9-0ee84ae35db2`                                                   | Arijit Singh                               | `INS181303031`, `USLZJ1609963` | 200                | **200** / **200**               | `bpm=93.95`, `F/minor`, 18 high-level classifiers                                   | CC0 partial features (`LEVEL_2_PARTIAL_FEATURES`); Go Deeper disabled; audio blocked                                               |
| _Hoshwalon Ko Khabar Kya_ | `c768ffb7-5058-4ae5-98bf-441bcb1da2a9`                                                   | Jagjit Singh (from prior MB search)        | `INT109900176` (prior probe)   | 503 retry          | **200** / **200**               | `bpm=94.69`, `F#/major`, 18 high-level classifiers                                  | CC0 partial features (`LEVEL_2_PARTIAL_FEATURES`); MB transient 503 handled safely                                                 |
| _Toh Phir Aao_            | `33bec2f1-f260-465c-9a15-33e3cb3834cc`                                                   | Mustafa Zahid                              | `INW262200034`                 | 200                | **404** / **404**               | None in AcousticBrainz                                                              | Requires `LEVEL_3_METADATA` (Last.fm fallback when configured)                                                                     |
| _Koi Fariyaad_            | `200f9f30-1213-4bab-ab17-12b5a34f6dbc` (+2 studio dups, `88a804b5...` B Praak Unplugged) | Jagjit Singh (`len_ms ~ 540s`)             | Not in minimal query           | **200** (`4` hits) | **404** / **404**               | Multi-candidate Jagjit Singh studio hits vs B Praak Unplugged (`189s`); no AB entry | Ambiguous studio disambiguation handled via `AMBIGUOUS` rule; unplugged separated by duration/variant; falls to `LEVEL_3_METADATA` |

---

## 5. Checkpoint 4: Level 2 AcousticBrainz Partial-Feature Schema (`ab_partial_v1`)

Audited and implemented in [acousticbrainz.adapter.js](file:///c:/Project/Vybe%20Music/server/src/providers/acousticbrainz/acousticbrainz.adapter.js) and [level2PartialScorer.service.js](file:///c:/Project/Vybe%20Music/server/src/services/level2PartialScorer.service.js).

### 5.1 Deterministic Submission Selection Policy

AcousticBrainz hosts multiple user-contributed Essentia submissions per MBID (`submission_count=1` on _Phir Mohabbat_ and _Hoshwalon Ko Khabar Kya_, `submission_count=4` on _Tum Hi Ho_). Because different Essentia builds/uploads (`2.1-beta1`, `2.1-beta2`, `2.1-beta4`) are not safely averageable, VYBE enforces **`submissionPolicy: "earliest_canonical_n0"`**, querying `/api/v1/:mbid/count`, `/low-level?n=0`, and `/high-level?n=0`.

### 5.2 Group Definitions, Units & Availability Masks

| Group Name    | Extracted Descriptors & Units                                                                                                                                     | Core Weight          | Availability Condition                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------- |
| `timbre`      | `mfccMean[0..12]` (`lowlevel.mfcc.mean` 13 coeffs), `timbreBrightProb`                                                                                            | `0.28`               | `>= 13` finite MFCC coefficients                         |
| `spectral`    | `spectralCentroidMean` (Hz), `spectralFluxMean`, `spectralRolloffMean` (Hz), `dissonanceMean`, `pitchSalienceMean`                                                | `0.22`               | `>= 2` non-null spectral descriptors                     |
| `rhythm`      | `bpm` (beats/min), `onsetRate` (events/sec), `danceabilityScore` (`[0..3]` raw Essentia scale)                                                                    | `0.20`               | Finite `bpm > 0`                                         |
| `dynamics`    | `averageLoudness` (Essentia `[0..1]` integrated scale, distinct from LUFS), `dynamicComplexity` (dB proxy)                                                        | `0.15`               | `averageLoudness != null \|\| dynamicComplexity != null` |
| `tonal`       | `key` (`C`..`B`), `keyIndex` (`0..11`), `scale` (`major`/`minor`), `scaleMajor` (`0/1`), `keyStrength`, `chordsChangesRate` (`1/sec`)                             | `0.15`               | Valid `keyIndex` and `major`/`minor` scale               |
| `legacyMoods` | `moodAcoustic`, `moodElectronic`, `moodHappy`, `moodSad`, `moodRelaxed`, `moodAggressive`, `moodParty`, `voiceProb`, `danceableProb` (`isLegacyWesternSvm: true`) | **`0.0` (excluded)** | Informational audit field only                           |

Each parsed record carries explicit availability masks (`availableCoreGroups`, `missingCoreGroups`, `coreGroupCoverage`), `compatibleWithVybe212: false`, `provenance` (`essentiaVersion`, `extractor`, `highlevelModelsVersion`, `codec`, `sampleRate`, `lengthSeconds`), and requires `>= 3 / 5` shared groups for pairwise comparison.

### 5.3 Empirical Justification for Excluding Legacy Mood SVMs & Go Deeper

Inspecting live high-level output on _Hoshwalon Ko Khabar Kya_ (`mbid: c768ffb7-5058-4ae5-98bf-441bcb1da2a9`, `essentia 2.1-beta4 / gaia 2.4.5`) showed Essentia's Western-trained SVMs classifying Jagjit Singh's reflective/melancholic ghazal as:

- `mood_happy`: **`happy` (`0.601`)**
- `mood_sad`: **`not_sad` (`0.532`, i.e., `sad = 0.468`)**
- `mood_party`: **`party` (`0.535`)**

Therefore, VYBE assigns **`legacyMoods` weight `0.0`**, sets `compatibleWithVybe212: false`, never feeds AcousticBrainz descriptors into VYBE's 212-dim models, and strictly disables **Go Deeper** at Level 2.
