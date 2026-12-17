# VYBE Phase 6 Model Card — `static_emotion_best` (`v0.6.0`)

- **Model IDs:** `static_emotion_best_valence_0.6.0`, `static_emotion_best_arousal_0.6.0` (manifests in `research/models/manifests/`)
- **Algorithm:** `HistGradientBoostingRegressor` (`max_iter=120`, `max_depth=6`, `learning_rate=0.05`, `l2_regularization=1.0`, `random_state=42`)
- **Input Representation:** `full_212_mixed` (`212` Phase 5 standardized acoustic features; zero target or emotion columns)
- **Intended Use:** Offline research emotion estimation for hybrid vibe compatibility scoring across Phase 5's `2,802` corpus.
- **Out-of-Scope Uses:** Real-time audio decoding/streaming inference on YouTube, medical/psychological profiling, Hindi/Bollywood deployment without human validation, or claiming predictions as human ground truth.
- **Security & Registry Guardrails:** Joblib bundles include SHA-256 checksums, feature schema stamps (`1.0.0`), and exact column order checks verified by `load_trusted_model_artifact` strictly under `research/models/`.
- **Known Biases & Limits:** Trained on `1,261` predominantly Western DEAM excerpts; OOD distance monitor (`1.45986` threshold) flags `13.1%` (`131/1,000`) of FMA Small tracks as outside DEAM's training acoustic region.
