# Hybrid Audio-First Playback Architecture

## Overview

VYBE Music operates as an **audio-first** music streaming experience modeled on Spotify. Video playback is strictly optional and explicitly controlled by the listener.

```text
playerStore.js (playbackMode: 'audio' | 'video', activeEngine: 'audio' | 'video' | 'demo')
  └── playbackManager.js (mutual exclusion: only one active engine produces sound)
        ├── audioEngine.js  -> Browser HTML5 Audio API + Media Session (authorized audio)
        └── videoEngine.js  -> playerManager.js -> Official YouTube IFrame Player API
```

## Audio Engine (`client/src/features/player/audioEngine.js`)

- Uses a persistent singleton `new Audio()` (`preload="auto"`) decoupled from React route and UI shell lifecycles.
- Delivers uninterrupted playback across browser tab switches, window minimizes, SPA route navigation (including auth routes outside `AppLayout`), closing the Now Playing panel, search, library/playlist browsing, browser resizing, responsive layout transitions, and mobile lock screens where supported by the browser/OS.
- Never pauses independent audio on `visibilitychange`, `document.hidden`, window blur, or `GlobalPlayerShell` unmount (`GlobalPlayerShell` calls `playbackManager.pauseVideo()` on unmount so only visible-required YouTube playback pauses when hidden). On tab return (`!document.hidden`), `GlobalPlayerShell` immediately resynchronizes slider position from `playbackManager.getCurrentTime()`.
- Full `navigator.mediaSession` integration (`MediaMetadata` with resolved absolute artwork URLs, `playbackState` synced to `'playing' | 'paused' | 'none'`, `setPositionState`, and handlers for `play`, `pause`, `previoustrack`, `nexttrack`, `seekto`, `seekbackward`, `seekforward`, and `stop`) enables OS/browser media keys and lock-screen transport controls.
- Browser autoplay restrictions (`NotAllowedError`) are surfaced cleanly without fabricating playing states.
- **Limitation on YouTube-only tracks:** Official embedded YouTube video playback cannot operate audio-only or remain hidden (`videoEngine` pauses cleanly if the visible player cannot be kept visible, and mobile/browser background tab policies may throttle embedded video iframes outside VYBE's control).

## Video Engine (`client/src/features/player/videoEngine.js` & `playerManager.js`)

- Mounted **once** inside `GlobalPlayerShell` (`#vybe-youtube-player-host`) across all client routes and presentation modes (`standard`, `expanded`, `immersive`).
- Used exclusively when the listener clicks **Switch to video** on a verified hybrid track or plays a YouTube-only track.
- Enforces `min-width: 240px; min-height: 200px; aspect-ratio: 16/9` unobstructed visibility during active playback.

## Audio ↔ Video Mode Switching

- **Switch to video:** Captures `audioEngine.getCurrentTime()`, pauses audio, activates `videoEngine`, loads the verified YouTube video at the closest matching timestamp, and preserves queue + Vibe Session state.
- **Switch to audio / Closing video panel:** Captures `videoEngine.getCurrentTime()`, pauses YouTube, activates `audioEngine` at the closest matching timestamp, and restores large album artwork in Now Playing. For YouTube-only tracks without an authorized audio source, closing the video panel pauses playback cleanly and displays a concise video-only notice.

## Active Listening Duration & Events

- Both engines track active listening seconds **only** while genuinely playing (`playing` state); pausing, buffering, and seeking do not inflate `listenedDurationSeconds`.
- Authenticated events post idempotently to `POST /api/v1/history/events` tagged as `html5-audio-player` or `youtube-iframe-player`.
