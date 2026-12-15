import { playerManager } from './playerManager.js';

// Official YouTube IFrame Player API engine exclusively for optional video playback.
// Reuse singleton playerManager lifecycle while keeping the engine contract symmetrical
// with audioEngine.
export const videoEngine = {
  mount: playerManager.mount,
  setCallbacks: playerManager.setCallbacks,
  load: playerManager.loadVideo,
  play: playerManager.play,
  pause: playerManager.pause,
  seekTo: playerManager.seekTo,
  setVolume: playerManager.setVolume,
  setMuted: playerManager.setMuted,
  getCurrentTime: playerManager.getCurrentTime,
  getDuration: playerManager.getDuration,
  getObservedListeningSeconds: playerManager.getObservedListeningSeconds,
  resetListeningDuration: playerManager.resetListeningDuration,
  destroy: playerManager.destroy,
  isReady: playerManager.isReady,
  hasPlayer: playerManager.hasPlayer,
  isIframeConnected: playerManager.isIframeConnected,
  setTestDriver: playerManager.setTestDriver,
};
