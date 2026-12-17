# Diversity and Repetition Controls

**Modules:** [repetition.py](../../research/src/recommendation/sequencing/repetition.py), [diversity.py](../../research/src/recommendation/sequencing/diversity.py)

## 1. Repetition Safeguards

1. **Recent Recording Exclusion:** Excludes `original_anchor`, `excluded_recording_ids`, and the last `20` accepted/played IDs when alternatives exist (`exclude_recent_recordings_window: 20`).
2. **Recording-Group Guard:** Hard-blocks consecutive tracks sharing `recording_group_id` with `current_recording_id`.
3. **Artist Window Penalty:** Tracks normalized artist tokens over the previous `5` accepted tracks (`artist_repeat_penalty = 0.14`, capped at `0.30`).
4. **Unknown Artist Protection:** Missing or generic placeholder names (`""`, `"unknown"`, `"unknown artist"`, `"various"`, `"various artists"`, `"n/a"`, `"none"`) are ignored so distinct poorly tagged artists are never merged into one artist penalty.

## 2. Acoustic Variation & Genre Openness

- **Near-Duplicate Redundancy Damping:** Soft penalty up to `0.15` when pairwise `acoustic_compatibility >= 0.96`.
- **Healthy Variation Score:** Encourages natural timbral variety rather than near-identical clones without imposing artificial genre or language quotas (`cross_genre_rate` remains organic).
- **Ablation Proof (`n = 20` val seeds):** Removing diversity/repetition controls (`no_diversity_repetition`) increased artist repeats in 10-step Stay sequences from **`0.30`** to **`1.10`** and reduced unique artists from **`10.70`** to **`9.90`**.
