# Canonical Research Dataset Schema (`schema_version: 1.0.0`)

All dataset adapters normalize raw external records into validated Pydantic models (`research/src/validation/schemas.py`) before storage in `research/data/processed/canonical_tracks.parquet`.

## 1. `CanonicalTrack`

| Field                                                                                                             | Type             | Nullable   | Provenance & Rules                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `research_track_id`                                                                                               | `string`         | No         | Deterministic `<dataset_id>:<sanitized_source_track_id>`, completely independent of YouTube video IDs                    |
| `dataset_id`, `dataset_version`, `source_track_id`                                                                | `string`         | No         | Preserves upstream dataset origin and raw track ID                                                                       |
| `recording_mbid`, `isrc`                                                                                          | `string`         | Yes        | MusicBrainz Recording UUID and ISRC when legitimately available                                                          |
| `title`, `title_raw`                                                                                              | `string`         | No / Yes   | `title` uses NFC Unicode + whitespace normalization (preserving Devanagari/Hindi); `title_raw` preserves original string |
| `artists`, `artists_raw`                                                                                          | `list[string]`   | No         | Preserves authentic artist identity (never conflated with YouTube uploaders)                                             |
| `album`, `release_year`                                                                                           | `string` / `int` | Yes        | Validated year bounds `[1900, 2030]` when present                                                                        |
| `language`, `language_source`                                                                                     | `string`         | Yes        | ISO-639 code when verified; `null` if unknown (never inferred from artist nationality)                                   |
| `genres`                                                                                                          | `list[string]`   | No         | Source genre labels preserved without turning genres into emotion ground truth                                           |
| `cultural_metadata`                                                                                               | `object`         | Yes        | Serialized tradition-specific fields (`raga`, `tala`, `tonic`, `form_sections` for Indian art music) preserved intact    |
| `mood_tags`, `source_mood_tags`, `unmapped_mood_tags`                                                             | `list[string]`   | No         | Normalized VYBE provisional tags, original source mood tags, and unmapped tags held for review                           |
| `duration_seconds`                                                                                                | `float`          | Yes        | Seconds (`>= 0`); verified via `soundfile` when audio exists                                                             |
| `audio_path`, `audio_available`, `audio_format`, `sample_rate`, `channels`, `audio_checksum`, `audio_fingerprint` | mixed            | Yes / bool | Populated strictly when validated authorized local audio exists; `audio_fingerprint` reserved for future phase           |
| `valence`, `arousal`, `dominance`                                                                                 | `float`          | Yes        | Normalized `[-1.0, 1.0]`; **strictly `null` when absent (never `0.0` neutral)**                                          |
| `valence_raw`, `arousal_raw`, `dominance_raw`                                                                     | `float`          | Yes        | Original numeric values preserved verbatim                                                                               |
| `annotation_scale`, `annotation_source`, `annotation_confidence`, `annotation_count`, `annotation_type`           | mixed            | Yes        | Distinguishes `"human"`, `"editorial_tag"`, `"metadata_only"`, and `"hybrid"`                                            |
| `license`, `source_url`                                                                                           | `string`         | No / Yes   | Track/dataset legal terms and canonical upstream URL                                                                     |
| `recording_group_id`                                                                                              | `string`         | Yes        | Deterministic group ID linking verified duplicate/remaster recordings                                                    |
| `split`, `official_split`                                                                                         | `string`         | Yes        | `"train" \| "validation" \| "test"`                                                                                      |
| `schema_version`, `processing_version`                                                                            | `string`         | No         | Reproducibility stamps (`1.0.0`, `0.4.0`)                                                                                |

## 2. `EmotionAnnotationRecord` (`dynamic_annotations.parquet`)

Supports multiple annotators and time-varying (`2 Hz` / second-by-second) emotion trajectories (e.g., DEAM `valence.csv` / `arousal.csv`, `129,995` validated rows across `1,802` tracks) in `annotations.jsonl` -> chunked `data/processed/dynamic_annotations.parquet` without flattening temporal resolution.

## 3. Phase 5 Feature Extraction Input (`phase5_feature_inputs.parquet`)

Contains `9,800` audio-available rows (`9,796` real music MP3s + `4` `local_cc0_audio` WAVs distinguished by `dataset_id`) with verified `audio_path`, `sample_rate`, `duration_seconds`, `audio_format`, `license`, `split`, `has_static_emotion`, `has_dynamic_emotion`, `has_mood_tags`, and `has_cultural_metadata`. See [PHASE_5_READINESS.md](PHASE_5_READINESS.md).

## 4. `ProviderReference` (`research/data/manifests/provider_mappings.json`)

Separates `research_track_id`, `recording_mbid`, and `isrc` from playback provider IDs (`local-audio`, future `youtube` with explicit `match_status` and `match_confidence`). Research tracks are **not** bulk-imported into MongoDB.
