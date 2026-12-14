# Future recommendation service — proposal only

No model, Python service, training pipeline or real inference exists in Phase 1.

## Research goals

Measure continuity of atmosphere, energy compatibility and transition quality across genre and language. Go Deeper is a context-dependent progression toward immersion, not a monotonic sadness or slowness score. Emotion labels are imperfect, contextual and culturally variable.

## Planned pipeline

1. Establish dataset licenses, consent, intended use and provenance before acquiring audio.
2. Use authorized research audio to evaluate feature extraction and pretrained audio embeddings.
3. Represent acoustic characteristics and tentative emotional attributes with uncertainty and provenance.
4. Retrieve candidates by similarity; rerank using transition compatibility and session context.
5. Evaluate cross-language/genre discovery, diversity, repetition and listener-rated transitions.
6. Compare against popularity, metadata-only and embedding baselines using held-out splits and leakage checks.

The YouTube Data API supplies metadata, not raw audio, BPM, key or acoustic embeddings. Do not extract audio from YouTube. Feature coverage will depend on legitimate dataset/video mapping and permissions.

## Proposed service boundary

The future Python service is independently deployed, versioned and owned. Node is its client; the browser does not call it directly.

Proposed POST /v1/recommendations request:

```json
{
  "contractVersion": "1",
  "sessionId": "session-id",
  "seedTrackId": "authorized-track-id",
  "mode": "stay",
  "recentTrackIds": ["previous-track-id"],
  "limit": 10
}
```

Planned response shape:

```json
{
  "contractVersion": "1",
  "modelVersion": "actual-version-required",
  "recommendations": [
    {
      "trackId": "candidate-id",
      "reasonCodes": ["TEXTURE_CONTINUITY"],
      "explanation": "Evidence-based explanation required"
    }
  ]
}
```

These are schema examples, not generated results. Node must validate IDs, mode, bounded limits and returned candidates; authenticate service traffic; enforce timeouts; reject malformed output; and return an explicit unavailable state on failure. Define evidence requirements before adding any score fields.

## Evaluation and governance

Track dataset/model versions and licenses, review demographic/cultural limitations, collect consented feedback, measure diversity and continuity separately, and document negative results. Do not invent confidence metrics, training results or quality claims. Keep raw datasets, audio and weights out of Git. Retention, deletion and monitoring policies are future prerequisites.
