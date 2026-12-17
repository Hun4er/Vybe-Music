# Deterministic Recommendation Explainability

Module: [explanations.py](../../research/src/recommendation/explanations.py)  
Schema: [contracts.py](../../research/src/recommendation/contracts.py)

Every ranked `RecommendationCandidate` emits traceable machine-readable `explanation_codes` and concise `human_readable_explanation` synthesized purely from computed scores, flags, and provenance (no generative language model, no psychological claims):

| Trigger Condition                | Emitted Code                                                   | Explanation Text Fragment                                                     |
| -------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `emotional_score >= 0.80`        | `SIMILAR_ESTIMATED_EMOTION`                                    | `close estimated valence-arousal match (score)`                               |
| `0.60 <= emotional_score < 0.80` | `MODERATE_EMOTION_COMPATIBILITY`                               | `compatible estimated emotional region (score)`                               |
| Missing/null emotion target      | `EMOTION_UNAVAILABLE_ACOUSTIC_FALLBACK`                        | `acoustic fallback used (no emotion score)`                                   |
| `spectral_timbral >= 0.72`       | `SIMILAR_TIMBRE`                                               | `similar spectral/timbral texture (score)`                                    |
| `dynamics >= 0.75`               | `COMPATIBLE_ENERGY_PROFILE`                                    | `compatible dynamic energy (score)`                                           |
| `rhythm >= 0.75` (reliable)      | `SIMILAR_RHYTHM`                                               | `compatible tempo/rhythm (score)`                                             |
| `harmonic >= 0.75`               | `COMPATIBLE_HARMONY`                                           | `compatible harmonic/chroma profile (score)`                                  |
| `transition >= 0.70`             | `COMPATIBLE_TRUE_BOUNDARIES` / `COMPATIBLE_EXCERPT_BOUNDARIES` | `compatible closing-to-opening transition` or `compatible excerpt boundaries` |
| Weak percussion flag present     | `LOW_CONFIDENCE_RHYTHM_DISCOUNTED`                             | `weak-percussion rhythm discounted`                                           |
