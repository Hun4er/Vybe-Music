const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';

const ERROR_MESSAGES = {
  2: {
    code: 'YOUTUBE_INVALID_PARAM',
    message: 'This YouTube track identifier is invalid or unsupported.',
    retryable: false,
  },
  5: {
    code: 'YOUTUBE_HTML5_ERROR',
    message: 'The HTML5 video player could not play this track right now.',
    retryable: true,
  },
  100: {
    code: 'YOUTUBE_NOT_FOUND',
    message: 'This video was removed or marked private on YouTube.',
    retryable: false,
  },
  101: {
    code: 'YOUTUBE_EMBED_RESTRICTED',
    message: 'The owner of this video disabled playback in embedded players.',
    retryable: false,
  },
  150: {
    code: 'YOUTUBE_EMBED_RESTRICTED',
    message: 'The owner of this video disabled playback in embedded players.',
    retryable: false,
  },
  153: {
    code: 'YOUTUBE_EMBED_CONFIG_ERROR',
    message:
      'YouTube requires a valid page origin and referrer header to play embedded videos.',
    retryable: false,
  },
};

export function mapYouTubePlayerError(errorCode) {
  return (
    ERROR_MESSAGES[errorCode] ?? {
      code: 'YOUTUBE_PLAYBACK_ERROR',
      message: 'YouTube playback encountered an unexpected error.',
      retryable: true,
    }
  );
}

/**
 * Loads the official YouTube IFrame Player API script at most once.
 */
let iframeApiPromise = null;

export function loadYouTubeIframeApi({ timeoutMs = 10_000 } = {}) {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (iframeApiPromise) return iframeApiPromise;

  iframeApiPromise = new Promise((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    let settled = false;
    let pollTimer = null;

    const cleanup = () => {
      clearTimeout(timer);
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(window.YT);
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      iframeApiPromise = null;
      const failedScript = document.querySelector(
        `script[src="${YOUTUBE_IFRAME_API_URL}"]`,
      );
      if (failedScript && !window.YT?.Player) {
        failedScript.remove();
      }
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      fail('YouTube IFrame API timed out while loading');
    }, timeoutMs);

    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') {
        try {
          previousReady();
        } catch {
          /* Ignore unrelated ready hooks */
        }
      }
      succeed();
    };

    const existingScript = document.querySelector(
      `script[src="${YOUTUBE_IFRAME_API_URL}"]`,
    );
    if (existingScript) {
      pollTimer = setInterval(() => {
        if (window.YT?.Player) {
          succeed();
        }
      }, 100);
    } else {
      const script = document.createElement('script');
      script.src = YOUTUBE_IFRAME_API_URL;
      script.async = true;
      script.onerror = () => {
        fail('Failed to load YouTube IFrame Player API');
      };
      document.head.appendChild(script);
    }
  });

  return iframeApiPromise;
}

export function resetIframeApiLoaderForTests() {
  iframeApiPromise = null;
}

/**
 * Singleton manager owning the single persistent YouTube IFrame player instance,
 * playback commands, error mapping, and active listening duration tracking.
 */
const STALLED_LOAD_TIMEOUT_MS = 8_000;

