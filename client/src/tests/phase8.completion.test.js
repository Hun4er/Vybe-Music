import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../features/player/audioEngine.js';
import { playbackManager } from '../features/player/playbackManager.js';
import { usePlayerStore } from '../store/playerStore.js';

function createTimedFakeAudio() {
  const listeners = new Map();
  const el = {
    src: '',
    volume: 1,
    muted: false,
    currentTime: 0,
    duration: 30,
    ended: false,
    paused: true,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type) {
      for (const fn of listeners.get(type) || []) fn();
    },
    load() {
      el.ended = false;
      el.emit('loadedmetadata');
      el.emit('canplay');
    },
    async play() {
      el.paused = false;
      el.ended = false;
      el.emit('playing');
    },
    pause() {
      if (!el.paused) {
        el.paused = true;
        el.emit('pause');
      }
    },
  };
  return el;
}

const sampleTrack = {
  id: 'fma_small:000002',
  sourceProvider: 'research-audio',
  externalId: 'fma_small:000002',
  researchRecordingId: 'fma_small:000002',
  title: 'Food',
  artists: ['AWOL'],
  durationSeconds: 30,
  artworkUrl: '/artwork/home-2.jpg',
  availabilityStatus: 'available',
  audioSource: {
    provider: 'research-audio',
    externalId: 'fma_small:000002',
    streamUrl:
      'http://localhost:5000/api/v1/recommendations/audio/fma_small%3A000002',
    availabilityStatus: 'available',
    license: 'Attribution-NonCommercial-ShareAlike 3.0 International',
  },
  videoSource: {
    provider: null,
    externalId: null,
    availabilityStatus: 'unavailable',
    embeddable: false,
  },
};

describe('Phase 8 Client Qualifying Listening Accumulation & Replay', () => {
  let fakeEl;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    fakeEl = createTimedFakeAudio();
    audioEngine.setTestAudioFactory(() => fakeEl);
    playbackManager.setCallbacks({
      onReady: (engine) => usePlayerStore.getState().onPlayerReady(engine),
      onStateChange: (nextStatus, meta, sourceEngine) =>
        usePlayerStore
          .getState()
          .onPlayerStateChange(nextStatus, meta, sourceEngine),
      onError: (err, sourceEngine) =>
        usePlayerStore.getState().onPlayerError(err, sourceEngine),
    });
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    audioEngine.setTestAudioFactory(null);
    usePlayerStore.getState().reset();
    vi.useRealTimers();
  });

  it('accumulates natural wall-clock playback duration accurately', async () => {
    await audioEngine.load(sampleTrack.audioSource.streamUrl, {
      autoplay: true,
    });
    vi.advanceTimersByTime(30_000);
    fakeEl.currentTime = 30;
    fakeEl.ended = true;
    fakeEl.emit('ended');
    expect(audioEngine.getObservedListeningSeconds()).toBeCloseTo(30, 2);
  });

  it('does not count direct seek-to-end as qualifying listening time', async () => {
    await audioEngine.load(sampleTrack.audioSource.streamUrl, {
      autoplay: true,
    });
    vi.advanceTimersByTime(250);
    audioEngine.seekTo(29.8);
    vi.advanceTimersByTime(200);
    fakeEl.currentTime = 30;
    fakeEl.ended = true;
    fakeEl.emit('ended');
    expect(audioEngine.getObservedListeningSeconds()).toBeLessThan(1);
  });

  it('counts only brief listening + seek-to-end (3s, not inflated to 30s)', async () => {
    await audioEngine.load(sampleTrack.audioSource.streamUrl, {
      autoplay: true,
    });
    vi.advanceTimersByTime(3000);
    audioEngine.seekTo(29.5);
    vi.advanceTimersByTime(500);
    fakeEl.currentTime = 30;
    fakeEl.ended = true;
    fakeEl.emit('ended');
    expect(audioEngine.getObservedListeningSeconds()).toBeCloseTo(3.5, 2);
  });

  it('excludes paused intervals when pausing and resuming', async () => {
    await audioEngine.load(sampleTrack.audioSource.streamUrl, {
      autoplay: true,
    });
    vi.advanceTimersByTime(5000);
    audioEngine.pause();
    vi.advanceTimersByTime(12_000);
    await audioEngine.play();
    vi.advanceTimersByTime(11_000);
    fakeEl.currentTime = 30;
    fakeEl.ended = true;
    fakeEl.emit('ended');
    expect(audioEngine.getObservedListeningSeconds()).toBeCloseTo(16, 2);
  });

  it('does not double-count listening duration on repeated progress ticks', async () => {
    const store = usePlayerStore.getState();
    store.loadQueue([sampleTrack], 0, { autoplay: false });
    playbackManager.loadTrack(sampleTrack, { mode: 'audio', autoplay: true });
    await Promise.resolve();
    for (let i = 0; i < 20; i += 1) {
      vi.advanceTimersByTime(200);
      usePlayerStore.getState().onPositionTick(i * 0.2, 30);
    }
    expect(playbackManager.getObservedListeningSeconds()).toBeCloseTo(4, 2);
  });

  it('resets accumulated duration and rotates playbackOccurrenceId on explicit replay', async () => {
    usePlayerStore.getState().loadQueue([sampleTrack], 0, { autoplay: true });
    await Promise.resolve();
    const firstOcc = usePlayerStore.getState().playbackOccurrenceId;
    vi.advanceTimersByTime(6000);
    expect(playbackManager.getObservedListeningSeconds()).toBeCloseTo(6, 2);

    // Explicit replay via repeat-one completion rotates occurrence & resets duration
    usePlayerStore.setState({
      repeatMode: 'one',
      hasStartedCurrentInstance: true,
    });
    fakeEl.ended = true;
    fakeEl.emit('ended');
    await Promise.resolve();

    const secondOcc = usePlayerStore.getState().playbackOccurrenceId;
    expect(firstOcc).toBeTruthy();
    expect(secondOcc).toBeTruthy();
    expect(secondOcc).not.toBe(firstOcc);
    expect(playbackManager.getObservedListeningSeconds()).toBeLessThan(0.5);
  });
});
