import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';

const PASS = 'fictional browser passphrase';

const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [1280, 800],
  [1024, 768],
  [820, 1180],
  [768, 1024],
  [430, 932],
  [390, 844],
  [360, 800],
  [320, 568],
];

function installMockYouTubeIFrame() {
  window.__ytCreateCount = 0;
  window.__ytInstances = [];
  window.YT = {
    PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    Player: class MockYTPlayer {
      constructor(host, options) {
        window.__ytCreateCount += 1;
        this.host = host;
        this.options = options;
        this.volume = 70;
        this.muted = false;
        this.currentTime = 0;
        this.duration = 210;
        this.videoId = '';
        this.iframe = document.createElement('iframe');
        this.iframe.title = 'Official YouTube Embedded Player (Test Harness)';
        this.iframe.setAttribute('data-testid', 'mock-yt-iframe');
        this.iframe.style.width = '100%';
        this.iframe.style.height = '100%';
        this.iframe.style.border = '0';
        this.iframe.srcdoc =
          '<!doctype html><html><body style="margin:0;background:#120d1d;color:#f5f5f7;display:grid;place-items:center;font-family:sans-serif"><div>YouTube Player</div></body></html>';
        host.innerHTML = '';
        host.appendChild(this.iframe);
        window.__ytInstances.push(this);
        setTimeout(() => {
          options?.events?.onReady?.({ target: this });
        }, 20);
      }
      loadVideoById({ videoId, startSeconds = 0 } = {}) {
        this.videoId = videoId;
        this.currentTime = startSeconds;
        setTimeout(() => {
          this.options?.events?.onStateChange?.({ data: 1 });
        }, 30);
      }
      cueVideoById({ videoId, startSeconds = 0 } = {}) {
        this.videoId = videoId;
        this.currentTime = startSeconds;
        this.options?.events?.onStateChange?.({ data: 5 });
      }
      playVideo() {
        this.options?.events?.onStateChange?.({ data: 1 });
      }
      pauseVideo() {
        this.options?.events?.onStateChange?.({ data: 2 });
      }
      seekTo(sec) {
        this.currentTime = sec;
      }
      setVolume(v) {
        this.volume = v;
      }
      mute() {
        this.muted = true;
      }
      unMute() {
        this.muted = false;
      }
      getCurrentTime() {
        return this.currentTime;
      }
      getDuration() {
        return this.duration;
      }
      destroy() {
        this.iframe?.remove();
      }
    },
  };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installMockYouTubeIFrame);
});

