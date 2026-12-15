import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  mapYouTubePlayerError,
  playerManager,
} from '../features/player/playerManager.js';
import { usePlayerStore } from '../store/playerStore.js';
import { useAuthStore } from '../store/auth.store.js';
import { GlobalPlayerShell } from '../features/player/GlobalPlayerShell.jsx';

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

const ytTrackC = {
  ...ytTrackA,
  externalId: 'vid00000003',
  title: 'Third Real Track',
};

function createFakeYtDriver() {
  const instances = [];
  class FakePlayer {
    constructor(el, opts) {
      this.el = el;
      this.opts = opts;
      this.volume = 100;
      this.muted = false;
      this.time = 0;
      this.duration = 180;
      this.loadVideoById = vi.fn();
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
      setTimeout(() => opts.events?.onReady?.({ target: this }), 0);
    }
  }
  return { FakePlayer, instances };
}

beforeEach(() => {
  playerManager.destroy();
  playerManager.setTestDriver(null);
  useAuthStore.setState({ user: null, accessToken: null, initialized: true });
  usePlayerStore.getState().reset();
});

describe('YouTube playerManager and playback store', () => {
  it('maps YouTube IFrame error codes cleanly', () => {
    expect(mapYouTubePlayerError(101)).toMatchObject({
      code: 'YOUTUBE_EMBED_RESTRICTED',
      retryable: false,
    });
    expect(mapYouTubePlayerError(150)).toMatchObject({
      code: 'YOUTUBE_EMBED_RESTRICTED',
      retryable: false,
    });
    expect(mapYouTubePlayerError(100)).toMatchObject({
      code: 'YOUTUBE_NOT_FOUND',
      retryable: false,
    });
    expect(mapYouTubePlayerError(5)).toMatchObject({
      code: 'YOUTUBE_HTML5_ERROR',
      retryable: true,
    });
  });

  it('tracks active listening duration only while playing and excludes seeking/pausing', async () => {
    vi.useFakeTimers();
    const { FakePlayer, instances } = createFakeYtDriver();
    playerManager.setTestDriver(FakePlayer);

    const host = document.createElement('div');
    const onStateChange = vi.fn();
    await playerManager.mount(host, { onStateChange });
    vi.runAllTimers();

    const inst = instances[0];
    expect(playerManager.isReady()).toBe(true);

    // Emit PLAYING, advance 4s, PAUSE, advance 10s, SEEK, RESUME, advance 2s
    inst.opts.events.onStateChange({ data: 1 });
    vi.advanceTimersByTime(4000);
    inst.opts.events.onStateChange({ data: 2 });
    vi.advanceTimersByTime(10000);
    playerManager.seekTo(120);
    inst.opts.events.onStateChange({ data: 1 });
    vi.advanceTimersByTime(2000);

    expect(playerManager.getObservedListeningSeconds()).toBe(6);
    vi.useRealTimers();
  });

  it('supports queue addition, playNext, removal, reordering, shuffle, and repeat modes', () => {
    const store = usePlayerStore.getState();
    store.loadQueue([ytTrackA], 0, { autoplay: false });
    store.addToQueue(ytTrackC);
    store.playNext(ytTrackB);

    expect(usePlayerStore.getState().queue.map((t) => t.externalId)).toEqual([
      'vid00000001',
      'vid00000002',
      'vid00000003',
    ]);

    store.reorderQueue(1, 2);
    expect(usePlayerStore.getState().queue.map((t) => t.externalId)).toEqual([
      'vid00000001',
      'vid00000003',
      'vid00000002',
    ]);

    const middleId = usePlayerStore.getState().queue[1].queueItemId;
    store.removeFromQueue(middleId);
    expect(usePlayerStore.getState().queue.map((t) => t.externalId)).toEqual([
      'vid00000001',
      'vid00000002',
    ]);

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
  });

  it('prevents infinite error loops when multiple unavailable tracks exist in queue', () => {
    const store = usePlayerStore.getState();
    store.loadQueue([ytTrackA, ytTrackB], 0, { autoplay: true });
    store.onPlayerError({
      code: 'YOUTUBE_EMBED_RESTRICTED',
      message: 'Restricted',
      retryable: false,
    });
    // Advanced to track B once; second error stops at track B rather than looping infinitely
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    store.onPlayerError({
      code: 'YOUTUBE_EMBED_RESTRICTED',
      message: 'Restricted',
      retryable: false,
    });
    expect(usePlayerStore.getState().status).toBe('error');
    expect(usePlayerStore.getState().queueIndex).toBe(1);
  });

  it('keeps a single player instance across Standard, Expanded, and Immersive modes and pauses when hidden', async () => {
    const { FakePlayer, instances } = createFakeYtDriver();
    playerManager.setTestDriver(FakePlayer);

    usePlayerStore.getState().playNow(ytTrackA);
    render(
      <MemoryRouter>
        <GlobalPlayerShell />
      </MemoryRouter>,
    );

    expect(instances).toHaveLength(1);
    const frame = screen.getByTestId('youtube-player-frame');
    expect(frame).toBeInTheDocument();

    // Switch presentation modes and verify same DOM host & single player instance.
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(usePlayerStore.getState().presentationMode).toBe('expanded');
    expect(instances).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Immersive' }));
    expect(usePlayerStore.getState().presentationMode).toBe('immersive');
    expect(instances).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Standard' }));
    expect(usePlayerStore.getState().presentationMode).toBe('standard');

    // Simulate active playing state, then close Now Playing panel -> must pause for YouTube compliance.
    usePlayerStore
      .getState()
      .onPlayerStateChange('playing', { position: 10, duration: 180 });
    expect(usePlayerStore.getState().status).toBe('playing');

    await userEvent.click(
      screen.getByRole('button', { name: 'Close Now Playing panel' }),
    );
    expect(usePlayerStore.getState().status).toBe('paused');
    expect(usePlayerStore.getState().nowPlayingOpen).toBe(false);
    expect(
      screen.getByText(/official YouTube video player must remain visible/i),
    ).toBeVisible();
  });
});
