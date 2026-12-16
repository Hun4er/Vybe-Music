# Curated VYBE Transition Evaluation Annotation Guide

Template location: [transition_annotation_template.csv](../../research/data/manifests/transition_annotation_template.csv)  
Validation schema: `TransitionAnnotation` in [transition_schema.py](../../research/src/validation/transition_schema.py)

## Purpose

Track-level emotion tags alone cannot measure whether moving from Song A (`seed_research_track_id`) to Song B (`candidate_research_track_id`) feels seamless. This separate dataset records **real human judgments** — never synthetic scores — for future Phase 5+ offline ranking evaluation.

## Recommendation Modes

- **`stay` (Stay in the Vibe):** Candidate should preserve the seed track's core emotional atmosphere, texture, and intensity without jarring shifts.
- **`deeper` (Go Deeper):** Candidate should naturally deepen immersion and emotional resonance while respecting continuity from the seed. _Going deeper does not monotonically mean sadder, slower, or quieter — an intense track may deepen into richer harmonic weight or focused momentum._

## 1–5 Rating Rubric

| Dimension                        | `1` (Poor)                                                     | `3` (Acceptable)                       | `5` (Exemplary)                                          |
| -------------------------------- | -------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| `emotional_compatibility_rating` | Clashes emotionally or breaks mood                             | Related mood with minor dissonance     | Seamless emotional alignment                             |
| `acoustic_compatibility_rating`  | Abrupt timbre, production, or spectral shock                   | Compatible texture despite sonic shift | Cohesive texture, space, and production feel             |
| `transition_smoothness_rating`   | Jarring pacing/energy boundary                                 | Smooth with noticeable energy step     | Effortless rhythmic and dynamic bridge                   |
| `emotional_progression_rating`   | Contradicts mode (`stay` drifts away / `deeper` feels shallow) | Respects selected mode moderately      | Strongly fulfills `stay` or deepens immersion (`deeper`) |
| `overall_vibe_match_rating`      | Would skip immediately                                         | Plausible queue continuation           | Ideal human-curated VYBE continuation                    |

`annotation_confidence` (`0.0–1.0`) captures how familiar the rater is with both tracks and listening context.
