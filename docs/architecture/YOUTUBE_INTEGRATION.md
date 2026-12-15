# YouTube Data API v3 & Metadata Integration

## Overview

VYBE Music integrates official YouTube discovery using **YouTube Data API v3** exclusively on the Express backend (`server/src/providers/youtube/`). No YouTube Data API key is ever exposed to the React client, browser bundle, or Git repository.

```text
React SearchPage
  -> GET /api/v1/music/search?q=...
  -> musicController.search
  -> musicService.search
  -> YouTubeProvider
       ├── normalizeSearchQuery + TTL cache + in-flight dedup
       ├── quota tracker (100 units search.list, 1 unit videos.list)
       ├── youtubeClient.searchList (type=video, videoEmbeddable=true, videoSyndicated=true)
       └── youtubeClient.videosList (batched IDs: snippet, contentDetails, status)
  -> normalizeVideoItem (artists: [], channelTitle, durationSeconds, embeddable)
  -> JSON response
```

## Provider Modules (`server/src/providers/youtube/`)

- `youtube.client.js`: Allowlists only `search` and `videos` endpoints against `https://www.googleapis.com/youtube/v3` (validated in `env.js` to prevent SSRF), enforces `AbortSignal.timeout(YOUTUBE_REQUEST_TIMEOUT_MS)`, and injects `YOUTUBE_API_KEY` server-side without logging URLs or keys.
- `youtube.provider.js`: Normalizes queries, performs in-flight promise deduplication (`createTtlCache.getOrFetch`), batches `videos.list` lookups up to 50 IDs per call, and records estimated daily quota usage.
- `youtube.mapper.js`: Parses ISO-8601 durations (`PT#H#M#S`), selects verified HTTPS thumbnails, and builds provider-independent track metadata. `artists` stays `[]` because YouTube channel names are not verified recording artist credits; `channelTitle` is displayed transparently. No mood, genre, BPM, musical key, or AI score is fabricated.
- `youtube.quota.js`: Tracks UTC-day estimated units against the default 10,000-unit daily allocation (`search.list` = 100 units, `videos.list` = 1 unit) and applies a 5-minute cooldown when YouTube returns quota exhaustion errors.
- `youtube.errors.js`: Maps missing configuration (`503 PROVIDER_NOT_CONFIGURED`), invalid API keys (`503 PROVIDER_INVALID_KEY`), quota exhaustion (`429 PROVIDER_QUOTA_EXCEEDED`), timeouts (`504 PROVIDER_TIMEOUT`), and unavailable videos (`404 TRACK_NOT_FOUND`) without leaking raw Google error payloads.

## Google Cloud Setup & API Key Restrictions

1. Create or select a project in Google Cloud Console and enable **YouTube Data API v3**.
2. Create an API key and place it only in untracked `server/.env` as `YOUTUBE_API_KEY`.
3. Restrict the key by **API restrictions** (YouTube Data API v3 only) and **Application restrictions** (server IP addresses for production/staging backend hosts; never HTTP referrer restrictions since requests originate from Node.js).
4. Monitor quota in Google Cloud Console; default quota is 10,000 units/day (~95 uncached searches/day with `videos.list` enrichment).

## Metadata Retention & Refresh Policy

- Search results are cached transiently in memory (`YOUTUBE_SEARCH_CACHE_TTL_SECONDS`, default 600s) and are not permanently bulk-persisted into MongoDB.
- Tracks are materialized in MongoDB `tracks` only when a user saves a track, adds it to a playlist, starts/saves a Vibe Session with it, or logs an observed playback event (`POST /api/v1/music/tracks/resolve`).
- `server/src/services/track.service.js` enforces a 30-day metadata retention/refresh window (`METADATA_RETENTION_MS`). Stale tracks refresh in batches via `videos.list`; deleted or non-embeddable videos are marked `availabilityStatus: 'unavailable'` without deleting user playlist or library references.

## Compliance Boundaries

- No audio extraction (`yt-dlp` or scraping is forbidden).
- No server-side media proxying or downloading.
- Embedded playback occurs strictly client-side via the official YouTube IFrame Player API.
