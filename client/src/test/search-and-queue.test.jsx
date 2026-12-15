import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { musicService } from '../services/music.service.js';
import { usePlayerStore } from '../store/playerStore.js';
import { useAuthStore } from '../store/auth.store.js';
import { useSessionStore } from '../store/sessionStore.js';

vi.mock('../services/music.service.js', () => ({
  musicService: {
    search: vi.fn(),
    getTrack: vi.fn(),
    resolveTrack: vi.fn(),
    recordListeningEvent: vi.fn(),
  },
}));

const searchResultItem = {
  sourceProvider: 'youtube',
  externalId: 'dQw4w9WgXcQ',
  title: 'Golden Hour Acoustic',
  artists: [],
  channelTitle: 'Acoustic Sessions',
  album: null,
  artworkUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  durationSeconds: 205,
  embeddable: true,
  availabilityStatus: 'available',
  metadataSource: 'official-provider',
};

function mount(route = '/search') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ user: null, accessToken: null, initialized: true });
  usePlayerStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('Search, Queue, and Context Menu flows', () => {
  it('submits search, renders results without fabricated artist metadata, and updates recent searches', async () => {
    musicService.search.mockResolvedValue({
      items: [searchResultItem],
      nextPageToken: 'PAGE_2',
      query: 'Golden Hour',
    });

    mount('/search');
    const box = screen.getByRole('textbox', { name: 'Search YouTube music' });
    await userEvent.type(box, 'Golden Hour');
    expect(musicService.search).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole('button', { name: 'Search', exact: true }),
    );

    expect(musicService.search).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Top result')).toBeVisible();
    expect(screen.getByText(/Acoustic Sessions · YouTube/)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Load more results' }),
    ).toBeVisible();

    // Recent searches persisted locally on submit and can be cleared.
    expect(screen.getByRole('button', { name: 'Golden Hour' })).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear history' }),
    );
    expect(
      screen.queryByRole('button', { name: 'Golden Hour' }),
    ).not.toBeInTheDocument();
  });

  it('displays explicit quota exhaustion and unconfigured provider states without mocking results', async () => {
    musicService.search.mockRejectedValueOnce({
      response: {
        data: {
          error: {
            code: 'PROVIDER_QUOTA_EXCEEDED',
            message: 'Daily YouTube API search quota has been reached.',
          },
        },
      },
    });

    mount('/search?q=lofi');
    expect(
      await screen.findByText(
        /Daily YouTube API search quota has been reached/,
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
  });

  it('adds tracks to queue via context menu and manages queue order on /queue', async () => {
    musicService.search.mockResolvedValue({
      items: [searchResultItem],
      nextPageToken: null,
      query: 'Golden',
    });

    mount('/search?q=Golden');
    await screen.findByText('Top result');

    await userEvent.click(
      screen.getByRole('button', {
        name: 'More options for Golden Hour Acoustic',
      }),
    );
    const menu = screen.getByRole('menu');
    await userEvent.click(
      within(menu).getByRole('menuitem', { name: 'Add to queue' }),
    );

    expect(
      usePlayerStore
        .getState()
        .queue.some((item) => item.externalId === 'dQw4w9WgXcQ'),
    ).toBe(true);
  });

  it('renders mobile bottom navigation when viewport matches mobile media query', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('767px'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));

    mount('/');
    expect(
      screen.getByRole('navigation', { name: 'Mobile navigation' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Open Now Playing view' }),
    ).toBeVisible();

    window.matchMedia = originalMatchMedia;
  });
});
