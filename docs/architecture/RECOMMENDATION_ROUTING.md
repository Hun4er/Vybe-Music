# VYBE Confidence-Aware Recommendation Routing Architecture

Implemented in Checkpoint 4 across [recommendationRouter.service.js](file:///c:/Project/Vybe%20Music/server/src/services/recommendationRouter.service.js), [playbackMapper.service.js](file:///c:/Project/Vybe%20Music/server/src/services/playbackMapper.service.js), [level2PartialScorer.service.js](file:///c:/Project/Vybe%20Music/server/src/services/level2PartialScorer.service.js), and [level3MetadataEngine.service.js](file:///c:/Project/Vybe%20Music/server/src/services/level3MetadataEngine.service.js), exposed via `POST /api/v1/recommendations/routed`.

---

## 1. Six Separated Reliability Concepts

VYBE strictly decouples six independent concepts in every intelligence and routing response rather than conflating them into a single opaque confidence float:

1. **Identity Verification (`identityVerificationStatus`):** `VERIFIED`, `AMBIGUOUS`, `REJECTED`, or `UNVERIFIED` via [canonicalIdentity.service.js](file:///c:/Project/Vybe%20Music/server/src/services/canonicalIdentity.service.js).
2. **Intelligence Level (`intelligenceLevel`):** `LEVEL_1_FULL_ACOUSTIC`, `LEVEL_2_PARTIAL_FEATURES`, `LEVEL_3_METADATA`, or `LEVEL_4_UNSUPPORTED`.
3. **Feature Availability Coverage (`evidenceGroupsUsed`, `evidenceCoverage`, `missingEvidenceGroups`):** Fraction of expected feature groups actually present (e.g., `k / 5` AcousticBrainz core groups), explicitly distinct from predictive accuracy.
4. **Model Confidence & OOD Status (`reliabilityTier`, `oodWarning`, `fallbackReason`):** Level 1 Mahalanobis/feature-distance warnings (`LEVEL_2_REDUCED_CONFIDENCE` on `fma_small:148`) vs absent at Levels 2–3.
5. **Mode Availability (`supportedModes`, `supportedProgressionDirections`):** `['stay', 'deeper']` with 6 directions at Level 1; `['stay']` and `[]` directions at Levels 2 and 3; `[]` at Level 4.
6. **Playback Eligibility (`playback.playbackEligible`, `playbackEligibility`):** Checked independently after candidate ranking (`research-audio` HTTP `Range` stream or version-verified YouTube `youtube-iframe`).

---

## 2. Routing Flow & Level Isolation

```mermaid
flowchart TD
  Seed["Seed Recording Input"] --> Canon["1. Canonical Identity Resolution"]
  Canon --> Auth["2. License & Provider ToS Gate"]
  Auth --> Lock{"3. Session Method Lock Check"}
  Lock -->|"Mismatch & !allowMethodSwitch"| ErrLock["SESSION_METHOD_LOCKED"]
  Lock -->|"OK"| Lvl{"Resolved Level"}
  Lvl -->|"Level 1"| L1["Python FastAPI /internal/v1/recommendations/query\n212-dim + PCA-32 + Static HGB V/A\nstay + deeper"]
  Lvl -->|"Level 2"| L2["MusicBrainz bounded search (<=8)\nAcousticBrainz n=0 (>=3/5 core groups)\nstay only -> Playback Mapper"]
  Lvl -->|"Level 3"| L3["Last.fm tags & track.getSimilar\nTag noise filter + VYBE anchor re-rank\nstay only -> Playback Mapper"]
  Lvl -->|"Level 4"| L4["Structured Unsupported Reason\nUNKNOWN_RECORDING / AMBIGUOUS / PROVIDER_CREDENTIALS_UNAVAILABLE"]
```

### Session Method Stability Lock

- If `lockedIntelligenceLevel` is provided on `/api/v1/recommendations/routed` and differs from the newly resolved seed level without `allowMethodSwitch: true`, the router returns `fallbackReason: "SESSION_METHOD_LOCKED"` with `rankedCandidates: []`. This prevents silent mid-session jumps between acoustic vectors, partial Essentia descriptors, and crowd tags.

---

## 3. Version-Verified Playback Mapping (`playbackMapper.service.js`)

Before a Level 2 or Level 3 candidate becomes playable in the queue:

1. **Research Corpus Priority:** If `researchRecordingId` matches a `playable` CC/PD entry in [playbackEligibility.service.js](file:///c:/Project/Vybe%20Music/server/src/services/playbackEligibility.service.js), returns `{ provider: 'research-audio', engine: 'html5-audio', streamUrl }`.
2. **Official YouTube Search Verification:** Searches `youtubeAdapter.searchTracks(query, { maxResults: 5 })` and inspects each candidate through `extractVersionProfile` and `cleanProviderTitle`:
   - Rejects **recording type mismatches** (`cover`, `remix`, `live`, `unplugged`, `instrumental`, `karaoke`, `lofi`, `slowed_reverb` vs `studio`) unless expected.
   - Requires cleaned title token overlap `>= 0.72` and artist token match (`isArtistMatched`).
   - Enforces duration tolerance `<= 45 s` when candidate duration is known.
   - Enforces `minVisibleSizePx: 200` for compliance with YouTube IFrame Player API visibility rules.
   - Returns `REJECTED_VERSION_OR_MISMATCH` if all YouTube hits fail version/title/duration checks; when `playableOnly: true` (default), unplayable candidates are excluded before returning the final ranked list, reported transparently in `candidateFunnel`.

---

## 4. Level 4 Structured Fallback Reasons

Never throws silent 500s or invents fake scores on unsupported tracks:

- `UNKNOWN_RECORDING`: Identity could not be verified (`identity_unverified`).
- `AMBIGUOUS_RECORDING_IDENTITY`: Multiple irreconcilable candidate releases (`identity_ambiguous`).
- `RESTRICTED_DATA_USAGE`: Candidate version conflict (`identity_rejected_version_conflict`).
- `PROVIDER_CREDENTIALS_UNAVAILABLE`: Audio analysis barred by provider ToS and Last.fm credentials (`LASTFM_API_KEY`) absent.
- `MISSING_COMPATIBLE_FEATURES`: Seed resolved to Level 2 but zero discovered candidates shared `>= 3/5` AcousticBrainz core groups.
- `INSUFFICIENT_PLAYABLE_CANDIDATES`: Scored candidates lacked playable authorized streams under `playableOnly: true`.
- `UNSUPPORTED_PROGRESSION_DIRECTION`: Requested `mode: 'deeper'` at Level 2 or Level 3.
- `SESSION_METHOD_LOCKED`: Seed level incompatible with `lockedIntelligenceLevel`.
- `PROVIDER_SERVICE_UNAVAILABLE`: Upstream Python FastAPI engine unreachable.

---

## 5. Admin RBAC & Pipeline Hardening (Checkpoint 4)

Resolved three security & reliability gaps identified during the Checkpoint 3 audit:

- **Role-Based Admin Guard:** [User](file:///c:/Project/Vybe%20Music/server/src/models/index.js) includes `role: { type: String, enum: ['user', 'admin'], default: 'user' }`, populated onto `req.auth.role` by `auth.service.js`. `POST /api/v1/music-intelligence/extraction-jobs` now enforces `[auth, requireAdmin]` (`403 ADMIN_REQUIRED` for regular users).
- **Job Ownership & Cancel Enforcement:** `GET /extraction-jobs/:jobId` and `POST /extraction-jobs/:jobId/cancel` in [featureExtractionJob.service.js](file:///c:/Project/Vybe%20Music/server/src/services/featureExtractionJob.service.js) reject non-owner, non-admin callers with `403 FORBIDDEN`.
- **`sourceUrl` Sanitization:** `sanitizeSourceUrl` permits `https://` only, rejecting embedded URL credentials, `localhost`, `::1`, and RFC-1918/loopback IPv4 ranges (`INVALID_SOURCE_URL`, HTTP `400`).
