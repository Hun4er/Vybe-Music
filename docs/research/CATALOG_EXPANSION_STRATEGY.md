# Catalog Expansion Strategy (Post-Phase 8)

## Current Bottleneck

Phase 8 validates live acoustic & emotional recommendations over `2,797` playable Creative Commons recordings (`1,802` DEAM + `995` FMA Small). Expanding live recommendation coverage without violating licenses or hardware bounds follows three gated tracks:

1. **Deferred Remaining FMA Small (`6,994` tracks):**
   - Already verified locally during Phase 4 (`7,994` total valid MP3 files).
   - Incremental Phase 5 feature extraction (`212` dims + static `HistGradientBoostingRegressor` predictions) can expand playable English/instrumental variety cleanly from `2,797` to `~9,700+` CC recordings after license filtering excludes any `Sampling Plus` entries.
2. **Saraga Hindustani Cross-Cultural Evaluation (`Phase 9+`):**
   - Resume the preserved `~801 MB` partial download with explicit owner approval, extract chunked descriptors strictly within the `4 GB` RSS ceiling, and evaluate cross-cultural generalization separately without forcing raga/tala works into Western mood tags.
3. **Licensed Independent Audio Streaming Providers (`Phase 11`):**
   - Integrate official CC/independent streaming catalogs (such as Jamendo API v3 or Audius where terms and browser CORS align), storing explicit `RecordingMapping` audits (`verified` only after acoustic/ISRC/MBID verification—never title matching).
