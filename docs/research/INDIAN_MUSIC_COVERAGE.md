# Mainstream & Indian Music Coverage Audit (Phase 8.5 Checkpoint 4)

This report documents the live proof-of-concept evaluation of 5 mainstream Hindi recordings executed on **2026-12-18T09:09:49.967Z** (`research/data/recommendations/phase85_checkpoint4_poc.json`) using live MusicBrainz, live AcousticBrainz (`CC0 1.0`), and live YouTube Data API v3 (`YOUTUBE_API_KEY` configured, `youtubeQuotaExhausted: false`), alongside the truthful credential status of Last.fm.

---

## 1. Live Provider vs Missing-Credential Classification

| Provider                             | Live Verification Status                    | Checkpoint 4 Behavior                                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MusicBrainz** (`v2` API)           | **LIVE VERIFIED**                           | Canonical MBID/ISRC/duration lookup + bounded Level 2 candidate discovery                                                                                                                                       |
| **AcousticBrainz** (`v1` legacy API) | **LIVE VERIFIED**                           | Read-only `ab_partial_v1` (`n=0`) partial descriptor fetch when archived (`CC0 1.0`)                                                                                                                            |
| **YouTube Data API v3**              | **LIVE VERIFIED**                           | Version-checked playable `youtube-iframe` candidate mapping                                                                                                                                                     |
| **Last.fm API**                      | **`PARTIAL / BLOCKED_MISSING_CREDENTIALS`** | `LASTFM_API_KEY` is blank in `.env`; adapter degrades gracefully to `isConfigured() === false`. Unit/E2E Level 3 tests use **explicitly mocked HTTP fixtures**, never represented as live Last.fm verification. |

---

## 2. Live 5-Hindi-Track POC Results (`mode: 'stay'`, `playableOnly: true`)

Recorded in [phase85_checkpoint4_poc.json](file:///c:/Project/Vybe%20Music/research/data/recommendations/phase85_checkpoint4_poc.json):

| Seed Track                  | Identity Status & Canonical ID                            | Resolved Intelligence Level                    | Supported Modes / Directions | Candidate Funnel (`Disc -> Ver -> AB Compat -> Scored -> Playable -> Returned`) | Uncached / Cached Latency | Fallback Reason & Explanation                                                 |
| --------------------------- | --------------------------------------------------------- | ---------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------- |
| **Hoshwalon Ko Khabar Kya** | `VERIFIED` (`mb:c768ffb7-5058-4ae5-98bf-441bcb1da2a9`)    | `LEVEL_2_PARTIAL_FEATURES` (`5/5` core groups) | `stay` only / `[]`           | `6 -> 6 -> 2 -> 2 -> 2 -> 2`                                                    | `9559.94 ms` / `2.01 ms`  | `null` — **Returned 2 real Level 2 recommendations**                          |
| **Phir Mohabbat**           | `VERIFIED` (`mb:dd3415e6-cc1d-4034-a395-3c51d4ffa5e3`)    | `LEVEL_2_PARTIAL_FEATURES` (`5/5` core groups) | `stay` only / `[]`           | `6 -> 6 -> 0 -> 0 -> 0 -> 0`                                                    | `7827.38 ms` / `1.85 ms`  | `MISSING_COMPATIBLE_FEATURES` (0/6 MB candidates archived in AB)              |
| **Tum Hi Ho**               | `VERIFIED` (`mb:3e5bc764-dfa4-454d-a2a9-0ee84ae35db2`)    | `LEVEL_2_PARTIAL_FEATURES` (`5/5` core groups) | `stay` only / `[]`           | `8 -> 8 -> 0 -> 0 -> 0 -> 0`                                                    | `3032.58 ms` / `0.39 ms`  | `MISSING_COMPATIBLE_FEATURES` (0/8 MB candidates archived in AB)              |
| **Toh Phir Aao**            | `VERIFIED` (`mb:33bec2f1-f260-465c-9a15-33e3cb3834cc`)    | `LEVEL_4_UNSUPPORTED` (`0/5`)                  | `[]` / `[]`                  | `null`                                                                          | `2400.52 ms` / `0.30 ms`  | `PROVIDER_CREDENTIALS_UNAVAILABLE` (AB `404` & `LASTFM_API_KEY` unconfigured) |
| **Koi Fariyaad**            | `UNVERIFIED` (`vybe:unverified:youtube:5dd24d27695ea86a`) | `LEVEL_4_UNSUPPORTED` (`0/5`)                  | `[]` / `[]`                  | `null`                                                                          | `717.96 ms` / `1.16 ms`   | `UNKNOWN_RECORDING` (multi-version / duration ambiguity without verified ID)  |

---

## 3. Live Ranked Output for _Hoshwalon Ko Khabar Kya_

`musicbrainz` (`artist:"Jagjit Singh"`, `title:"Hoshwalon Ko Khabar Kya"`) -> `acousticbrainz` (`ab_partial_v1`) -> `playbackMapper` (`youtube-iframe`):

| Rank | Title                          | Artist       | Verified MBID                          | Level 2 Score | Shared Groups                                       | Verified YouTube Video ID |
| ---: | ------------------------------ | ------------ | -------------------------------------- | ------------: | --------------------------------------------------- | ------------------------- |
|  `1` | _Shlok - Hey Gobind Hey Gopal_ | Jagjit Singh | `0bbcaa30-cec6-4baa-b7d5-8971c9850ab6` |    `0.672777` | `timbre, spectral, rhythm, dynamics, tonal` (`5/5`) | `hPF4xm67hhs`             |
|  `2` | _Be-Sabab Baat_                | Jagjit Singh | `46cae211-2c27-4486-873f-524dd2a23c9e` |    `0.605673` | `timbre, spectral, rhythm, dynamics, tonal` (`5/5`) | `oREBZZZCIRg`             |

---

## 4. Honest Assessment of Sparse Modern Bollywood AcousticBrainz Coverage

- **Why AcousticBrainz Coverage Drops on Newer Bollywood Hits:** The AcousticBrainz project stopped accepting submissions in **February 2022**. Earlier catalog recordings such as Jagjit Singh works frequently have companion archived recordings (`2/6` hits), whereas newer Bollywood tracks (_Phir Mohabbat_ 2011, _Tum Hi Ho_ 2013, _Toh Phir Aao_ 2007) either lack archived candidate MBIDs (`0/6`, `0/8`) or return `404` on the seed itself.
- **Why Last.fm Configuration Matters for Checkpoint 5+:** Until `LASTFM_API_KEY` is configured by the project owner, recordings absent from AcousticBrainz cleanly surface `PROVIDER_CREDENTIALS_UNAVAILABLE` rather than fabricating Level 3 tag recommendations. Once configured, _Toh Phir Aao_, _Phir Mohabbat_, and _Tum Hi Ho_ can immediately fall back to **Level 3** metadata similarity (`vybe_level3_metadata_lastfm_v1`) without waiting for archived Essentia descriptors.
- **Audio Analysis Restrictions Preserved:** YouTube tracks are never downloaded or analyzed acoustically, so Level 1 full `212`-dim recommendations remain reserved for VYBE's `2,807` licensed Creative Commons / Public Domain research recordings (plus future verified Jamendo / open-CC additions).
