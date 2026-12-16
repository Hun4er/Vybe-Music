# Emotion Taxonomy & Annotation Normalization (`0.4.0-provisional`)

## 1. Continuous Dimensions (`valence`, `arousal`, `dominance`)

Supported scale normalizations (`research/src/preprocessing/emotion.py`):

| Declared Source Scale              | Raw Range       | Target Range  | Formula                   |
| ---------------------------------- | --------------- | ------------- | ------------------------- |
| `1_to_9` (e.g. DEAM static)        | `[1.0, 9.0]`    | `[-1.0, 1.0]` | `((x - 1) / 8) * 2 - 1`   |
| `-1_to_1` (e.g. DEAM dynamic 2 Hz) | `[-1.0, 1.0]`   | `[-1.0, 1.0]` | validated passthrough     |
| `0_to_1`                           | `[0.0, 1.0]`    | `[-1.0, 1.0]` | `(x * 2) - 1`             |
| `-10_to_10`                        | `[-10.0, 10.0]` | `[-1.0, 1.0]` | `((x + 10) / 20) * 2 - 1` |

Rules enforced programmatically:

- Missing, `NaN`, or empty strings return `None` — **never** coerced to `0.0` (neutral).
- Out-of-range or unverified-scale values fail validation and record a `RejectedRecord`.
- Original numeric ratings stay in `*_raw` columns alongside `annotation_source` and `annotation_type` (`human` vs `editorial_tag`).

## 2. Provisional Multi-Label VYBE Mood Taxonomy

Configured in `research/configs/mood_taxonomy.yaml` (`provisional: true`, not yet scientifically validated):

`melancholic`, `heartbroken`, `romantic`, `peaceful`, `nostalgic`, `dreamy`, `energetic`, `euphoric`, `intense`, `dark`, `hopeful`, `reflective`.

- A single track retains **all** matching VYBE mood tags (`list[str]`).
- Non-emotional functional Jamendo tags (`advertising`, `corporate`, `commercial`, `funny`) map to `[]` rather than forcing fake moods.
- Unrecognized source mood tags are preserved in `unmapped_mood_tags` for manual curation rather than dropped silently.
- Genres are never converted into emotional ground truth.
