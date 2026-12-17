# Phase 6 Recommendation Evaluation, Ablation & Robustness

Modules: [retrieval_metrics.py](../../research/src/evaluation/retrieval_metrics.py), [transition_metrics.py](../../research/src/evaluation/transition_metrics.py), [ablation.py](../../research/src/evaluation/ablation.py), [robustness.py](../../research/src/evaluation/robustness.py)

## 1. Held-Out DEAM Retrieval & Annotation Proxy Diagnostics (`n = 100` Test Queries)

- **Duplicate or seed leaks:** **`0`**
- **Pooled (`100+100`) vs Exact Recall@10:** **`0.919`**
- **Full-212 vs PCA-32 neighbor overlap@10:** **`0.366`**
- **Mean Cross-Genre Rate@10:** **`0.913`** (`91.3%` cross-genre discovery) | **Cross-Dataset Rate@10:** **`0.137`**

| Retrieval Method                                 | Held-Out DEAM V/A Proxy Distance@10 (Lower = Closer) | Note                                                            |
| ------------------------------------------------ | ---------------------------------------------------: | --------------------------------------------------------------- |
| Random DEAM baseline                             |                                            `0.54137` | Uninformed baseline                                             |
| Acoustic-Only (`212` grouped)                    |                                            `0.36469` | Strong acoustic match                                           |
| **Predicted-Hybrid (`hybrid_confidence_aware`)** |                                        **`0.26908`** | Realistic deployment mode (**26.2% closer than Acoustic-Only**) |
| Oracle-Human Hybrid (DEAM only)                  |                                            `0.07423` | Upper-bound diagnostic reference only                           |

> `transition_annotation_template.csv` currently holds **`0`** human relevance ratings. All V/A proxy distances above measure annotation agreement across held-out DEAM test tracks rather than human listener satisfaction; a blinded Phase 9 listening evaluation protocol is required for genuine NDCG@K / Precision@K validation.

## 2. Ablation Suite (`n = 50` DEAM Test Queries)

| Mode                          |    Mean Score | Jaccard@10 vs Hybrid | DEAM Proxy V/A Dist@10 | FMA Share@10 |
| ----------------------------- | ------------: | -------------------: | ---------------------: | -----------: |
| `acoustic_only`               |     `0.75518` |            `0.16552` |              `0.37108` |      `0.064` |
| `emotion_only`                |     `0.98439` |            `0.09405` |              `0.26028` |      `0.372` |
| `transition_only`             |     `0.79543` |            `0.05025` |              `0.30855` |      `0.262` |
| `acoustic_plus_emotion`       |     `0.82774` |            `0.80498` |              `0.28230` |      `0.154` |
| `acoustic_plus_transition`    |     `0.74845` |            `0.17437` |              `0.35932` |      `0.088` |
| `hybrid_unweighted`           |     `0.81040` |            `0.65189` |              `0.27317` |      `0.166` |
| **`hybrid_confidence_aware`** | **`0.81819`** |        **`1.00000`** |          **`0.27981`** |  **`0.170`** |

## 3. Robustness & Dataset Exposure Bias Audit (`n = 80` Mixed Queries / `800` Recs)

- **Dataset Exposure Bias:** Corpus is `64.31%` DEAM / `35.69%` FMA Small, whereas top-10 recommendations returned **`85.62%` DEAM / `14.38%` FMA Small**. Cause: DEAM's static acoustic/mood profile sits closer to in-distribution DEAM query centroids and `13.1%` (`131/1,000`) of FMA tracks receive OOD emotional reliability discounts.
- **Slice Stability:** Mean top-10 compatibility stayed steady across quiet (`0.80752`), loud (`0.81685`), weak percussion (`0.81003`), low key confidence (`0.81151`), negative valence (`0.80943`), and positive valence (`0.82815`) slices.
- **Missing-emotion fallback:** Explicitly verified (`seed_emotion_unavailable_acoustic_fallback`).
