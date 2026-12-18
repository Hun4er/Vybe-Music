# Provider-Independent Music Intelligence Architecture

VYBE Music decouples **music discovery**, **canonical recording identity**, **musical intelligence**, **legally verified audio authorization**, and **playback engines** so that no single external provider or fixed research dataset dictates product capability.

## Core Provider Contract

Every integration implements the uniform adapter contract in `server/src/providers/providerContract.js` and registers with `createProviderRegistryService` (`server/src/services/providerRegistry.service.js`):

- `searchTracks(query, options)`
- `getTrackMetadata(externalId)`
- `resolveRecordingIdentity(trackLike)`
- `getAvailableMusicEvidence(identity, options)`
- `getPlaybackSource(externalId)`
- `getProviderCapabilities()`
- `getUsageRestrictions()`

Capabilities and usage rules are exposed safely at `GET /api/v1/music-intelligence/providers` without leaking any credentials (`LASTFM_API_KEY`, `JAMENDO_CLIENT_ID`, `ACOUSTID_API_KEY`, or `YOUTUBE_API_KEY`).

## Four-Level Intelligence Hierarchy

`createMusicIntelligenceService` (`server/src/services/musicIntelligence.service.js`) classifies every recording strictly according to the highest **legally permitted** evidence actually available:

1. **`LEVEL_1_FULL_ACOUSTIC` (Verified VYBE 212-dim + PCA-32 + Static V/A HGB):**
   Research corpus tracks (`2,802` baseline + approved dynamic CC recordings) and dynamically analyzed Creative Commons audio. Supports both **Stay in the Vibe** and bounded **Go Deeper** emotional progression (`goDeeperSupported: true`).
2. **`LEVEL_2_PARTIAL_FEATURES` (External Essentia Legacy Features):**
   Read-only CC0 descriptors fetched from AcousticBrainz (`tempo`, `key_scale`, `loudness`, `essentia_legacy_moods`). Evaluated by a separate partial-feature scorer — **never** injected into VYBE's 212-dimensional regression models and explicitly marks `goDeeperSupported: false`.
3. **`LEVEL_3_METADATA` (Permitted Cultural / Crowd Similarity Metadata):**
   Temporary TTL-cached metadata via Last.fm (`cultural_mood_tags`, `crowd_similarity`) under a strict byte-bounded LRU/TTL cache (`<= LASTFM_CACHE_MAX_BYTES`, hard-capped below 50 MB) without permanent database mirroring. Supports distinct metadata-based **Stay in the Vibe** (`"Recommendations based on music metadata"`) and disables **Go Deeper** (`goDeeperSupported: false`).
4. **`LEVEL_4_UNSUPPORTED` (Explicit Fail-Closed Fallback):**
   Returned when canonical identity is ambiguous/rejected, provider Terms prohibit analysis without permitted metadata fallback, or external lookups are disabled/unavailable. Zero AI scores or acoustic claims are fabricated.

## Registered Adapters

| Provider ID      | Discovery  | Canonical ID | Partial Features | Full 212-dim Analysis | Playback Engine         |
| ---------------- | ---------- | ------------ | ---------------- | --------------------- | ----------------------- |
| `research-audio` | Local      | Internal ID  | No               | Yes (`2,802` corpus)  | HTML5 Audio (`/audio/`) |
| `youtube`        | Data API   | Title/Artist | No (ToS barred)  | No (ToS barred)       | Official YouTube IFrame |
| `musicbrainz`    | Public WS  | MBID + ISRC  | No               | No                    | None (metadata only)    |
| `acousticbrainz` | Legacy CC0 | Via MBID     | Yes (Essentia)   | No                    | None (features only)    |
| `lastfm`         | API Key    | MBID/Title   | No               | No (ToS barred)       | None (metadata only)    |
| `jamendo`        | Client ID  | Jamendo ID   | No               | Only when CC + dl ok  | Jamendo stream / local  |

Missing API keys (`LASTFM_API_KEY`, `JAMENDO_CLIENT_ID`, `ACOUSTID_API_KEY`) degrade gracefully per adapter without crashing the application or interrupting core research playback.
