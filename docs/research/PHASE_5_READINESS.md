# Phase 5 Readiness Report — Feature Extraction Input Contract

**Status:** **CONSUMED & COMPLETED BY PHASE 5** — See [PHASE_6_READINESS.md](PHASE_6_READINESS.md) and [PHASE_5_TEST_REPORT.md](../testing/PHASE_5_TEST_REPORT.md) for validated Phase 5 feature outputs (`2,802` approved real-music recordings extracted).

## 1. Phase 5 Input Contract (`phase5_feature_inputs.parquet`)

Location: `research/data/processed/phase5_feature_inputs.parquet`  
Contract manifest: `research/data/manifests/phase5_feature_input_contract.json` (`contract_version: 1.0.0`, `processing_version: 0.4.0`)  
SHA-256 checksum: `b0931e358c6706ead0438f50d716047a846d188b609e23eacb6d080d24b71858`

| Field                   | Type      | Purpose in Phase 5                                                                  |
| ----------------------- | --------- | ----------------------------------------------------------------------------------- |
| `research_track_id`     | `string`  | Provider-independent track key (`<dataset_id>:<source_track_id>`)                   |
| `recording_group_id`    | `string`  | Leakage-prevention recording group key                                              |
| `audio_path`            | `string`  | Verified local filesystem path (`DEAM` / `FMA Small` MP3 or `local_cc0_audio` WAV)  |
| `duration_seconds`      | `float64` | Decoded duration validated via `soundfile`                                          |
| `sample_rate`           | `int64`   | Detected source sample rate (`44100`, `48000`, `22050`, `16000`)                    |
| `audio_format`          | `string`  | Source encoding (`mp3` for 9,796 real recordings; `wav` for 4 test WAVs)            |
| `dataset_id`            | `string`  | Upstream dataset ID                                                                 |
| `license`               | `string`  | Per-dataset / per-track CC license terms                                            |
| `has_static_emotion`    | `bool`    | Whether verified static valence/arousal (`[-1, 1]`) exists                          |
| `has_dynamic_emotion`   | `bool`    | Whether verified 2 Hz dynamic emotion trajectory rows exist                         |
| `has_mood_tags`         | `bool`    | Whether mapped provisional VYBE mood tags exist                                     |
| `has_cultural_metadata` | `bool`    | Whether tradition-specific metadata exists (`0` currently while Saraga is deferred) |
| `split`                 | `string`  | Reproducible split (`train` / `validation` / `test`, `seed=42`)                     |
| `processing_version`    | `string`  | Pipeline version stamp (`0.4.0`)                                                    |

## 2. Validated Task Eligibility Counts (`9,800` Total Audio Rows)

| Phase 5 / Future Task                               | Eligible Recordings | Notes & Restrictions                                                                                                                                        |
| --------------------------------------------------- | ------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Acoustic feature extraction**                     |           **9,796** | Real music MP3s (`1,802` DEAM + `7,994` FMA Small); excludes `4` synthetic `local_cc0_audio` WAVs                                                           |
| **Audio embedding generation**                      |           **9,796** | Real music recordings only; run single-stream or max 2 CPU workers within `<= 4.0 GB` RSS                                                                   |
| **Supervised static emotion prediction**            |           **1,802** | DEAM human static ratings (`[1, 9]` normalized to `[-1, 1]`) — `train: 1,261`, `val: 270`, `test: 271`                                                      |
| **Supervised dynamic emotion prediction**           |           **1,802** | `129,995` aligned 2 Hz temporal rows (`0` orphans, `0` cross-split leakage)                                                                                 |
| **Mood classification with real audio**             |               **0** | MTG-Jamendo `100` pilot rows are metadata-only (`audio_available: false`); requires MTG-Jamendo audio approval if pursued                                   |
| **Mood classification (metadata + local CC0)**      |             **104** | `100` MTG-Jamendo metadata + `4` synthetic CC0 WAVs (not suitable for supervised real audio training)                                                       |
| **Cross-cultural language-tagged audio evaluation** |              **77** | FMA Small / DEAM real-audio subset carrying non-English, non-unknown ISO-639 codes (`es`, `fr`, `ru`, `de`, `sw`, `el`, `pt`, `bg`, `ar`, `tr`, `cs`, `it`) |
| **Metadata-only recommendation / tag research**     |             **100** | MTG-Jamendo Mood/Theme TSV metadata subset                                                                                                                  |

> **Important Scope Boundaries:**
>
> - **No zero-valued emotion defaults:** All `7,994` FMA Small and `100` MTG-Jamendo tracks keep `valence = null` and `arousal = null`. Only `1,802` DEAM tracks enter supervised affect training.
> - **Hindi, Bollywood, & Indian Classical Coverage Gap:** Real Hindi/Bollywood audio remains `0` tracks in the corpus, and `saraga_hindustani` acquisition was deferred after `801,112,064` bytes (`saraga1.5_hindustani.zip.part`). Models trained on DEAM/FMA Small cannot yet claim generalization to Indian or Bollywood music without explicit cross-cultural evaluation later.

## 3. Recommended Phase 5 Execution Safeguards

- Sample rate heterogeneity exists (`44,100 Hz`: `9,347`; `48,000 Hz`: `431`; `22,050 Hz`: `21`; `16,000 Hz`: `1`): Phase 5 feature extractors must resample dynamically in memory per extractor rather than writing duplicated WAV trees onto disk.
- Keep `OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, single-file audio decoding, batch checkpoints, `<= 4.0 GB` process-tree RSS limit, `>= 2.0 GB` available RAM floor, and `PipelineLock` active.
- Host headroom measured after Phase 4 completion: **185.14 GiB** free on `C:` (`19.66 GiB` occupied by `research/data/`).
