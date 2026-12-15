import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
const pass = 'fictional browser passphrase';
async function login(page, email = 'visual@example.test', password = pass) {
  await page.goto('/login');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true }),
  ).toBeVisible();
}
test('complete account, library and session persistence workflow', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/register');
  await page
    .getByLabel('Display name', { exact: true })
    .fill('Workflow Listener');
  await page
    .getByLabel('Email address', { exact: true })
    .fill('workflow@example.test');
  await page.getByLabel('Password', { exact: true }).fill(pass);
  await page.getByLabel('Confirm password', { exact: true }).fill(pass);
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'No saved tracks yet' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Save Sunset Lover', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Remove saved track' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Remove saved track' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
  const cookies = await page.context().cookies();
  expect(
    cookies.find((cookie) => cookie.name === 'vybe_refresh')?.httpOnly,
  ).toBe(true);
  await page
    .getByRole('button', { name: 'Create playlist', exact: true })
    .click();
  await page.getByLabel('Playlist name').fill('Night Drive');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create playlist', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Night Drive', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Add Sunset Lover', exact: true })
    .click();
  await expect(page.locator('.library-tracks li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Add A Walk', exact: true }).click();
  await expect(page.locator('.library-tracks li')).toHaveCount(2);
  await page
    .getByRole('button', { name: 'Move up A Walk', exact: true })
    .click();
  await expect(page.locator('.library-tracks li').first()).toContainText(
    'A Walk',
  );
  await page.reload();
  await expect(page.locator('.library-tracks li').first()).toContainText(
    'A Walk',
  );
  await page
    .getByRole('button', { name: 'Edit playlist', exact: true })
    .click();
  await page.getByLabel('Playlist name').fill('Night Drive II');
  await page
    .getByRole('button', { name: 'Save playlist', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Night Drive II', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Remove Sunset Lover', exact: true })
    .click();
  await expect(page.locator('.library-tracks li')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Delete playlist', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Start a Vibe Session', exact: true })
    .click();
  await expect(page).toHaveURL(/\/session\/[a-f0-9]{24}$/);
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByLabel('Session name').fill('Saved Evening');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await page.getByRole('button', { name: /Go Deeper/ }).click();
  await expect(page.getByRole('button', { name: /Go Deeper/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByLabel('Selected musical mood').selectOption('Reflective');
  await page.getByRole('button', { name: 'Save session', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Session saved', exact: true }),
  ).toBeDisabled();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Saved Evening', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Selected musical mood')).toHaveValue(
    'Reflective',
  );
  await expect(page.getByRole('button', { name: /Go Deeper/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'End session', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'End session', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'A good place to pause' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Resume session', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Sunset Lover', exact: true }),
  ).toBeVisible();
  await page.goto('/library');
  await page
    .getByRole('button', { name: 'Saved vibe sessions', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Saved Evening', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Delete session', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'No saved vibe sessions yet' }),
  ).toBeVisible();
  await page.goto('/profile');
  await page
    .getByLabel('Display name', { exact: true })
    .fill('Updated Listener');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Profile saved');
  await page.reload();
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue(
    'Updated Listener',
  );
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Hindi', exact: true }).click();
  await page.getByRole('radio', { name: /Go Deeper/ }).check();
  await page
    .getByRole('button', { name: 'Save preferences', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('Preferences saved');
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Hindi', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('radio', { name: /Go Deeper/ })).toBeChecked();
  await page.getByLabel('Current password', { exact: true }).fill(pass);
  await page
    .getByLabel('New password', { exact: true })
    .fill(pass + ' updated');
  await page
    .getByLabel('Confirm new password', { exact: true })
    .fill(pass + ' updated');
  await page
    .getByRole('button', { name: 'Update password', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('Password updated');
  await page
    .getByRole('button', { name: 'Log out of all sessions', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back' }),
  ).toBeVisible();
  await login(page, 'workflow@example.test', pass + ' updated');
  await page.goto('/history');
  await expect(
    page.getByRole('heading', { name: 'No listening history yet' }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
  [768, 1024],
  [390, 844],
  [360, 800],
]) {
  test(`seven approved pages at ${width}x${height}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.setViewportSize({ width, height });
    async function capture(route, name, heading) {
      await page.goto(route);
      await expect(
        page.getByRole('heading', { name: heading, exact: true }),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('main')).toHaveCSS('opacity', '1');
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.images].every(
              (image) => image.complete && image.naturalWidth > 0,
            ),
          ),
        )
        .toBe(true);
      await fs.mkdir('docs/design/screenshots/phase2', { recursive: true });
      await page.screenshot({
        path: `docs/design/screenshots/phase2/${name}-${width}x${height}.png`,
          fullPage: false,
      });
    }
    await capture('/login', 'login', 'Welcome back');
    await capture('/register', 'register', 'Create your account');
    await login(page);
    await capture('/profile', 'profile', 'Your profile');
    await capture('/library', 'library', 'Library');
    await page.getByRole('button', { name: 'Playlists', exact: true }).click();
    await page.getByRole('link', { name: /Evening collection/ }).click();
    await capture(
      new URL(page.url()).pathname,
      'playlist',
      'Evening collection',
    );
    await capture('/history', 'history', 'Listening history');
    await capture('/settings', 'settings', 'Settings');
    expect(errors).toEqual([]);
  });
}
test('fixture history can be cleared with confirmation', async ({ page }) => {
  await login(page);
  await page.goto('/history');
  await expect(
    page.getByRole('heading', { name: 'Sunset Lover', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Clear history', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Sunset Lover', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Clear history', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'No listening history yet' }),
  ).toBeVisible();
});
test('expired access refreshes once and failed refresh returns to sign-in', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  let refreshes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/auth/refresh')) refreshes++;
  });
  let corrupt = true;
  await page.route('**/api/v1/library/saved-tracks*', async (route) => {
    if (corrupt) {
      corrupt = false;
      await route.continue({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer deliberately-expired-test-token',
        },
      });
    } else await route.continue();
  });
  await page.getByRole('link', { name: 'Saved', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Remove saved track' }),
  ).toBeVisible();
  expect(refreshes).toBe(1);
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 401,
      json: {
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' },
      },
    }),
  );
  corrupt = true;
  await page.getByRole('link', { name: 'Saved', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back' }),
  ).toBeVisible();
});
