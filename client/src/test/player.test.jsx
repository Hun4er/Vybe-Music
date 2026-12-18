import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  mapYouTubePlayerError,
  playerManager,
} from '../features/player/playerManager.js';
import { audioEngine } from '../features/player/audioEngine.js';
import { playbackManager } from '../features/player/playbackManager.js';
import { usePlayerStore } from '../store/playerStore.js';
import { useAuthStore } from '../store/auth.store.js';
import { useSessionStore } from '../store/sessionStore.js';
import { GlobalPlayerShell } from '../features/player/GlobalPlayerShell.jsx';

const audioOnlyTrack = {
  sourceProvider: 'local-audio',
  externalId: 'midnight-pulse',
  title: 'Midnight Pulse',
  artists: ['VYBE Research Synth'],
  artworkUrl: '/artwork/home-10.jpg',
  durationSeconds: 14,
  metadataSource: 'authorized-local-audio',
  availabilityStatus: 'available',
  audioSource: {
    provider: 'local-audio',
    externalId: 'midnight-pulse',
    streamUrl: '/audio/midnight-pulse.wav',
    availabilityStatus: 'available',
    license: 'CC0-1.0',
  },
  videoSource: {
    provider: null,
    externalId: null,
    availabilityStatus: 'unavailable',
    embeddable: false,
  },
  verifiedRecordingMatch: false,
};

const hybridTrack = {
  ...audioOnlyTrack,
  externalId: 'iframe-companion-demo',
  title: 'Evening Horizon (Hybrid Switch Demo)',
  durationSeconds: 16,
  audioSource: {
    provider: 'local-audio',
    externalId: 'iframe-companion-demo',
    streamUrl: '/audio/iframe-companion-demo.wav',
    availabilityStatus: 'available',
    license: 'CC0-1.0',
  },
  videoSource: {
    provider: 'youtube',
    externalId: 'M7lc1UVf-VE',
    availabilityStatus: 'available',
    embeddable: true,
  },
  verifiedRecordingMatch: true,
};

const ytTrackA = {
  sourceProvider: 'youtube',
  externalId: 'vid00000001',
  title: 'First Real Track',
  channelTitle: 'Channel One',
  artworkUrl: 'https://i.ytimg.com/vi/vid00000001/hqdefault.jpg',
  durationSeconds: 180,
  embeddable: true,
  availabilityStatus: 'available',
  metadataSource: 'official-provider',
};

const ytTrackB = {
  ...ytTrackA,
  externalId: 'vid00000002',
  title: 'Second Real Track',
  channelTitle: 'Channel Two',
  durationSeconds: 210,
};

function createFakeAudioDriver() {
  const instances = [];
  return {
    instances,
    factory: () => {
      const listeners = new Map();
      const el = {
        src: '',
        volume: 1,
        muted: false,
        currentTime: 0,
        duration: 16,
        ended: false,
        paused: true,
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        emit(type) {
          for (const fn of listeners.get(type) || []) fn();
        },
        load: vi.fn(() => {
          el.emit('loadedmetadata');
          el.emit('canplay');
        }),
        play: vi.fn(async () => {
          el.paused = false;
          el.emit('playing');
        }),
        pause: vi.fn(() => {
          if (!el.paused) {
            el.paused = true;
            el.emit('pause');
          }
        }),
      };
      instances.push(el);
      return el;
    },
  };
}

function createFakeYtDriver() {
  const instances = [];
  class FakePlayer {
    constructor(host, options) {
      this.host = host;
      this.options = options;
      this.volume = 100;
      this.muted = false;
      this.time = 0;
      this.duration = 180;
      this.loadVideoById = vi.fn(({ startSeconds = 0 } = {}) => {
        this.time = startSeconds;
      });
      this.cueVideoById = vi.fn();
      this.playVideo = vi.fn();
      this.pauseVideo = vi.fn();
      this.seekTo = vi.fn((sec) => {
        this.time = sec;
      });
      this.setVolume = vi.fn((v) => {
        this.volume = v;
      });
      this.mute = vi.fn(() => {
        this.muted = true;
      });
      this.unMute = vi.fn(() => {
        this.muted = false;
      });
      this.getCurrentTime = () => this.time;
      this.getDuration = () => this.duration;
      this.destroy = vi.fn();
      instances.push(this);
      setTimeout(() => options.events?.onReady?.({ target: this }), 0);
    }
  }
  return { FakePlayer, instances };
}

