# Candidate Retrieval, Indexing & Eligibility Filtering

Modules: [feature_repository.py](../../research/src/recommendation/feature_repository.py), [candidate_retrieval.py](../../research/src/recommendation/candidate_retrieval.py), [candidate_filters.py](../../research/src/recommendation/candidate_filters.py)

## 1. Two Supported Retrieval Paths

1. **Exact Full-Corpus Vectorized Screening (Default for `2,802` tracks):** Evaluates all `2,801` eligible tracks directly in memory via vectorized NumPy operations in **`~31.86 ms` mean warm latency**, guaranteeing exact top-K rankings without candidate truncation.
2. **Multi-Space Pooled Retrieval (`top-100` Acoustic Cosine $\cup$ `top-100` Emotional Euclidean):** Preserves emotionally compatible tracks from different genres or timbres before exact hybrid reranking (`pooled_vs_exact_recall_at_k = 0.919` in **`~21.66 ms` mean warm latency**). Also persists `candidate_index.joblib` (`4.74 MiB` brute-force `NearestNeighbors` index).

## 2. Eligibility & Duplicate Exclusions

- Excludes seed recording ID, any recording sharing `recording_group_id`, failed records, and optional `excluded_recording_ids`, `recently_played_ids`, split/dataset filters.
- Never filters out tracks due to genre, language, artist obscurity, or missing metadata (`mean_cross_genre_rate_at_k = 0.913`).
- Unknown IDs and deferred Phase 5 records return structured `UnsupportedSeedResponse` codes (`UNSUPPORTED_SEED_UNKNOWN_ID`, `UNSUPPORTED_MISSING_FEATURES`, `AMBIGUOUS_RECORDING_IDENTITY`) with nonzero exit code `2` cleanly via CLI.
