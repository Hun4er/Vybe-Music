import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
const { adapter } = vi.hoisted(() => ({ adapter: vi.fn() }));
vi.mock('axios', async (original) => {
  const module = await original();
  return {
    ...module,
    default: {
      ...module.default,
      create: (options) => module.default.create({ ...options, adapter }),
    },
  };
});
import { AxiosError } from 'axios';
import {
  api,
  clearAuthentication,
  refreshAuthentication,
} from '../services/api.js';
import { authService } from '../services/auth.service.js';
import { useAuthStore } from '../store/auth.store.js';
import { ProtectedRoute } from '../routes/ProtectedRoute.jsx';
import { safeDestination } from '../utils/safeDestination.js';

const response = (config, data) => ({
  config,
  status: 200,
  statusText: 'OK',
  headers: {},
  data: { success: true, data },
});
const reject = (config, status = 401) =>
  Promise.reject(
    new AxiosError(
      'Request failed',
      'ERR_BAD_REQUEST',
      config,
      {},
      { status, config, data: { error: { message: 'Sign in to continue' } } },
    ),
  );
beforeEach(() => {
  adapter.mockReset();
  clearAuthentication();
});
describe('authentication state and requests', () => {
  it('restores through one shared refresh request without browser storage', async () => {
    useAuthStore.setState({ initialized: false });
    adapter.mockImplementation(async (config) =>
      response(
        config,
        config.url === '/auth/csrf'
          ? { csrfToken: 'csrf' }
          : { user: { id: 'alice' }, accessToken: 'fresh' },
      ),
    );
    await Promise.all([authService.initialize(), authService.initialize()]);
    expect(
      adapter.mock.calls.filter(([config]) => config.url === '/auth/refresh'),
    ).toHaveLength(1);
    expect(useAuthStore.getState()).toMatchObject({
      initialized: true,
      accessToken: 'fresh',
      user: { id: 'alice' },
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
  it('refreshes concurrent 401 responses once and retries each once', async () => {
    useAuthStore
      .getState()
      .accept({ user: { id: 'alice' }, accessToken: 'old' });
    adapter.mockImplementation(async (config) => {
      if (config.url === '/auth/csrf')
        return response(config, { csrfToken: 'csrf' });
      if (config.url === '/auth/refresh')
        return response(config, { user: { id: 'alice' }, accessToken: 'new' });
      if (!config._retried) return reject(config);
      expect(config.headers.Authorization).toBe('Bearer new');
      return response(config, { items: [] });
    });
    await Promise.all([api.get('/sessions'), api.get('/library/saved-tracks')]);
    expect(
      adapter.mock.calls.filter(([config]) => config.url === '/auth/refresh'),
    ).toHaveLength(1);
  });
  it('stops after the original request has been retried once', async () => {
    useAuthStore
      .getState()
      .accept({ user: { id: 'alice' }, accessToken: 'old' });
    adapter.mockImplementation(async (config) => {
      if (config.url === '/auth/csrf')
        return response(config, { csrfToken: 'csrf' });
      if (config.url === '/auth/refresh')
        return response(config, { user: { id: 'alice' }, accessToken: 'new' });
      return reject(config);
    });
    await expect(api.get('/sessions')).rejects.toThrow();
    expect(
      adapter.mock.calls.filter(([config]) => config.url === '/sessions'),
    ).toHaveLength(2);
  });
  it('clears identity on refresh failure and does not retry login', async () => {
    adapter.mockImplementation(async (config) =>
      config.url === '/auth/csrf'
        ? response(config, { csrfToken: 'csrf' })
        : reject(config),
    );
    await expect(
      authService.login({
        email: 'fiction@example.test',
        password: 'fictional passphrase',
      }),
    ).rejects.toThrow();
    expect(
      adapter.mock.calls.some(([config]) => config.url === '/auth/refresh'),
    ).toBe(false);
    useAuthStore
      .getState()
      .accept({ user: { id: 'alice' }, accessToken: 'old' });
    await expect(api.get('/sessions')).rejects.toThrow();
    expect(useAuthStore.getState()).toMatchObject({
      user: null,
      accessToken: null,
      initialized: true,
    });
  });
  it('does not restore identity from an in-flight refresh after local logout', async () => {
    let resolveRefresh;
    adapter.mockImplementation(async (config) => {
      if (config.url === '/auth/csrf')
        return response(config, { csrfToken: 'csrf' });
      return new Promise((resolve) => {
        resolveRefresh = () =>
          resolve(
            response(config, { user: { id: 'alice' }, accessToken: 'new' }),
          );
      });
    });
    const pending = refreshAuthentication();
    await vi.waitFor(() => expect(resolveRefresh).toBeDefined());
    clearAuthentication();
    resolveRefresh();
    await expect(pending).rejects.toThrow('Authentication changed');
    expect(useAuthStore.getState().user).toBeNull();
  });
  it('clears state only after server logout succeeds', async () => {
    useAuthStore
      .getState()
      .accept({ user: { id: 'alice' }, accessToken: 'old' });
    adapter.mockImplementation(async (config) =>
      response(config, { csrfToken: 'csrf' }),
    );
    await authService.logout();
    expect(useAuthStore.getState().user).toBeNull();
    expect(
      adapter.mock.calls.some(([config]) => config.url === '/auth/logout'),
    ).toBe(true);
  });
});
describe('private route boundaries', () => {
  function routes() {
    return render(
      <MemoryRouter initialEntries={['/private']}>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/private" element={<h1>Private page</h1>} />
          </Route>
          <Route path="/login" element={<h1>Sign in</h1>} />
        </Routes>
      </MemoryRouter>,
    );
  }
  it('does not flash private content during initialization', () => {
    useAuthStore.setState({ initialized: false });
    routes();
    expect(screen.getByRole('status')).toHaveTextContent('Restoring');
    expect(screen.queryByText('Private page')).not.toBeInTheDocument();
  });
  it('redirects signed-out users and permits authenticated users', () => {
    const view = routes();
    expect(screen.getByText('Sign in')).toBeInTheDocument();
    view.unmount();
    useAuthStore
      .getState()
      .accept({ user: { id: 'alice' }, accessToken: 'token' });
    routes();
    expect(screen.getByText('Private page')).toBeInTheDocument();
  });
  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/login',
    '/register',
    '/\nevil.example',
  ])('rejects unsafe destinations: %s', (value) => {
    expect(safeDestination(value)).toBe('/library');
  });
  it('preserves an internal intended destination', () =>
    expect(safeDestination('/session/abc?view=saved')).toBe(
      '/session/abc?view=saved',
    ));
});
