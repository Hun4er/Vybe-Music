# Canonical Recording Identity Resolution

Provider track identifiers (such as YouTube video IDs, Jamendo track IDs, or research corpus IDs) are separated from the underlying musical work/recording entity via `CanonicalRecording` and `RecordingMapping` models (`server/src/models/index.js`) and `createCanonicalIdentityService` (`server/src/services/canonicalIdentity.service.js`).

## Version & Variant Protection

VYBE **never** merges recordings merely because normalized titles share keywords. `extractVersionProfile` inspects titles and disambiguations across explicit variant classes:

- `studio`
- `remix` (`remix`, `mashup`, `lofi`, `slowed`)
- `cover`
- `live` (`live`, `unplugged`)
- `instrumental` (`instrumental`, `karaoke`)
- `remastered`
- `excerpt`

If an external YouTube upload is a `cover`, `remix`, `live`, `instrumental`, or `lofi` derivative while the candidate MusicBrainz recording is `studio` (or vice versa), `versionsCompatible` fails closed and produces `verificationStatus: 'REJECTED'`.

## Verification Rules (`VERIFIED` vs `AMBIGUOUS` vs `UNVERIFIED` vs `REJECTED`)

1. **Research Corpus ID Match:** Exact `recordingId` match against VYBE's indexed catalog is immediately `VERIFIED`.
2. **Exact MBID Lookup:** Valid UUID `mbid` queried against MusicBrainz verifies artist/version compatibility before persisting `CanonicalRecording`.
3. **Exact ISRC Lookup:** Standard ISRC codes (`[A-Za-z0-9-]{8,24}`) resolve exact recordings via MusicBrainz `isrc=` lookup, subject to version compatibility.
4. **Controlled Search Scoring:** Provider noise suffixes (`(Official Video)`, `| T-Series`, `[4K]`, `Lyrical Video`) are stripped by `cleanProviderTitle` **before** token comparison while preserving genuine musical variant markers.
   - A candidate passes as `VERIFIED` only when version profiles match cleanly, title overlap >= `0.78`, artist overlap >= `0.45` (when artist context is present), duration difference <= `12s`, **and** no competing runner-up candidate creates ambiguity (`scoreGap < 0.08` triggers `AMBIGUOUS`).
5. **Deterministic Canonical ID:** Verified recordings receive a stable key derived from `mbid:<uuid>`, `isrc:<ISRC>`, or `research:<recordingId>` so separate playback providers referencing the exact same studio recording converge cleanly onto one canonical identity.
