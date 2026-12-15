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

- Uses `new Audio()` (`preload="metadata"`) for independently authorized audio streams (`client/public/audio/*.wav` CC0 local development tracks; ready for approved Jamendo/Audius streams).
- Integrates `navigator.mediaSession` metadata and transport handlers (`play`, `pause`, `previoustrack`, `nexttrack`) where supported.
- Closing the Now Playing panel during independent audio playback collapses the panel to expand browsing area **without** pausing audio and **without** any YouTube visibility notice.
- Browser autoplay restrictions (`NotAllowedError`) are surfaced cleanly without fabricating playing states.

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
