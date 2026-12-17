/**
 * Independent HTML5 Audio engine for authorized audio streams (e.g. CC0 local audio,
 * or future approved audio providers like Jamendo/Audius).
 * Never extracts or streams from YouTube.
 */
function createAudioEngine() {
  let audio = null;
  let callbacks = {};
  let testAudioFactory = null;
  let currentUrl = '';
  let volumeLevel = 70;
  let isMuted = false;
  let pendingStartSeconds = 0;
  let playingEmittedForAttempt = false;

  let activePlayStartedAt = null;
  let accumulatedPlayMs = 0;

  function flushPlayTimer() {
    if (activePlayStartedAt !== null) {
      accumulatedPlayMs += Math.max(0, Date.now() - activePlayStartedAt);
      activePlayStartedAt = null;
    }
  }

  function resetListeningDuration() {
    activePlayStartedAt = null;
    accumulatedPlayMs = 0;
  }

  function getObservedListeningSeconds() {
    const current =
      activePlayStartedAt !== null
        ? accumulatedPlayMs + Math.max(0, Date.now() - activePlayStartedAt)
        : accumulatedPlayMs;
    return Number((Math.max(0, current) / 1000).toFixed(3));
  }

  function ensureElement() {
    if (audio) return audio;
    if (testAudioFactory) {
      audio = testAudioFactory();
    } else if (typeof Audio !== 'undefined') {
      audio = new Audio();
      audio.preload = 'auto';
    } else {
      return null;
    }

    audio.volume = Math.max(0, Math.min(1, volumeLevel / 100));
    audio.muted = isMuted;

    audio.addEventListener?.('playing', () => {
      playingEmittedForAttempt = true;
      if (activePlayStartedAt === null) activePlayStartedAt = Date.now();
      callbacks.onStateChange?.('playing', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
    });

    audio.addEventListener?.('pause', () => {
      flushPlayTimer();
      if (!audio.ended) {
        callbacks.onStateChange?.('paused', {
          position: getCurrentTime(),
          duration: getDuration(),
        });
      }
    });

    audio.addEventListener?.('waiting', () => {
      flushPlayTimer();
      callbacks.onStateChange?.('buffering', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
    });

    audio.addEventListener?.('canplay', () => {
      if (pendingStartSeconds > 0 && audio) {
        try {
          audio.currentTime = pendingStartSeconds;
        } catch {
          /* Ignore until seekable */
        }
        pendingStartSeconds = 0;
      }
      callbacks.onReady?.();
    });

    audio.addEventListener?.('loadedmetadata', () => {
      if (pendingStartSeconds > 0 && audio) {
        try {
          audio.currentTime = pendingStartSeconds;
        } catch {
          /* Ignore until seekable */
        }
        pendingStartSeconds = 0;
      }
      callbacks.onStateChange?.('ready', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
    });

    audio.addEventListener?.('ended', () => {
      flushPlayTimer();
      callbacks.onStateChange?.('ended', {
        position: getDuration(),
        duration: getDuration(),
      });
    });

    audio.addEventListener?.('error', () => {
      if (!audio) return;
      flushPlayTimer();
      callbacks.onError?.({
        code: 'AUDIO_PLAYBACK_ERROR',
        message: 'Unable to load or decode this audio track.',
        retryable: true,
      });
    });

    return audio;
  }

  async function load(streamUrl, { autoplay = true, startSeconds = 0 } = {}) {
    if (!streamUrl) return;
    resetListeningDuration();
    const el = ensureElement();
    if (!el) {
      callbacks.onError?.({
        code: 'AUDIO_UNSUPPORTED',
        message: 'HTML5 Audio playback is unavailable in this environment.',
        retryable: false,
      });
      return;
    }

    pendingStartSeconds = Math.max(0, Number(startSeconds) || 0);
    if (currentUrl !== streamUrl) {
      currentUrl = streamUrl;
      el.src = streamUrl;
      el.load?.();
    } else if (pendingStartSeconds >= 0) {
      try {
        el.currentTime = pendingStartSeconds;
        pendingStartSeconds = 0;
      } catch {
        /* Handled on loadedmetadata/canplay */
      }
    }

    if (autoplay) {
      await play();
    } else if (currentUrl === streamUrl) {
      callbacks.onStateChange?.('ready', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
    }
  }

  async function play() {
    const el = ensureElement();
    if (!el) return;
    playingEmittedForAttempt = false;
    try {
      const result = el.play?.();
      if (result && typeof result.then === 'function') {
        await result;
      }
      if (!playingEmittedForAttempt && !el.paused && !el.ended) {
        playingEmittedForAttempt = true;
        if (activePlayStartedAt === null) activePlayStartedAt = Date.now();
        callbacks.onStateChange?.('playing', {
          position: getCurrentTime(),
          duration: getDuration(),
        });
      }
    } catch (error) {
      flushPlayTimer();
      const blocked = error?.name === 'NotAllowedError';
      callbacks.onStateChange?.('paused', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
      if (blocked) {
        callbacks.onError?.({
          code: 'AUTOPLAY_BLOCKED',
          message: 'Tap Play to start audio playback.',
          retryable: true,
        });
      } else {
        callbacks.onError?.({
          code: 'AUDIO_PLAYBACK_ERROR',
          message: 'Audio playback could not start right now.',
          retryable: true,
        });
      }
    }
  }

  function pause() {
    flushPlayTimer();
    try {
      audio?.pause?.();
    } catch {
      /* Ignore pause errors */
    }
  }

  function seekTo(seconds) {
    if (!Number.isFinite(seconds) || !audio) return;
    const wasPlaying = activePlayStartedAt !== null;
    flushPlayTimer();
    try {
      audio.currentTime = Math.max(0, seconds);
    } catch {
      /* Ignore out-of-range seek before metadata */
    }
    if (wasPlaying) activePlayStartedAt = Date.now();
  }

  function setVolume(volume) {
    if (!Number.isFinite(volume)) return;
    volumeLevel = Math.max(0, Math.min(100, Math.round(volume)));
    if (audio) audio.volume = volumeLevel / 100;
  }

  function setMuted(muted) {
    isMuted = Boolean(muted);
    if (audio) audio.muted = isMuted;
  }

  function getCurrentTime() {
    const t = audio?.currentTime;
    return Number.isFinite(t) ? t : 0;
  }

  function getDuration() {
    const d = audio?.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  function resolveArtworkUrl(artwork) {
    if (!artwork) return null;
    if (typeof window === 'undefined' || !window.location?.origin) {
      return artwork;
    }
    try {
      return new URL(artwork, window.location.origin).href;
    } catch {
      return artwork;
    }
  }

  function safeSetActionHandler(action, handler) {
    try {
      navigator.mediaSession.setActionHandler?.(action, handler || null);
    } catch {
      /* Browser may not support every Media Session action type */
    }
  }

  function setMediaSessionPlaybackState(playbackState) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.playbackState = playbackState;
    } catch {
      /* Media Session playbackState unsupported */
    }
  }

  function updateMediaSessionPosition({
    duration,
    position,
    playbackRate = 1,
  } = {}) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    if (
      typeof navigator.mediaSession.setPositionState !== 'function' ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      !Number.isFinite(position)
    ) {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate:
          Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
        position: Math.max(0, Math.min(duration, position)),
      });
    } catch {
      /* Ignore position state errors on restricted platforms */
    }
  }

  function updateMediaSession(track, handlers = {}) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    const actions = [
      ['play', handlers.onPlay],
      ['pause', handlers.onPause],
      ['previoustrack', handlers.onPrevious],
      ['nexttrack', handlers.onNext],
      ['seekto', handlers.onSeekTo],
      ['seekbackward', handlers.onSeekBackward],
      ['seekforward', handlers.onSeekForward],
      ['stop', handlers.onStop],
    ];
    try {
      if (!track) {
        navigator.mediaSession.metadata = null;
        setMediaSessionPlaybackState('none');
        for (const [action] of actions) safeSetActionHandler(action, null);
        return;
      }
      if (
        typeof window !== 'undefined' &&
        typeof window.MediaMetadata === 'function'
      ) {
        const resolvedArt = resolveArtworkUrl(track.artwork);
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: track.title || '',
          artist: track.artist || track.channelTitle || '',
          album: track.album || 'VYBE Music',
          artwork: resolvedArt
            ? [{ src: resolvedArt, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      }
      for (const [action, fn] of actions) {
        safeSetActionHandler(action, fn);
      }
    } catch {
      /* Media Session unsupported in restricted contexts */
    }
  }

  function destroy() {
    flushPlayTimer();
    const target = audio;
    audio = null;
    currentUrl = '';
    try {
      target?.pause?.();
      if (target) target.src = '';
    } catch {
      /* Ignore cleanup errors */
    }
  }

  return {
    setCallbacks: (next = {}) => {
      callbacks = next;
    },
    load,
    play,
    pause,
    seekTo,
    setVolume,
    setMuted,
    getCurrentTime,
    getDuration,
    getObservedListeningSeconds,
    resetListeningDuration,
    updateMediaSession,
    setMediaSessionPlaybackState,
    updateMediaSessionPosition,
    destroy,
    setTestAudioFactory: (factory) => {
      testAudioFactory = factory;
      destroy();
    },
  };
}

export const audioEngine = createAudioEngine();
