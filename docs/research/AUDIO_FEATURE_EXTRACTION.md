# Acoustic, Spectral, Harmonic, Rhythmic & Temporal Feature Extraction

Modules: [spectral.py](../../research/src/features/spectral.py), [dynamics.py](../../research/src/features/dynamics.py), [harmonic.py](../../research/src/features/harmonic.py), [rhythmic.py](../../research/src/features/rhythmic.py), [temporal.py](../../research/src/features/temporal.py), [acoustic.py](../../research/src/features/acoustic.py)

## 1. Shared Single-Pass DSP Design

Each recording is decoded **once** (`22,050 Hz` mono float32) and converted **once** into `SharedSpectrogramContext` (`STFT magnitude/power` with `n_fft=2048, hop_length=512`, `64-band log-Mel` spectrogram, `20 MFCCs + ΔMFCCs`, and `frame_times`). All downstream descriptors slice these shared arrays, avoiding repeated audio decoding or redundant STFT passes.

## 2. Extracted Feature Groups (`212` Numeric Dimensions)

### Time-Domain & Loudness / Dynamics (`21` dims)

- Frame RMS (`rms_mean`, `rms_std`, `rms_median`, `rms_p10`, `rms_p90`, `rms_iqr`, `rms_min`, `rms_max`, `rms_db_mean`), `dynamic_range_db` (`P95 dB - P10 dB`), `peak_amplitude`, `crest_factor_linear`, `crest_factor_db`, `silence_ratio`, `opening_rms_db`, `closing_rms_db`, `ending_minus_opening_rms_db`, `zero_crossing_rate_mean`/`std`, `stereo_width_ratio`, `is_stereo_input`.
- **Scientific distinction:** RMS dB is purely physical waveform energy — **never** labeled perceptual LUFS and **never** treated as psychological arousal.

### Spectral & Timbral (`120` dims)

- `spectral_centroid` (`mean`, `std`, `median`), `spectral_bandwidth` (`mean`, `std`), `spectral_rolloff` (`mean`, `std` at 85%), `spectral_flatness` (`mean`, `std`), `spectral_flux` (`mean`, `std`, `p90`), `spectral_contrast` (`7` subbands × `mean/std` = `14`), `log_mel_band_mean/std_1..8` (`16` compact mel-band stats instead of saving raw full-resolution spectrograms), and **20 MFCCs** (`mean`, `std`, `delta_mean`, `delta_std` = `80`).

### Harmonic & Tonal (`44` dims)

- STFT-based HPSS (`harmonic_energy_ratio`, `percussive_energy_ratio`, `harmonic_to_percussive_ratio`), `chroma_entropy_mean`/`std`, `chroma_mean/std_1..12` (`24`), `tonnetz_mean/std_1..6` (`12`), plus Krumhansl-Schmuckler `estimated_key_index`, `estimated_mode_major`, `estimated_key_confidence` (explicitly marked unverified DSP heuristics).

### Rhythmic (`10` dims)

- `tempo_bpm`, `onset_strength` (`mean`, `std`, `max`), `onset_density_per_sec`, `beat_count`, `beat_interval_mean`, `beat_interval_std`, `rhythmic_regularity` (`1 / (1 + CV_IBI)`), and `tempo_stability` (`1 / (1 + IQR_local_tempo / max(30, bpm))`).
- Recordings with `percussive_energy_ratio < 0.15` or `< 3` detected beats are flagged `unreliable_rhythm_weak_percussion` (`processing_status: "partial"`). Beat tracking assumes steady meter/percussion and has lower reliability on ambient, rubato, or non-Western classical forms.

### Temporal Progression (`17` dims + `temporal_windows.parquet`)

- Compact window trajectory summaries (`5s` window / `2.5s` hop): `temporal_window_count`, `temporal_rms_db_std/range/slope`, `temporal_centroid_std/slope`, `temporal_flatness_slope`, `temporal_flux_window_p90`, plus **first-third vs middle vs final-third** contrasts (`third_rms_db_*`, `third_centroid_end_minus_start`, `third_flatness_end_minus_start`, `third_chroma_entropy_end_minus_start`).
- Relevance to **VYBE**: Enables **Stay in the Vibe** to match stable vs turbulent textures and **Go Deeper** to model musical intensity evolution across a song without abrupt timbre shocks.
