# Recommendation Integration Contract (Phase 3 → Phase 4+)

> [!NOTE]
> **Status in Phase 3:** No trained recommendation engine, acoustic feature extractor, or Python ML service is active. `Stay in the Vibe` and `Go Deeper` update persisted Vibe Session state (`recommendationMode: 'stay' | 'deeper'`) and queue context only. No compatibility scores, BPM, key, or AI predictions are fabricated.

## Architectural Boundary

```text
React Frontend
  -> Express API (Node.js)
       ├── Validates session & track IDs
       ├── Enforces ownership, timeouts, and bounded candidate counts
       └── Calls independently deployed Python Recommendation Service (Phase 4+)
```

The browser never calls the future Python service directly.

## Conceptual Request Contract

```json
{
  "contractVersion": "1",
  "seedTrackId": "mongo-track-object-id",
  "currentTrackId": "mongo-track-object-id",
  "sessionId": "mongo-session-object-id",
  "selectedMood": "Warm",
  "recommendationMode": "stay",
  "recentTrackIds": ["mongo-track-object-id"],
  "optionalUserPreferences": {
    "languages": ["English", "Hindi"],
    "genres": ["Ambient", "Acoustic"],
    "allowExplicit": false
  },
  "limit": 10
}
```

## Conceptual Response Contract (Future ML Service)

```json
{
  "contractVersion": "1",
  "recommendedTracks": [
    {
      "trackId": "mongo-track-object-id",
      "sourceProvider": "youtube",
      "externalId": "11-char-video-id"
    }
  ],
  "compatibilityScores": [
    {
      "trackId": "mongo-track-object-id",
      "score": 0.0,
      "basis": "future-model-output-only"
    }
  ],
  "transitionScores": [
    {
      "fromTrackId": "mongo-track-object-id",
      "toTrackId": "mongo-track-object-id",
      "score": 0.0
    }
  ],
  "explanation": "Derived solely from evaluated transition/similarity evidence.",
  "modelVersion": "future-version-identifier",
  "generatedAt": "2026-01-01T00:00:00.000Z"
}
```

## Governance & Consent Requirements for Future Phases

1. Do not silently ingest `ListeningEvent` records as ML training data without explicit user consent and documented privacy notice.
2. Validate returned track IDs and handle service unavailability/timeouts cleanly with user-controlled queues as fallback.
3. Preserve `Go Deeper` semantics: progression toward deeper immersion rather than monotonic sadness or tempo drop.
