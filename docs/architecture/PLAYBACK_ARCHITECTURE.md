# Global Playback Architecture

## Single Persistent Player Principle

VYBE mounts **one** persistent YouTube IFrame Player host (`GlobalPlayerShell`) inside `AppLayout` (`client/src/components/layout/AppLayout.jsx`).

- The host element (`#vybe-youtube-player-host`) is never unmounted on client-side route navigation (`/`, `/search`, `/queue`, `/library`, `/playlists/:id`, `/session`, `/history`, `/profile`, `/settings`).
- Switching between the three presentation modes (**Standard listening**, **Expanded video**, **Immersive Vibe**) toggles CSS layout classes (`mode-standard`, `mode-expanded`, `mode-immersive`) on `.global-player-shell` rather than destroying, reparenting, or recreating the YouTube `<iframe>`.
- Non-serializable `YT.Player` instances live inside the singleton `playerManager` (`client/src/features/player/playerManager.js`), never inside Zustand state.

## IFrame API Lifecycle (`playerManager.js`)

1. `loadYouTubeIframeApi()` injects `<script src="https://www.youtube.com/iframe_api">` once, deduplicates concurrent callers, and chains any existing `window.onYouTubeIframeAPIReady`.
2. `mount(hostElement, callbacks)` initializes `new YT.Player(hostElement, { playerVars: { enablejsapi: 1, origin: window.location.origin, rel: 0, playsinline: 1, modestbranding: 1 } })`.
3. Commands (`loadVideo`, `play`, `pause`, `seekTo`, `setVolume`, `setMuted`) queue into `pendingCommand` if issued while the iframe is still initializing and execute immediately on `onReady`.
4. `onStateChange` maps official YouTube states (`-1` loading, `0` ended, `1` playing, `2` paused, `3` buffering, `5` ready) to Zustand playback status. Calling `play()` never optimistically sets `status: 'playing'`; UI reflects actual player confirmation.
5. `onError` maps YouTube error codes (`2`, `5`, `100`, `101`, `150`) into safe messages and `retryable` flags.

## Position Polling & Re-render Isolation

- `GlobalPlayerShell` owns a single centralized `setInterval` while `status === 'playing'` (`500ms` for YouTube playback via `getCurrentTime()`/`getDuration()`, `1000ms` for Phase 1/2 illustrative fixture simulation).
- `ProgressSlider` (`client/src/components/player/ProgressSlider.jsx`) subscribes selectively to `position` and `duration` so frequent slider updates do not re-render unrelated playback bar buttons or page content.

## YouTube Visibility Compliance & Listening Events

- `.yt-player-frame` enforces `min-width: 240px`, `min-height: 200px`, and `aspect-ratio: 16 / 9`, with zero overlays obscuring the video or native YouTube branding/controls.
- Closing or collapsing the Now Playing surface in Standard mode while a YouTube track is `playing` or `buffering` immediately calls `playerManager.pause()` and shows a clear notice explaining why visible video is required.
- Active listening duration (`playerManager.getObservedListeningSeconds()`) accumulates elapsed milliseconds **only** during `YT.PlayerState.PLAYING` (`1`). Pauses, buffering, and seeking forward do not inflate listened duration.
- Authenticated YouTube playback emits idempotent lifecycle events (`play`, `pause`, `resume`, `skip`, `complete`) to `POST /api/v1/history/events`. Fixture demo tracks never emit real listening history.
