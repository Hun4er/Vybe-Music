# Recording Identity Mapping (`server/src/services/recordingIdentity.service.js`)

## Strict Grounding Policy

VYBE never auto-matches YouTube search results, external titles, or development fixtures to research recordings using fuzzy string similarity on track title or artist name.

## Resolution Outcomes (`RecordingMapping`)

`recordingIdentity.resolveIdentity(track)` produces one of five explicit states:

1. `verified`: Either `sourceProvider === 'research-audio'` matching an indexed `research_track_id` in `FeatureRepository`, or an explicitly audited `RecordingMapping` MongoDB document with `mappingStatus: 'verified'`.
2. `unsupported`: Unmapped `youtube`, `local-audio`, or `fixture` tracks (the honest default for all YouTube discovery tracks in Phase 8).
3. `ambiguous`: Explicitly flagged uncertain cross-dataset identity candidates awaiting review.
4. `pending_review`: Candidate match not yet audited.
5. `rejected`: Explicitly disproven pairing.

When `mappingStatus !== 'verified'`, VYBE displays an honest banner explaining why Stay in the Vibe / Go Deeper scores cannot be computed for the track and offers a 1-click **"Browse supported CC tracks"** picker to reseed cleanly into the verified corpus.
