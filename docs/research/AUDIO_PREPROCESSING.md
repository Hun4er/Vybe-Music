# Phase 5 Audio Preprocessing & Segmentation

Modules: [audio_loader.py](../../research/src/features/audio_loader.py), [segmentation.py](../../research/src/features/segmentation.py)  
Configuration: [features.yaml](../../research/configs/features.yaml)

## 1. Audio Loading & Signal Integrity

- **Read-only local source audio:** Only locally verified Phase 4 audio paths (`DEAM` MP3, `FMA Small` MP3, and `local_cc0_audio` WAV) are decoded via streaming `soundfile.SoundFile` blocks. Original files remain unmodified.
- **Unnormalized dynamics & stereo separation:** Before mono mixdown, `load_audio_for_analysis` checks `np.isfinite`, computes peak amplitude, clipping ratio (`|x| >= 0.999`), and `stereo_width_ratio = RMS(side) / RMS(mid)` when `channels >= 2`. Peak amplitude is **never** normalized away prior to RMS/loudness extraction.
- **Configurable resampling:** Native streams (`44,100 Hz`, `48,000 Hz`, `22,050 Hz`, `16,000 Hz`) are resampled in-memory to `analysis_sample_rate: 22050` Hz via `soxr_hq` without creating duplicated WAV copies on disk.
- **Silence & duration guards:** Files shorter than `1.0s` or containing non-finite samples fail explicitly; silent/near-silent tracks (`RMS < 0.0005`) are flagged (`near_silent_audio`) rather than disguised.

## 2. Deterministic Segmentation Strategy

| Segment Type                 | Default Config                       | Boundary & Short-File Safeguards                                                                                                |
| ---------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| **Sliding Temporal Windows** | `5.0s` window, `2.5s` hop            | Recordings shorter than `5.0s` yield a single `[0, duration]` window; end frames clamp to exact `duration_seconds`.             |
| **Transition Boundaries**    | Up to `10.0s` opening & closing      | Span clamps to `min(10.0, max(0.5, duration / 2))` so short tracks avoid artificial full overlap.                               |
| **Emotion-Aligned Windows**  | `2.0s` causal context `[t - 2.0, t]` | Strictly bounded to `[0, duration_seconds]`; causal windowing avoids future-audio leakage at dynamic annotation timestamps `t`. |

## 3. Recording Completeness Classification

- `true_boundary`: Full songs (`DEAM` IDs `2001..2058`, duration `>= 60s`).
- `dataset_excerpt`: Truncated clips (`DEAM` `1..2000` 45s excerpts, `FMA Small` 30s clips) whose ends must **not** be mistaken for real song fades/outros.
- `synthetic_test`: Local CC0 development WAV tones (`local_cc0_audio`).
