import { audioEngine } from './audioEngine.js';
import { videoEngine } from './videoEngine.js';
import {
  getTrackAudioUrl,
  getTrackVideoId,
  hasAuthorizedAudio,
  hasVerifiedVideo,
} from '../../utils/track.js';

/**
 * Provider-independent hybrid playback coordinator.
 * Guarantees mutual exclusion: audioEngine and videoEngine NEVER play simultaneously.
 */
function createPlaybackManager() {
  let activeEngine = null; // 'audio' | 'video' | null
  let callbacks = {
    onReady: () => {},
    onStateChange: () => {},
    onError: () => {},
  };

  function bindEngineCallbacks() {
    audioEngine.setCallbacks({
      onReady: () => {
        if (activeEngine === 'audio') callbacks.onReady?.('audio');
      },
      onStateChange: (status, meta) => {
        if (activeEngine === 'audio') {
          callbacks.onStateChange?.(status, meta, 'audio');
        }
      },
      onError: (err) => {
        if (activeEngine === 'audio') callbacks.onError?.(err, 'audio');
      },
    });

    videoEngine.setCallbacks({
      onReady: () => {
        if (activeEngine === 'video') callbacks.onReady?.('video');
      },
      onStateChange: (status, meta) => {
        if (activeEngine === 'video') {
          callbacks.onStateChange?.(status, meta, 'video');
        }
      },
      onError: (err) => {
        if (activeEngine === 'video') callbacks.onError?.(err, 'video');
      },
    });
  }

  bindEngineCallbacks();

  function stopInactiveEngines(nextEngine) {
    if (nextEngine !== 'audio') audioEngine.pause();
    if (nextEngine !== 'video') videoEngine.pause();
  }

  function resolvePreferredMode(track, requestedMode) {
    if (requestedMode === 'video' && hasVerifiedVideo(track)) return 'video';
    if (requestedMode === 'audio' && hasAuthorizedAudio(track)) return 'audio';
    if (hasAuthorizedAudio(track)) return 'audio';
    if (hasVerifiedVideo(track)) return 'video';
    return null;
  }

  function loadTrack(track, { mode, autoplay = true, startSeconds = 0 } = {}) {
    const resolved = resolvePreferredMode(track, mode);
    if (!resolved) {
      stopInactiveEngines(null);
      activeEngine = null;
      return null;
    }

    stopInactiveEngines(resolved);
    activeEngine = resolved;

    if (resolved === 'audio') {
      const streamUrl = getTrackAudioUrl(track);
      audioEngine.load(streamUrl, { autoplay, startSeconds });
      return 'audio';
    }

    const videoId = getTrackVideoId(track);
    videoEngine.load(videoId, { autoplay, startSeconds });
    return 'video';
  }

  function switchMode(track, targetMode, { resume = true } = {}) {
    const prevPosition = getCurrentTime();
    if (targetMode === 'video') {
      if (!hasVerifiedVideo(track)) return null;
      audioEngine.pause();
      activeEngine = 'video';
      videoEngine.load(getTrackVideoId(track), {
        autoplay: resume,
        startSeconds: prevPosition,
      });
      return { mode: 'video', position: prevPosition };
    }

    if (targetMode === 'audio') {
      if (!hasAuthorizedAudio(track)) return null;
      videoEngine.pause();
      activeEngine = 'audio';
      audioEngine.load(getTrackAudioUrl(track), {
        autoplay: resume,
        startSeconds: prevPosition,
      });
      return { mode: 'audio', position: prevPosition };
    }

    return null;
  }

  function play() {
    if (activeEngine === 'audio') {
      videoEngine.pause();
      void audioEngine.play();
    } else if (activeEngine === 'video') {
      audioEngine.pause();
      videoEngine.play();
    }
  }

  function pause() {
    audioEngine.pause();
    videoEngine.pause();
  }

  function pauseVideo() {
    videoEngine.pause();
  }

  function seekTo(seconds) {
    if (activeEngine === 'audio') audioEngine.seekTo(seconds);
    else if (activeEngine === 'video') videoEngine.seekTo(seconds, true);
  }

  function setVolume(volume) {
    audioEngine.setVolume(volume);
    videoEngine.setVolume(volume);
  }

  function setMuted(muted) {
    audioEngine.setMuted(muted);
    videoEngine.setMuted(muted);
  }

  function getCurrentTime() {
    if (activeEngine === 'audio') return audioEngine.getCurrentTime();
    if (activeEngine === 'video') return videoEngine.getCurrentTime();
    return 0;
  }

  function getDuration() {
    if (activeEngine === 'audio') return audioEngine.getDuration();
    if (activeEngine === 'video') return videoEngine.getDuration();
    return 0;
  }

  function getObservedListeningSeconds() {
    if (activeEngine === 'audio') {
      return audioEngine.getObservedListeningSeconds();
    }
    if (activeEngine === 'video') {
      return videoEngine.getObservedListeningSeconds();
    }
    return 0;
  }

  function resetListeningDuration() {
    audioEngine.resetListeningDuration();
    videoEngine.resetListeningDuration();
  }

  function mountVideoHost(element) {
    if (!element) return;
    videoEngine.mount(element, {
      onReady: () => {
        if (activeEngine === 'video') callbacks.onReady?.('video');
      },
      onStateChange: (status, meta) => {
        if (activeEngine === 'video') {
          callbacks.onStateChange?.(status, meta, 'video');
        }
      },
      onError: (err) => {
        if (activeEngine === 'video') callbacks.onError?.(err, 'video');
      },
    });
  }

  return {
    setCallbacks: (next = {}) => {
      callbacks = next;
      bindEngineCallbacks();
    },
    mountVideoHost,
    loadTrack,
    switchMode,
    play,
    pause,
    pauseVideo,
    seekTo,
    setVolume,
    setMuted,
    getCurrentTime,
    getDuration,
    getObservedListeningSeconds,
    resetListeningDuration,
    updateMediaSession: audioEngine.updateMediaSession,
    setMediaSessionPlaybackState: audioEngine.setMediaSessionPlaybackState,
    updateMediaSessionPosition: audioEngine.updateMediaSessionPosition,
    getActiveEngine: () => activeEngine,
    clearActiveEngine: () => {
      pause();
      activeEngine = null;
    },
    destroy: () => {
      audioEngine.destroy();
      videoEngine.destroy();
      activeEngine = null;
    },
  };
}

export const playbackManager = createPlaybackManager();