function createPlayerManager() {
  let player = null;
  let hostElement = null;
  let ready = false;
  let mounting = false;
  let mountGeneration = 0;
  let pendingVideo = null;
  let pendingPlay = false;
  let stalledLoadTimer = null;
  let callbacks = {};
  let testDriverFactory = null;

  // Active listening accumulator (counts ONLY real PLAYING state seconds).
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

  function clearStalledLoadTimer() {
    if (stalledLoadTimer !== null) {
      clearTimeout(stalledLoadTimer);
      stalledLoadTimer = null;
    }
  }

  function isIframeConnected() {
    if (!player) return false;
    if (typeof player.getIframe !== 'function') return true;
    try {
      const iframe = player.getIframe();
      return Boolean(iframe?.isConnected);
    } catch {
      return false;
    }
  }

  function readPlayerState() {
    try {
      return player?.getPlayerState?.() ?? null;
    } catch {
      return null;
    }
  }

  function armStalledLoadTimer() {
    clearStalledLoadTimer();
    const timerGeneration = mountGeneration;
    stalledLoadTimer = setTimeout(() => {
      stalledLoadTimer = null;
      if (timerGeneration !== mountGeneration || !player) return;
      const ytState = readPlayerState();
      if (ytState === 1 || ytState === 0) return;
      flushPlayTimer();
      callbacks.onStateChange?.('paused', {
        position: getCurrentTime(),
        duration: getDuration(),
      });
    }, STALLED_LOAD_TIMEOUT_MS);
  }

  function getObservedListeningSeconds() {
    const current =
      activePlayStartedAt !== null
        ? accumulatedPlayMs + Math.max(0, Date.now() - activePlayStartedAt)
        : accumulatedPlayMs;
    return Math.round(current / 1000);
  }

  function applySafeCommand(fn) {
    if (!player || !ready || !isIframeConnected()) return false;
    try {
      fn(player);
      return true;
    } catch {
      return false;
    }
  }

  function runVideoCommand({ videoId, autoplay, startSeconds }) {
    if (!player) return;
    if (autoplay && typeof player.loadVideoById === 'function') {
      player.loadVideoById({ videoId, startSeconds });
      armStalledLoadTimer();
    } else if (typeof player.cueVideoById === 'function') {
      player.cueVideoById({ videoId, startSeconds });
    }
  }

  async function mount(container, nextCallbacks = {}, options = {}) {
    callbacks = nextCallbacks;
    if (!container) return;
    if (player && hostElement === container && isIframeConnected()) return;

    if (player && (hostElement !== container || !isIframeConnected())) {
      destroy({ preservePending: true });
    }

    if (mounting) {
      if (hostElement === container) return;
      mountGeneration++;
      mounting = false;
    }

    hostElement = container;
    mounting = true;
    const generation = ++mountGeneration;

    try {
      const YT = testDriverFactory
        ? {
            Player: testDriverFactory,
            PlayerState: {
              ENDED: 0,
              PLAYING: 1,
              PAUSED: 2,
              BUFFERING: 3,
              CUED: 5,
            },
          }
        : await loadYouTubeIframeApi(options);

      if (generation !== mountGeneration || !hostElement) {
        mounting = false;
        return;
      }

      // Mount YouTube inside an imperatively managed child node so YouTube
      // replacing the node with <iframe> never breaks React's container ref.
      let mountNode = hostElement;
      if (
        typeof document !== 'undefined' &&
        typeof hostElement.replaceChildren === 'function'
      ) {
        mountNode = document.createElement('div');
        mountNode.id = 'vybe-youtube-player-host';
        mountNode.style.width = '100%';
        mountNode.style.height = '100%';
        hostElement.replaceChildren(mountNode);
      }

      const initialVideo = pendingVideo;
      const playerVars = {
        enablejsapi: 1,
        origin: window.location.origin,
        rel: 0,
        playsinline: 1,
        modestbranding: 1,
        ...(initialVideo
          ? {
              autoplay: initialVideo.autoplay ? 1 : 0,
              ...(initialVideo.startSeconds > 0
                ? { start: Math.floor(initialVideo.startSeconds) }
                : {}),
            }
          : {}),
      };

      const PlayerCtor = YT.Player;
      player = new PlayerCtor(mountNode, {
        width: '100%',
        height: '100%',
        ...(initialVideo?.videoId ? { videoId: initialVideo.videoId } : {}),
        playerVars,
        events: {
          onReady: (event) => {
            if (generation !== mountGeneration) return;
            ready = true;
            callbacks.onReady?.(event);

            if (pendingVideo) {
              const next = pendingVideo;
              pendingVideo = null;
              pendingPlay = false;
              const currentState = readPlayerState();
              if (currentState === 1) {
                if (activePlayStartedAt === null) {
                  activePlayStartedAt = Date.now();
                }
                clearStalledLoadTimer();
                callbacks.onStateChange?.('playing', {
                  position: getCurrentTime(),
                  duration: getDuration(),
                });
              } else if (currentState === 3) {
                if (next.autoplay) armStalledLoadTimer();
                callbacks.onStateChange?.('buffering', {
                  position: getCurrentTime(),
                  duration: getDuration(),
                });
              } else {
                runVideoCommand(next);
              }
            } else if (pendingPlay) {
              pendingPlay = false;
              player?.playVideo?.();
              armStalledLoadTimer();
            }
          },
          onStateChange: (event) => {
            if (generation !== mountGeneration) return;
            const code = event?.data;
            const duration = getDuration();
            const position = getCurrentTime();

            if (code === 1) {
              clearStalledLoadTimer();
              if (activePlayStartedAt === null) {
                activePlayStartedAt = Date.now();
              }
              callbacks.onStateChange?.('playing', { position, duration });
            } else if (code === 2) {
              clearStalledLoadTimer();
              flushPlayTimer();
              callbacks.onStateChange?.('paused', { position, duration });
            } else if (code === 3) {
              flushPlayTimer();
              callbacks.onStateChange?.('buffering', { position, duration });
            } else if (code === 0) {
              clearStalledLoadTimer();
              flushPlayTimer();
              callbacks.onStateChange?.('ended', { position, duration });
            } else if (code === 5) {
              clearStalledLoadTimer();
              flushPlayTimer();
              callbacks.onStateChange?.('ready', { position, duration });
            } else if (code === -1) {
              flushPlayTimer();
              callbacks.onStateChange?.('loading', { position, duration });
            }
          },
          onError: (event) => {
            if (generation !== mountGeneration) return;
            clearStalledLoadTimer();
            flushPlayTimer();
            callbacks.onError?.(mapYouTubePlayerError(event?.data));
          },
        },
      });
    } catch (error) {
      clearStalledLoadTimer();
      callbacks.onError?.({
        code: 'IFRAME_API_LOAD_FAILED',
        message:
          error?.message ||
          'Could not initialize the official YouTube embedded player.',
        retryable: true,
      });
    } finally {
      mounting = false;
    }
  }

  function loadVideo(videoId, { autoplay = true, startSeconds = 0 } = {}) {
    if (!videoId) return;
    resetListeningDuration();
    clearStalledLoadTimer();
    pendingVideo = { videoId, autoplay, startSeconds };

    if (player && ready && isIframeConnected()) {
      const next = pendingVideo;
      pendingVideo = null;
      pendingPlay = false;
      applySafeCommand(() => runVideoCommand(next));
    }
  }

  function play() {
    if (pendingVideo) {
      pendingVideo = { ...pendingVideo, autoplay: true };
      return;
    }
    if (player && ready && isIframeConnected()) {
      const ytState = readPlayerState();
      if (ytState === 1) {
        if (activePlayStartedAt === null) {
          activePlayStartedAt = Date.now();
        }
        clearStalledLoadTimer();
        callbacks.onStateChange?.('playing', {
          position: getCurrentTime(),
          duration: getDuration(),
        });
        return;
      }
      applySafeCommand((p) => p.playVideo?.());
      armStalledLoadTimer();
      return;
    }
    pendingPlay = true;
  }

  function pause() {
    clearStalledLoadTimer();
    flushPlayTimer();
    pendingPlay = false;
    applySafeCommand((p) => p.pauseVideo?.());
  }

  function seekTo(seconds, allowSeekAhead = true) {
    if (!Number.isFinite(seconds)) return;
    // Do not treat seeking as active listening time.
    const wasPlaying = activePlayStartedAt !== null;
    flushPlayTimer();
    applySafeCommand((p) => p.seekTo?.(Math.max(0, seconds), allowSeekAhead));
    if (wasPlaying) activePlayStartedAt = Date.now();
  }

  function setVolume(volume) {
    if (!Number.isFinite(volume)) return;
    const bounded = Math.max(0, Math.min(100, Math.round(volume)));
    applySafeCommand((p) => p.setVolume?.(bounded));
  }

  function setMuted(muted) {
    applySafeCommand((p) => (muted ? p.mute?.() : p.unMute?.()));
  }

  function getCurrentTime() {
    try {
      const value = player?.getCurrentTime?.();
      return Number.isFinite(value) ? value : 0;
    } catch {
      return 0;
    }
  }

  function getDuration() {
    try {
      const value = player?.getDuration?.();
      return Number.isFinite(value) ? value : 0;
    } catch {
      return 0;
    }
  }

  function destroy({ preservePending = false } = {}) {
    mountGeneration++;
    clearStalledLoadTimer();
    flushPlayTimer();
    if (!preservePending) {
      pendingVideo = null;
      pendingPlay = false;
    }
    ready = false;
    mounting = false;
    try {
      player?.destroy?.();
    } catch {
      /* Ignore cleanup errors */
    }
    player = null;
    hostElement = null;
  }

  function setCallbacks(nextCallbacks = {}) {
    callbacks = nextCallbacks;
  }

  function setTestDriver(factory) {
    testDriverFactory = factory;
  }

  return {
    mount,
    setCallbacks,
    loadVideo,
    play,
    pause,
    seekTo,
    setVolume,
    setMuted,
    getCurrentTime,
    getDuration,
    getObservedListeningSeconds,
    resetListeningDuration,
    destroy,
    isReady: () => ready,
    hasPlayer: () => Boolean(player),
    isIframeConnected,
    setTestDriver,
  };
}

export const playerManager = createPlayerManager();