beforeEach(() => {
  playbackManager.destroy();
  playerManager.setTestDriver(null);
  audioEngine.setTestAudioFactory(null);
  useAuthStore.setState({ user: null, accessToken: null, initialized: true });
  usePlayerStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('Audio-first hybrid playback architecture', () => {
  it('maps YouTube IFrame error codes cleanly including 153', () => {
    expect(mapYouTubePlayerError(101)).toMatchObject({
      code: 'YOUTUBE_EMBED_RESTRICTED',
      retryable: false,
    });
    expect(mapYouTubePlayerError(153)).toMatchObject({
      code: 'YOUTUBE_EMBED_CONFIG_ERROR',
      retryable: false,
    });
    expect(mapYouTubePlayerError(5)).toMatchObject({
      code: 'YOUTUBE_HTML5_ERROR',
      retryable: true,
    });
  });

  it('defaults authorized tracks to HTML5 audio without opening a video player and keeps playing when Now Playing closes', async () => {
    const audioDriver = createFakeAudioDriver();
    const ytDriver = createFakeYtDriver();
    audioEngine.setTestAudioFactory(audioDriver.factory);
    playerManager.setTestDriver(ytDriver.FakePlayer);

    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    await act(async () => {
      usePlayerStore.getState().playNow(audioOnlyTrack);
    });

    expect(usePlayerStore.getState().playbackMode).toBe('audio');
    expect(usePlayerStore.getState().activeEngine).toBe('audio');
    expect(usePlayerStore.getState().status).toBe('playing');
    // Zero YouTube player instances created for audio-first tracks!
    expect(ytDriver.instances).toHaveLength(0);
    expect(usePlayerStore.getState().nowPlayingOpen).toBe(false);

    // Open Now Playing -> shows large album artwork, no video player, no Switch to video button.
    act(() => {
      usePlayerStore.getState().setNowPlayingOpen(true);
    });
    expect(screen.getByAltText('Midnight Pulse artwork')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Switch to video' }),
    ).not.toBeInTheDocument();

    // Closing Now Playing must NOT pause audio and must NOT emit any YouTube compliance warning.
    await userEvent.click(
      screen.getByRole('button', { name: 'Close Now Playing panel' }),
    );
    expect(usePlayerStore.getState().nowPlayingOpen).toBe(false);
    expect(usePlayerStore.getState().status).toBe('playing');
    expect(usePlayerStore.getState().complianceNotice).toBe('');
  });

  it('switches cleanly between audio and video on verified hybrid tracks without simultaneous playback', async () => {
    const audioDriver = createFakeAudioDriver();
    const ytDriver = createFakeYtDriver();
    audioEngine.setTestAudioFactory(audioDriver.factory);
    playerManager.setTestDriver(ytDriver.FakePlayer);

    useSessionStore.getState().start(hybridTrack.externalId, hybridTrack);
    useSessionStore.getState().selectMode('deeper');

    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    await act(async () => {
      usePlayerStore.getState().playNow(hybridTrack);
    });
    act(() => {
      usePlayerStore.getState().setNowPlayingOpen(true);
    });

    // Advance simulated audio position to 7s.
    audioDriver.instances[0].currentTime = 7;
    expect(usePlayerStore.getState().activeEngine).toBe('audio');

    // Switch to video -> audio pauses, video loads at ~7s, queue & Vibe Session preserved.
    await userEvent.click(
      screen.getByRole('button', { name: 'Switch to video' }),
    );
    expect(audioDriver.instances[0].pause).toHaveBeenCalled();
    expect(usePlayerStore.getState().activeEngine).toBe('video');
    expect(usePlayerStore.getState().playbackMode).toBe('video');
    expect(useSessionStore.getState().mode).toBe('deeper');
    expect(ytDriver.instances).toHaveLength(1);

    // Simulate video playing at 11s, then Switch back to audio.
    act(() => {
      usePlayerStore
        .getState()
        .onPlayerStateChange(
          'playing',
          { position: 11, duration: 16 },
          'video',
        );
    });
    ytDriver.instances[0].time = 11;

    await userEvent.click(
      screen.getByRole('button', { name: 'Switch to audio' }),
    );
    expect(ytDriver.instances[0].pauseVideo).toHaveBeenCalled();
    expect(usePlayerStore.getState().activeEngine).toBe('audio');
    expect(usePlayerStore.getState().playbackMode).toBe('audio');
    expect(audioDriver.instances[0].currentTime).toBe(11);
    expect(useSessionStore.getState().mode).toBe('deeper');
  });

  it('enforces YouTube visibility compliance only for YouTube-only tracks and switches hybrid tracks to audio on close', async () => {
    const audioDriver = createFakeAudioDriver();
    const ytDriver = createFakeYtDriver();
    audioEngine.setTestAudioFactory(audioDriver.factory);
    playerManager.setTestDriver(ytDriver.FakePlayer);

    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    // Hybrid track in video mode: closing Now Playing returns to audio mode seamlessly!
    await act(async () => {
      usePlayerStore.getState().playNow(hybridTrack);
    });
    act(() => {
      usePlayerStore.getState().switchToVideo();
      usePlayerStore
        .getState()
        .onPlayerStateChange('playing', { position: 4, duration: 16 }, 'video');
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Close Now Playing panel' }),
    );
    expect(usePlayerStore.getState().activeEngine).toBe('audio');
    expect(usePlayerStore.getState().complianceNotice).toBe('');

    // YouTube-only track: closing Now Playing pauses video and shows video-only notice.
    act(() => {
      usePlayerStore.getState().playNow(ytTrackA);
      usePlayerStore
        .getState()
        .onPlayerStateChange(
          'playing',
          { position: 10, duration: 180 },
          'video',
        );
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Close Now Playing panel' }),
    );
    expect(usePlayerStore.getState().status).toBe('paused');
    expect(usePlayerStore.getState().complianceNotice).toMatch(
      /Audio-only mode is unavailable for YouTube-only tracks/i,
    );
  });

  it('preserves queue operations and infinite-error-loop protection', () => {
    const store = usePlayerStore.getState();
    store.loadQueue([ytTrackA, ytTrackB], 0, { autoplay: true });
    store.addToQueue(audioOnlyTrack);
    expect(usePlayerStore.getState().queue).toHaveLength(3);

    store.reorderQueue(1, 2);
    expect(usePlayerStore.getState().queue[1].externalId).toBe(
      'midnight-pulse',
    );

    store.toggleShuffle();
    expect(usePlayerStore.getState().shuffle).toBe(true);
    store.toggleShuffle();
    expect(usePlayerStore.getState().shuffle).toBe(false);

    store.cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('queue');
    store.cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('one');
    store.cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('off');

    // Bounded error skip stops cleanly.
    store.loadQueue([ytTrackA, ytTrackB], 0, { autoplay: true });
    store.onPlayerError(
      {
        code: 'YOUTUBE_EMBED_RESTRICTED',
        message: 'Restricted',
        retryable: false,
      },
      'video',
    );
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    store.onPlayerError(
      {
        code: 'YOUTUBE_EMBED_RESTRICTED',
        message: 'Restricted',
        retryable: false,
      },
      'video',
    );
    expect(usePlayerStore.getState().status).toBe('error');
    expect(usePlayerStore.getState().queueIndex).toBe(1);
  });

  it('preserves pending loadVideo when toggle() / play() runs before YouTube onReady', async () => {
    const manualDrivers = [];
    class DeferredPlayer {
      constructor(host, options) {
        this.host = host;
        this.options = options;
        this.loadVideoById = vi.fn(() => {
          options.events?.onStateChange?.({ data: 1 });
        });
        this.cueVideoById = vi.fn();
        this.playVideo = vi.fn();
        this.pauseVideo = vi.fn();
        this.getCurrentTime = () => 0;
        this.getDuration = () => 180;
        this.destroy = vi.fn();
        manualDrivers.push(this);
      }
    }
    playerManager.setTestDriver(DeferredPlayer);

    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    await act(async () => {
      usePlayerStore.getState().playNow(ytTrackA);
      // Simulate user clicking bottom Play while status is still 'loading'.
      usePlayerStore.getState().toggle();
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(manualDrivers).toHaveLength(1);
    expect(manualDrivers[0].options.videoId).toBe('vid00000001');

    act(() => {
      manualDrivers[0].options.events.onReady({ target: manualDrivers[0] });
    });

    expect(manualDrivers[0].loadVideoById).toHaveBeenCalledWith({
      videoId: 'vid00000001',
      startSeconds: 0,
    });
    expect(usePlayerStore.getState().status).toBe('playing');
  });

  it('remounts YouTube player cleanly if previous host iframe was detached (HMR/remount)', async () => {
    const connectedInstances = [];
    class DomPlayer {
      constructor(host, options) {
        this.options = options;
        this.iframe = document.createElement('iframe');
        host.replaceChildren(this.iframe);
        this.loadVideoById = vi.fn(() => {
          options.events?.onStateChange?.({ data: 1 });
        });
        this.cueVideoById = vi.fn();
        this.playVideo = vi.fn();
        this.pauseVideo = vi.fn();
        this.getIframe = () => this.iframe;
        this.getCurrentTime = () => 0;
        this.getDuration = () => 180;
        this.destroy = vi.fn(() => this.iframe.remove());
        connectedInstances.push(this);
        setTimeout(() => options.events?.onReady?.({ target: this }), 0);
      }
    }
    playerManager.setTestDriver(DomPlayer);

    const first = render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    await act(async () => {
      usePlayerStore.getState().playNow(ytTrackA);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(connectedInstances).toHaveLength(1);

    // Unmount first shell (iframe.isConnected -> false), then mount fresh shell.
    first.unmount();
    expect(connectedInstances[0].iframe.isConnected).toBe(false);

    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    await act(async () => {
      usePlayerStore.getState().playNow(ytTrackB);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(connectedInstances).toHaveLength(2);
    expect(connectedInstances[1].loadVideoById).toHaveBeenCalledWith({
      videoId: 'vid00000002',
      startSeconds: 0,
    });
    expect(usePlayerStore.getState().status).toBe('playing');
  });

  it('resolves HTML5 audio restart to playing even if browser does not re-emit playing event', async () => {
    const audioInstances = [];
    audioEngine.setTestAudioFactory(() => {
      const listeners = new Map();
      let playCount = 0;
      const el = {
        src: '',
        volume: 1,
        muted: false,
        currentTime: 0,
        duration: 14,
        ended: false,
        paused: true,
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        emit(type) {
          for (const fn of listeners.get(type) || []) fn();
        },
        load: vi.fn(),
        play: vi.fn(async () => {
          playCount += 1;
          el.paused = false;
          if (playCount === 1) {
            el.emit('playing');
          }
          // Second call intentionally omits 'playing' event to verify fallback sync.
        }),
        pause: vi.fn(() => {
          el.paused = true;
          el.emit('pause');
        }),
      };
      audioInstances.push(el);
      return el;
    });

    await act(async () => {
      usePlayerStore.getState().playNow(audioOnlyTrack);
    });
    expect(usePlayerStore.getState().status).toBe('playing');

    await act(async () => {
      usePlayerStore.getState().playNow(audioOnlyTrack);
    });
    expect(usePlayerStore.getState().status).toBe('playing');
  });

  it('recovers from stalled YouTube video loading instead of spinning forever', async () => {
    vi.useFakeTimers();
    try {
      class StalledPlayer {
        constructor(host, options) {
          this.options = options;
          this.loadVideoById = vi.fn();
          this.cueVideoById = vi.fn();
          this.playVideo = vi.fn();
          this.pauseVideo = vi.fn();
          this.getPlayerState = () => -1;
          this.getCurrentTime = () => 0;
          this.getDuration = () => 180;
          this.destroy = vi.fn();
          setTimeout(() => options.events?.onReady?.({ target: this }), 10);
        }
      }
      playerManager.setTestDriver(StalledPlayer);

      render(
        <MemoryRouter>
          <GlobalPlayerShell />
        </MemoryRouter>,
      );

      act(() => {
        usePlayerStore.getState().playNow(ytTrackA);
      });
      expect(usePlayerStore.getState().status).toBe('loading');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      // Still unstarted after onReady; now advance past stalled-load timeout.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_100);
      });

      expect(usePlayerStore.getState().status).toBe('paused');
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues independent HTML5 audio across visibilitychange, window blur, and GlobalPlayerShell unmount', async () => {
    const audioDriver = createFakeAudioDriver();
    audioEngine.setTestAudioFactory(audioDriver.factory);

    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      const view = render(
        <MemoryRouter>
          <GlobalPlayerShell />
        </MemoryRouter>,
      );

      await act(async () => {
        usePlayerStore.getState().playNow(audioOnlyTrack);
      });
      expect(usePlayerStore.getState().status).toBe('playing');

      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('blur'));
      });
      // Unmount shell (e.g., navigating to /login outside AppLayout).
      view.unmount();

      expect(audioDriver.instances[0].pause).not.toHaveBeenCalled();
      expect(usePlayerStore.getState().status).toBe('playing');

      // Advance audio time while hidden, then return to tab with fresh shell.
      audioDriver.instances[0].currentTime = 6;
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: false,
      });
      render(
        <MemoryRouter>
          <GlobalPlayerShell />
        </MemoryRouter>,
      );
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(usePlayerStore.getState().status).toBe('playing');
      expect(usePlayerStore.getState().position).toBe(6);
    } finally {
      if (originalHidden) {
        Object.defineProperty(document, 'hidden', originalHidden);
      } else {
        delete document.hidden;
      }
    }
  });

  it('synchronizes full Media Session API metadata, playbackState, position state, and transport handlers', async () => {
    const audioDriver = createFakeAudioDriver();
    audioEngine.setTestAudioFactory(audioDriver.factory);

    const handlers = new Map();
    const setPositionState = vi.fn();
    const mockMediaSession = {
      metadata: null,
      playbackState: 'none',
      setPositionState,
      setActionHandler: vi.fn((action, fn) => {
        handlers.set(action, fn);
      }),
    };
    const originalMediaSession = Object.getOwnPropertyDescriptor(
      navigator,
      'mediaSession',
    );
    const originalMediaMetadata = window.MediaMetadata;

    class MockMediaMetadata {
      constructor(init) {
        Object.assign(this, init);
      }
    }

    try {
      Object.defineProperty(navigator, 'mediaSession', {
        configurable: true,
        value: mockMediaSession,
      });
      window.MediaMetadata = MockMediaMetadata;

      await act(async () => {
        usePlayerStore.getState().playNow(audioOnlyTrack);
      });

      expect(mockMediaSession.metadata).toMatchObject({
        title: 'Midnight Pulse',
        artist: 'VYBE Research Synth',
        album: 'VYBE Music',
      });
      expect(mockMediaSession.metadata.artwork[0].src).toMatch(/^https?:\/\//);
      expect(mockMediaSession.playbackState).toBe('playing');
      expect(setPositionState).toHaveBeenCalledWith({
        duration: 16,
        playbackRate: 1,
        position: 0,
      });

      act(() => {
        handlers.get('seekto')({ seekTime: 8 });
      });
      expect(usePlayerStore.getState().position).toBe(8);
      expect(setPositionState).toHaveBeenLastCalledWith({
        duration: 16,
        playbackRate: 1,
        position: 8,
      });

      act(() => {
        handlers.get('seekforward')({ seekOffset: 3 });
      });
      expect(usePlayerStore.getState().position).toBe(11);

      act(() => {
        handlers.get('seekbackward')({ seekOffset: 3 });
      });
      expect(usePlayerStore.getState().position).toBe(8);

      act(() => {
        handlers.get('pause')();
      });
      expect(usePlayerStore.getState().status).toBe('paused');
      expect(mockMediaSession.playbackState).toBe('paused');

      await act(async () => {
        handlers.get('play')();
      });
      expect(usePlayerStore.getState().status).toBe('playing');

      act(() => {
        usePlayerStore.getState().reset();
      });
      expect(mockMediaSession.metadata).toBeNull();
      expect(mockMediaSession.playbackState).toBe('none');
    } finally {
      if (originalMediaSession) {
        Object.defineProperty(navigator, 'mediaSession', originalMediaSession);
      } else {
        delete navigator.mediaSession;
      }
      if (originalMediaMetadata) {
        window.MediaMetadata = originalMediaMetadata;
      } else {
        delete window.MediaMetadata;
      }
    }
  });

  it('pauses YouTube video on GlobalPlayerShell unmount to enforce visibility compliance', async () => {
    const ytDriver = createFakeYtDriver();
    playerManager.setTestDriver(ytDriver.FakePlayer);

    const view = render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    act(() => {
      usePlayerStore.getState().playNow(ytTrackA);
    });

    await waitFor(() => {
      expect(ytDriver.instances.length).toBeGreaterThan(0);
      expect(ytDriver.instances[0].loadVideoById).toHaveBeenCalled();
    });

    view.unmount();
    expect(ytDriver.instances[0].pauseVideo).toHaveBeenCalled();
  });
});
