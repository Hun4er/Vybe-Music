import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { LoginPage } from '../pages/LoginPage.jsx';
import { LibraryPage } from '../pages/LibraryPage.jsx';
import { authService } from '../services/auth.service.js';
import { libraryService } from '../services/library.service.js';
import { playlistService } from '../services/playlist.service.js';
import { useAuthStore } from '../store/auth.store.js';
vi.mock('../services/auth.service.js', () => ({
  authService: { login: vi.fn(), register: vi.fn() },
}));
vi.mock('../services/library.service.js', () => ({
  libraryService: { list: vi.fn(), save: vi.fn(), remove: vi.fn() },
}));
vi.mock('../services/playlist.service.js', () => ({
  playlistService: { create: vi.fn() },
}));
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, accessToken: null, initialized: true });
});
const mount = (page) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={page} />
        <Route path="/library" element={<h1>Private library destination</h1>} />
        <Route path="/playlists/:id" element={<h1>Created playlist</h1>} />
      </Routes>
    </MemoryRouter>,
  );
describe('account forms', () => {
  it('shows password visibility, loading and server errors on login', async () => {
    let fail;
    authService.login.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    mount(<LoginPage />);
    await userEvent.type(
      screen.getByLabelText('Email address'),
      'listener@example.test',
    );
    await userEvent.type(
      screen.getByLabelText('Password', { exact: true }),
      'fictional passphrase',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Show password' }),
    );
    expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute(
      'type',
      'text',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in', exact: true }),
    );
    expect(screen.getByRole('button', { name: 'Please wait…' })).toBeDisabled();
    fail({
      response: {
        data: { error: { message: 'Email or password is incorrect' } },
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Email or password is incorrect',
    );
  });
  it('rejects mismatched registration passwords before making a request', async () => {
    mount(<LoginPage registration />);
    await userEvent.type(screen.getByLabelText('Display name'), 'Listener');
    await userEvent.type(
      screen.getByLabelText('Email address'),
      'listener@example.test',
    );
    await userEvent.type(
      screen.getByLabelText('Password', { exact: true }),
      'fictional passphrase',
    );
    await userEvent.type(
      screen.getByLabelText('Confirm password'),
      'different passphrase',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Create account', exact: true }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Passwords must match');
    expect(authService.register).not.toHaveBeenCalled();
  });
  it('submits matching registration fields and navigates to the private library', async () => {
    authService.register.mockResolvedValue({ id: 'listener' });
    mount(<LoginPage registration />);
    await userEvent.type(screen.getByLabelText('Display name'), 'Listener');
    await userEvent.type(
      screen.getByLabelText('Email address'),
      'listener@example.test',
    );
    await userEvent.type(
      screen.getByLabelText('Password', { exact: true }),
      'fictional passphrase',
    );
    await userEvent.type(
      screen.getByLabelText('Confirm password'),
      'fictional passphrase',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Create account', exact: true }),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Private library destination',
      }),
    ).toBeVisible();
    expect(authService.register).toHaveBeenCalledWith({
      displayName: 'Listener',
      email: 'listener@example.test',
      password: 'fictional passphrase',
      confirmPassword: 'fictional passphrase',
    });
  });
});
describe('library states and actions', () => {
  const empty = { items: [], total: 0, page: 1, limit: 20, hasMore: false };
  it('offers retry after a failed library request and renders an honest empty state', async () => {
    libraryService.list
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(empty);
    mount(<LibraryPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to reach VYBE',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'No saved tracks yet' }),
    ).toBeVisible();
  });
  it('removes a saved track and reloads persisted results', async () => {
    libraryService.list
      .mockResolvedValueOnce({
        ...empty,
        total: 1,
        items: [
          {
            _id: 'saved',
            trackId: {
              _id: 'track',
              title: 'Fixture',
              artists: ['Sample'],
              artworkUrl: '/artwork/home-6.jpg',
            },
          },
        ],
      })
      .mockResolvedValue(empty);
    libraryService.remove.mockResolvedValue();
    mount(<LibraryPage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove saved track' }),
    );
    await waitFor(() =>
      expect(libraryService.remove).toHaveBeenCalledWith('track'),
    );
    expect(
      await screen.findByRole('heading', { name: 'No saved tracks yet' }),
    ).toBeVisible();
  });
  it('creates a private playlist through the accessible form', async () => {
    libraryService.list.mockResolvedValue(empty);
    playlistService.create.mockResolvedValue({ _id: 'playlist' });
    mount(<LibraryPage />);
    await screen.findByRole('heading', { name: 'No saved tracks yet' });
    await userEvent.click(
      screen.getByRole('button', { name: 'Create playlist', exact: true }),
    );
    await userEvent.type(screen.getByLabelText('Playlist name'), 'Night Drive');
    await userEvent.click(
      screen.getAllByRole('button', {
        name: 'Create playlist',
        exact: true,
      })[1],
    );
    expect(
      await screen.findByRole('heading', { name: 'Created playlist' }),
    ).toBeVisible();
    expect(playlistService.create).toHaveBeenCalledWith({
      name: 'Night Drive',
      description: '',
    });
  });
});
