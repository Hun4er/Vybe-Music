import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from './sessionStore.js';
import { useAuthStore } from './auth.store.js';
import { sessionService } from '../services/session.service.js';
import { trackService } from '../services/track.service.js';
vi.mock('../services/session.service.js', () => ({
  sessionService: {
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    save: vi.fn(),
    end: vi.fn(),
    resume: vi.fn(),
  },
}));
vi.mock('../services/track.service.js', () => ({
  trackService: { fixture: vi.fn() },
}));
const record = {
  _id: 'session',
  name: 'Evening',
  status: 'active',
  recommendationMode: 'stay',
  selectedMood: 'Warm',
};
beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.getState().reset();
  useAuthStore.setState({
    user: { id: 'owner', preferences: { defaultMode: 'stay' } },
    accessToken: 'test-token',
    initialized: true,
  });
});
describe('persistent sessions', () => {
  it('creates a session with a validated fixture seed', async () => {
    trackService.fixture.mockResolvedValue({ _id: 'seed' });
    sessionService.create.mockResolvedValue(record);
    await useSessionStore.getState().createPersistent();
    expect(sessionService.create).toHaveBeenCalledWith({
      name: 'Evening Drift',
      recommendationMode: 'stay',
      seedTrackId: 'seed',
    });
    expect(useSessionStore.getState()).toMatchObject({
      persisted: true,
      id: 'session',
      name: 'Evening',
      busy: false,
    });
  });
  it('keeps prior state and exposes errors when a rename fails', async () => {
    useSessionStore.setState({
      persisted: true,
      id: 'session',
      name: 'Evening',
    });
    sessionService.update.mockRejectedValue(new Error('offline'));
    expect(await useSessionStore.getState().rename('Changed')).toBe(false);
    expect(useSessionStore.getState()).toMatchObject({
      name: 'Evening',
      busy: false,
    });
    expect(useSessionStore.getState().error).toContain('Unable to reach');
  });
  it('saves, ends and resumes using server-confirmed state', async () => {
    useSessionStore.setState({ persisted: true, id: 'session' });
    sessionService.save.mockResolvedValue({ ...record, savedAt: '2026-12-15' });
    await useSessionStore.getState().save();
    expect(useSessionStore.getState().saved).toBe(true);
    sessionService.end.mockResolvedValue({ ...record, status: 'completed' });
    await useSessionStore.getState().end();
    expect(useSessionStore.getState().status).toBe('ended');
    sessionService.resume.mockResolvedValue(record);
    await useSessionStore.getState().resume();
    expect(useSessionStore.getState().status).toBe('active');
  });
  it('ignores stale loads and private results after identity changes', async () => {
    let finish;
    sessionService.get
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({ ...record, _id: 'new' });
    const old = useSessionStore.getState().load('old');
    await useSessionStore.getState().load('new');
    finish({ ...record, _id: 'old' });
    await old;
    expect(useSessionStore.getState().id).toBe('new');
    sessionService.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = useSessionStore.getState().load('private');
    useAuthStore.setState({ user: null });
    useSessionStore.getState().reset();
    finish({ ...record, _id: 'private' });
    await pending;
    expect(useSessionStore.getState().persisted).toBe(false);
  });
});
