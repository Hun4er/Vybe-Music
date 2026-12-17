# Directional Transition Compatibility

Module: [transition_compatibility.py](../../research/src/recommendation/transition_compatibility.py)

## 1. Directional Segment Matching

Transition compatibility compares **Track A's closing 10 seconds** (`closing_*`) strictly against **Track B's opening 10 seconds** (`opening_*`), spanning standardized RMS energy/silence (`0.25`), timbre MFCC 1–8 (`0.25`), spectral centroid/flatness (`0.20`), harmonic chroma 1–12 (`0.15`), half/double-time closing-to-opening tempo/onset (`0.10`), and optional DEAM trajectory endpoints (`0.05`).

By construction, `score(A -> B) != score(B -> A)` whenever opening and closing textures differ (`125 / 125` sampled evaluation pairs exhibited directional asymmetry, mean delta `0.06774`, max delta `0.23491`).

## 2. Boundary Provenance & Confidence Caps

| Boundary Pair Classification | Transition Confidence | Semantic Meaning                                                                                               |
| ---------------------------- | --------------------: | -------------------------------------------------------------------------------------------------------------- |
| `true_boundary_pair`         |              **0.95** | Both seed & candidate are full-length DEAM songs (`56` tracks in corpus)                                       |
| `mixed_boundary_pair`        |              **0.65** | One full song, one excerpt clip                                                                                |
| `excerpt_boundary_pair`      |              **0.35** | Both tracks are `30s`/`45s` dataset excerpts (`2,746` tracks) — arbitrary fade cuts, **not** true song endings |
| `synthetic_boundary_pair`    |              **0.20** | Involves local CC0 test WAVs                                                                                   |

Phase 6 performs zero audio mixing, beat-matching, or crossfade playback; numerical boundary similarity does not prove subjectively seamless transitions without listening validation.