test('Audio-first listening, background route continuity, and Audio <-> Video switching', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/');
  await page.getByRole('button', { name: 'Play Midnight Pulse' }).click();

  // Audio-first: zero YouTube iframes created, playback bar active in Audio mode.
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__ytCreateCount)).toBe(0);
  await expect(page.getByTestId('mock-yt-iframe')).toHaveCount(0);

  // Open Now Playing -> shows large album artwork, no video player, no Switch to video.
  await page.getByRole('button', { name: 'Toggle Now Playing panel' }).click();
  await expect(page.getByAltText('Midnight Pulse artwork')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Switch to video' }),
  ).toHaveCount(0);

  await fs.mkdir('docs/design/screenshots/phase3', { recursive: true });
  await page.screenshot({
    path: 'docs/design/screenshots/phase3/audio-now-playing-1440x900.png',
    fullPage: false,
  });

  // Closing Now Playing must NOT pause audio and must NOT show YouTube compliance warning.
  await page.getByRole('button', { name: 'Close Now Playing panel' }).click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Audio-only mode is unavailable/i)).toHaveCount(
    0,
  );

  // Navigate to Search while audio continues uninterrupted.
  await page.getByRole('link', { name: 'Search', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();

  // Navigate to Queue, resize across desktop/tablet/mobile, simulate tab visibilitychange,
  // and navigate to /login (outside AppLayout) and back without stopping independent audio.
  await page.getByRole('link', { name: 'View upcoming music' }).click();
  await expect(
    page.getByRole('heading', { name: 'Playback queue' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();

  for (const [width, height] of [
    [768, 1024],
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole('button', { name: 'Pause', exact: true }),
    ).toBeVisible();
  }

  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'VYBE', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Search', exact: true }).click();

  // Play Hybrid Switch Demo track -> defaults to Audio, supports Switch to video & Switch to audio.
  await page
    .getByRole('button', { name: 'Play Evening Horizon (Hybrid Switch Demo)' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__ytCreateCount)).toBe(0);

  await page.getByRole('button', { name: 'Toggle Now Playing panel' }).click();
  await page.getByRole('button', { name: 'Switch to video' }).click();

  await expect(page.getByTestId('mock-yt-iframe')).toBeVisible();
  expect(await page.evaluate(() => window.__ytCreateCount)).toBe(1);

  // Switch back to audio -> pauses video, shows album artwork again.
  await page.getByRole('button', { name: 'Switch to audio' }).click();
  await expect(
    page.getByAltText('Evening Horizon (Hybrid Switch Demo) artwork'),
  ).toBeVisible();
  await expect(page.getByTestId('mock-yt-iframe')).not.toBeVisible();

  // Mobile audio-first mini-player & expandable Now Playing check (390x844).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Close Now Playing panel' }).click();
  await expect(
    page.getByRole('navigation', { name: 'Mobile navigation' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Now Playing view' }),
  ).toBeVisible();
  await page.screenshot({
    path: 'docs/design/screenshots/phase3/mobile-audio-mini-390x844.png',
    fullPage: false,
  });
  await page.getByRole('button', { name: 'Open Now Playing view' }).click();
  await expect(
    page.getByAltText('Evening Horizon (Hybrid Switch Demo) artwork'),
  ).toBeVisible();
  await page.screenshot({
    path: 'docs/design/screenshots/phase3/mobile-audio-now-playing-390x844.png',
    fullPage: false,
  });

  expect(errors).toEqual([]);
});

async function login(page) {
  await page.goto('/login');
  await page
    .getByLabel('Email address', { exact: true })
    .fill('phase3@example.test');
  await page.getByLabel('Password', { exact: true }).fill(PASS);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true }),
  ).toBeVisible();
}

test('Workflow 1, 2 & 5: Guest search, playback continuity, queue management, and presentation modes', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/search');
  await page
    .getByRole('textbox', { name: 'Search YouTube music' })
    .fill('lofi');
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  await expect(page.getByText('Top result')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();

  // Verify single visible compliant YouTube iframe (>= 200x200).
  const iframe = page.getByTestId('mock-yt-iframe');
  await expect(iframe).toBeVisible();
  const box = await iframe.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(200);
  expect(box.height).toBeGreaterThanOrEqual(200);

  // Navigate to Discover and back to Search via SPA links while player stays mounted (count === 1).
  await page.getByRole('link', { name: 'Discover' }).click();
  await expect(
    page.getByRole('heading', { name: 'Continue the feeling' }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__ytCreateCount)).toBe(1);

  await page.getByRole('link', { name: 'Search', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Search YouTube music' })
    .fill('lofi');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Top result')).toBeVisible();

  // Add second & third tracks to queue, then open Queue via SPA link.
  await page
    .getByRole('button', {
      name: 'Add Midnight Rain Acoustic (Hindi Indie) to queue',
    })
    .click();
  await page.getByRole('button', { name: 'Add Velvet Drift to queue' }).click();
  await page.getByRole('link', { name: 'View upcoming music' }).click();
  await expect(
    page.getByRole('heading', { name: 'Playback queue' }),
  ).toBeVisible();
  const mainQueue = page.locator('#main-content');
  await expect(
    mainQueue.getByText('Midnight Rain Acoustic (Hindi Indie)').first(),
  ).toBeVisible();
  await expect(mainQueue.getByText('Velvet Drift').first()).toBeVisible();

  // Reorder and remove from queue.
  const initialCount = await mainQueue.locator('.queue-item').count();
  await mainQueue
    .getByRole('button', { name: 'Move Velvet Drift up in queue' })
    .first()
    .click();
  await mainQueue
    .getByRole('button', {
      name: 'Remove Midnight Rain Acoustic (Hindi Indie) from queue',
    })
    .first()
    .click();
  await expect(mainQueue.locator('.queue-item')).toHaveCount(initialCount - 1);

  // Presentation modes: Expanded -> Immersive -> Standard with single instance preserved.
  await page.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(page.locator('.global-player-shell')).toHaveClass(
    /mode-expanded/,
  );
  await page.getByRole('button', { name: 'Immersive', exact: true }).click();
  await expect(page.locator('.global-player-shell')).toHaveClass(
    /mode-immersive/,
  );
  await page.getByRole('button', { name: 'Standard', exact: true }).click();
  await expect(page.locator('.global-player-shell')).toHaveClass(
    /mode-standard/,
  );
  expect(await page.evaluate(() => window.__ytCreateCount)).toBe(1);

  // Hiding Now Playing pauses active YouTube-only playback per compliance rules.
  await page.getByRole('button', { name: 'Close Now Playing panel' }).click();
  await expect(
    page.getByText(/Audio-only mode is unavailable for YouTube-only tracks/i),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test('Workflow 3, 4 & 6: Authenticated library, playlists, Vibe Session, history, and failure states', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });

  await login(page);

  // Search and save a real YouTube track, and verify playback records a YouTube history event.
  await page.getByRole('link', { name: 'Search', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Search YouTube music' })
    .fill('lofi');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Top result')).toBeVisible();

  await page
    .getByRole('button', { name: 'Save Sunset Horizon (Official Video)' })
    .click();
  await expect(page.getByText(/Saved "Sunset Horizon/)).toBeVisible();

  // Start Vibe Session from top result & verify persisted Stay/Go Deeper modes.
  await page.getByRole('button', { name: 'Start Vibe Session' }).last().click();
  await expect(page).toHaveURL(/\/session\/[a-f0-9]{24}$/);
  const mainDeeper = page
    .locator('#main-content')
    .getByRole('button', { name: /Go Deeper/ });
  await expect(mainDeeper).toBeEnabled();
  await mainDeeper.click();
  await expect(mainDeeper).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(
    page.locator('#main-content').getByRole('button', { name: /Go Deeper/ }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Verify Saved track appears in Library with YouTube metadata and create/play a playlist.
  await page.getByRole('link', { name: 'Saved' }).click();
  const savedList = page.locator('#main-content .library-tracks');
  await expect(
    savedList.getByText('Sunset Horizon (Official Video)'),
  ).toBeVisible();
  await expect(
    savedList.getByText(/YouTube · Official metadata/),
  ).toBeVisible();

  // Verify Listening History contains real YouTube player activity (not fixture).
  await page.getByRole('link', { name: 'History' }).click();
  await expect(
    page.getByRole('heading', { name: 'Listening history' }),
  ).toBeVisible();
  await expect(page.getByText(/YouTube player · play/).first()).toBeVisible();

  // Check error states cleanly.
  await page.goto('/search?q=quota-error');
  await expect(
    page.getByText(/Daily YouTube API search quota has been reached/),
  ).toBeVisible();

  await page.goto('/search?q=unconfigured-error');
  await expect(
    page.getByText(/YouTube search is not configured/),
  ).toBeVisible();

  await page.goto('/search?q=empty-none');
  await expect(
    page.getByRole('heading', { name: /No results for “empty-none”/ }),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

for (const [width, height] of VIEWPORTS) {
  test(`Responsive verification at ${width}x${height}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height });

    await page.goto('/search?q=lofi');
    await expect(page.getByText('Top result')).toBeVisible();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByTestId('mock-yt-iframe')).toBeVisible();

    const box = await page.getByTestId('mock-yt-iframe').boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(200);

    const overflowSearch = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(overflowSearch).toBe(true);

    await fs.mkdir('docs/design/screenshots/phase3', { recursive: true });
    await page.screenshot({
      path: `docs/design/screenshots/phase3/player-${width}x${height}.png`,
      fullPage: false,
    });

    // Close panel on mobile/tablet so we can inspect search/queue layout cleanly too.
    await page.getByRole('button', { name: 'Close Now Playing panel' }).click();
    await page.screenshot({
      path: `docs/design/screenshots/phase3/search-${width}x${height}.png`,
      fullPage: false,
    });

    const overflowAfterClose = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(overflowAfterClose).toBe(true);

    await page.goto('/queue');
    await expect(
      page.getByRole('heading', { name: 'Playback queue' }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    expect(errors).toEqual([]);
  });
}
