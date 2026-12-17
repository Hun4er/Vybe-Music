# Transition-Compatible Boundary Features

Modules: [transition.py](../../research/src/features/transition.py), [segmentation.py](../../research/src/features/segmentation.py)

## 1. Purpose in Future Recommendation

Seamless **Stay in the Vibe** and **Go Deeper** sequencing depends on how Track A's closing passage meets Track B's opening passage. Phase 5 prepares compact opening/closing boundary representations (`transition_features.parquet`) without computing an O(N²) all-pairs similarity matrix, beat-matching, crossfading, or ranking.

## 2. Boundary Descriptors (`52` Feature Fields per Track)

Extracted over `opening` (`[0.0, opening_end]`, up to `10.0s`) and `closing` (`[closing_start, duration]`, up to `10.0s`):

- `*_rms_db_mean`, `*_rms_db_std`, `*_silence_ratio`
- `*_centroid_mean`, `*_flatness_mean`
- `*_onset_density`, `*_tempo_bpm`
- `*_mfcc_1..8_mean` (opening/closing timbral envelopes)
- `*_chroma_1..12_mean` (opening/closing harmonic key color)
- Optional DEAM emotional trajectory endpoints (`va_start_valence/arousal`, `va_end_valence/arousal`; `null` when unavailable)

## 3. Provenance & Honesty Guard

| `boundary_status` | `boundary_confidence` | Meaning                                                                                                                     |
| ----------------- | --------------------: | --------------------------------------------------------------------------------------------------------------------------- |
| `true_boundary`   |                `0.95` | Full song recordings (`DEAM` IDs `2001..2058`); genuine intro/outro transitions                                             |
| `dataset_excerpt` |           `0.25–0.35` | `DEAM` 45s excerpts (`1..2000`) & `FMA Small` 30s clips; cut points are excerpt boundaries, not original song intros/outros |
| `synthetic_test`  |                 `1.0` | Local CC0 development WAV fixtures                                                                                          |

Phase 6 transition scoring must filter or down-weight excerpt boundaries accordingly and must never assume numerical vector proximity guarantees subjectively pleasant transitions.
