# Music Usage Authorization Policy (Fail-Closed 10-Flag Matrix)

Every external or research recording entering VYBE's intelligence pipeline is governed by `buildAuthorizationMatrix` (`server/src/providers/providerContract.js`) and persisted in `AudioAuthorizationRecord` (`server/src/models/index.js`).

Unknown, ambiguous, missing, or opt-out licenses **fail closed** (all acquisition, analysis, training, and playback flags set to `false`).

## Ten Permission Flags

1. `discoveryAllowed`
2. `metadataStorageAllowed`
3. `audioAcquisitionAllowed`
4. `audioAnalysisAllowed`
5. `featureStorageAllowed`
6. `modelTrainingAllowed`
7. `localPlaybackAllowed`
8. `publicPlaybackAllowed`
9. `redistributionAllowed`
10. `commercialUseAllowed`

## Provider & License Rules

| Source / License Case                           | Analysis | Feature Store | Local Play    | Public Play   | Commercial  |
| ----------------------------------------------- | -------- | ------------- | ------------- | ------------- | ----------- |
| `research-audio` DEAM (`CC BY-NC`, local-only)  | Yes      | Yes           | Yes           | **No**        | **No**      |
| `research-audio` FMA Small verified CC          | Yes      | Yes           | Yes           | License-dep   | License-dep |
| `research-audio` FMA `Sampling Plus` (5 tracks) | **No**   | **No**        | **No**        | **No**        | **No**      |
| `youtube` (Data API v3 + IFrame Player)         | **No**   | **No**        | Yes (>=200px) | Yes (>=200px) | **No**      |
| `musicbrainz` (`CC0 1.0`)                       | Metadata | No raw audio  | No            | No            | Yes (meta)  |
| `acousticbrainz` (Legacy `CC0 1.0`)             | Precomp. | Partial only  | No            | No            | Yes (CC0)   |
| `lastfm` (Non-commercial transient cache)       | **No**   | **No**        | No            | No            | **No**      |
| `jamendo` (`audiodownload_allowed: false`)      | **No**   | **No**        | Yes           | License-dep   | License-dep |
| `jamendo` (`audiodownload_allowed: true` + CC)  | Yes      | Yes           | Yes           | License-dep   | License-dep |
| Unknown / Ambiguous / Artist Opt-Out            | **No**   | **No**        | **No**        | **No**        | **No**      |

## Strict Prohibitions

- **No YouTube Audio Extraction:** YouTube API Terms prohibit audio downloading, stream sniffing, or ML acoustic feature extraction from YouTube playback streams.
- **No Last.fm Corpus Mirroring:** Last.fm metadata is stored only in an in-memory TTL cache bounded under `LASTFM_CACHE_MAX_BYTES` (`<= 50 MB`) and never persisted as a permanent MongoDB catalog table.
- **Zero Mixing of Partial External Features:** AcousticBrainz descriptors never populate VYBE's 212-dimensional regression models or trigger Go Deeper emotional progression targets.
