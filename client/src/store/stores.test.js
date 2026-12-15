import { beforeEach, describe, expect, it } from 'vitest';
import { usePlayerStore } from './playerStore.js';
import { useSessionStore } from './sessionStore.js';
import { useUiStore } from './uiStore.js';
beforeEach(() => {
  usePlayerStore.getState().reset();
  useSessionStore.getState().reset();
});
describe('player boundaries', () => {
  it('clamps position and volume to valid ranges', () => {
    const store = usePlayerStore.getState();
    store.seek(9999);
    store.setVolume(-1);
    expect(usePlayerStore.getState().position).toBe(238);
    expect(usePlayerStore.getState().volume).toBe(0);
    store.seek(-100);
    store.setVolume(300);
    expect(usePlayerStore.getState().position).toBe(0);
    expect(usePlayerStore.getState().volume).toBe(100);
  });
  it('ignores non-finite controls and invalid queue indices', () => {
    const store = usePlayerStore.getState();
    store.seek(NaN);
    store.setVolume(Infinity);
    store.selectTrack(-1);
    store.selectTrack(99);
    expect(usePlayerStore.getState().position).toBe(0);
    expect(usePlayerStore.getState().volume).toBe(70);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
  });
  it('resets playback position on track selection', () => {
    const store = usePlayerStore.getState();
    store.seek(120);
    store.toggle();
    store.next();
    expect(usePlayerStore.getState()).toMatchObject({
      queueIndex: 1,
      status: 'paused',
      position: 0,
      duration: 316,
    });
  });
  it('handles an empty queue without pretending to play', () => {
    usePlayerStore.getState().loadQueue([]);
    usePlayerStore.getState().toggle();
    expect(usePlayerStore.getState()).toMatchObject({
      currentTrack: null,
      queueIndex: -1,
      status: 'paused',
    });
  });
});
describe('session and UI state', () => {
  it('rejects empty names and unsupported modes', () => {
    const store = useSessionStore.getState();
    store.rename('  ');
    store.selectMode('sadness-score');
    expect(useSessionStore.getState()).toMatchObject({
      name: 'Evening Drift',
      mode: 'stay',
    });
  });
  it('starts a clean session after ending', () => {
    const store = useSessionStore.getState();
    store.end();
    store.save();
    store.start('kasoor');
    expect(useSessionStore.getState()).toMatchObject({
      status: 'active',
      seedTrackId: 'kasoor',
      saved: false,
    });
  });
  it('opens and closes responsive navigation and dialogs', () => {
    const store = useUiStore.getState();
    store.closeSidebar();
    store.toggleSidebar();
    store.openModal('rename');
    expect(useUiStore.getState()).toMatchObject({
      sidebarOpen: true,
      modal: 'rename',
    });
    store.closeSidebar();
    store.closeModal();
    expect(useUiStore.getState()).toMatchObject({
      sidebarOpen: false,
      modal: null,
    });
  });
});
