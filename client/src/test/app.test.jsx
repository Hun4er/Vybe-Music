import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { usePlayerStore } from '../store/playerStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { useUiStore } from '../store/uiStore.js';
import { useAuthStore } from '../store/auth.store.js';
import {
  ErrorState,
  EmptyState,
  LoadingSkeleton,
} from '../components/common/States.jsx';
function mount(route = '/') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <App />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  useAuthStore.setState({ user: null, accessToken: null, initialized: true });
  usePlayerStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.setState({ modal: null, sidebarOpen: false });
});
describe('Phase 1 application', () => {
  it('renders discovery and clearly labels mock recommendations', () => {
    mount();
    expect(
      screen.getByRole('heading', { name: 'Continue the feeling' }),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Explore by feeling' }),
    ).toBeVisible();
    expect(
      screen.getByText('Illustrative session · Sample recommendations'),
    ).toBeVisible();
  });
  it('starts a session from the hero', async () => {
    mount();
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Start a Vibe Session' })[1],
    );
    expect(
      screen.getByRole('heading', { name: 'Evening Drift' }),
    ).toBeVisible();
    expect(usePlayerStore.getState().currentTrack.id).toBe('sunset-lover');
  });
  it('navigates through the shared sidebar', async () => {
    mount();
    await userEvent.click(screen.getByRole('link', { name: 'Your Sessions' }));
    expect(
      screen.getByRole('heading', { name: 'Evening Drift' }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: 'Saved' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  });
  it('changes the selected vibe mode without pretending to make predictions', async () => {
    mount('/session');
    const deeper = screen.getByRole('button', { name: /Go Deeper/ });
    await userEvent.click(deeper);
    expect(deeper).toHaveAttribute('aria-pressed', 'true');
    expect(useSessionStore.getState().mode).toBe('deeper');
    expect(
      screen.getByText(/These controls update demo state only/),
    ).toBeVisible();
  });
  it('selects a recommendation and advances the queue', async () => {
    mount('/session');
    await userEvent.click(
      screen.getByRole('button', { name: 'Select A Walk by Tycho' }),
    );
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(
      screen.getByRole('heading', { name: 'A Walk', exact: true }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Select A Walk by Tycho' }),
    ).not.toBeInTheDocument();
  });
  it('shows an empty upcoming queue at the end', () => {
    usePlayerStore.getState().selectTrack(3);
    mount('/session');
    expect(
      screen.getByRole('heading', { name: 'You’ve reached the end' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Next demo track' }),
    ).toBeDisabled();
  });
  it('supports a truthful simulated playback toggle', async () => {
    mount('/session');
    await userEvent.click(
      screen.getByRole('button', { name: 'Simulate playback' }),
    );
    expect(usePlayerStore.getState().status).toBe('playing');
    expect(screen.getByText('Player placeholder · No audio')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Pause demo playback' }),
    );
    expect(usePlayerStore.getState().status).toBe('paused');
  });
  it('renames a guest demo but requires authentication to save', async () => {
    mount('/session');
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const dialog = screen.getByRole('dialog');
    const input = within(dialog).getByLabelText('Session name');
    await userEvent.clear(input);
    await userEvent.type(input, 'After Hours');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save name' }),
    );
    expect(screen.getByRole('heading', { name: 'After Hours' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Save session' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(useSessionStore.getState().saved).toBe(false);
  });
  it('ends the session only after confirmation and pauses playback', async () => {
    mount('/session');
    usePlayerStore.getState().toggle();
    await userEvent.click(
      screen.getByRole('button', { name: 'End session', exact: true }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'End session',
      }),
    );
    expect(
      screen.getByRole('heading', { name: 'A good place to pause' }),
    ).toBeVisible();
    expect(usePlayerStore.getState().status).toBe('paused');
    expect(
      screen.getByRole('button', { name: 'Simulate playback' }),
    ).toBeDisabled();
  });
  it('routes a search to the real Search page', async () => {
    mount();
    const input = screen.getByRole('textbox', {
      name: 'Search songs, artists, or moods',
    });
    await userEvent.type(input, 'Tycho{Enter}');
    expect(screen.getByRole('heading', { name: 'Search' })).toBeVisible();
    expect(
      screen.getByRole('textbox', { name: 'Search YouTube music' }),
    ).toHaveValue('Tycho');
  });
  it('renders the Queue page with active queue controls', () => {
    mount('/queue');
    expect(
      screen.getByRole('heading', { name: 'Playback queue' }),
    ).toBeVisible();
  });
  it('does not fabricate an unknown session', () => {
    mount('/session/not-real');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  });
  it('renders not found inside the same shell', () => {
    mount('/missing');
    expect(
      screen.getByRole('heading', { name: 'Page not found' }),
    ).toBeVisible();
    expect(
      screen.getByRole('contentinfo', { name: 'Demo player' }),
    ).toBeVisible();
  });
  it('renders error, empty and loading states accessibly', () => {
    render(
      <>
        <ErrorState message="Connection unavailable" />
        <EmptyState title="No results" message="Try another search" />
        <LoadingSkeleton />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Connection unavailable',
    );
    expect(screen.getByRole('heading', { name: 'No results' })).toBeVisible();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });
});
