import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
const sizes = [
  [1440, 900],
  [1280, 800],
  [768, 1024],
  [390, 844],
  [360, 800],
];
test.beforeEach(async ({ page }) => {
  // Public demo regression tests are independent of the live development API.
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { csrfToken: 'public-demo-test', hasRefreshCookie: false },
      },
    }),
  );
});
for (const [width, height] of sizes) {
  test(`Home and session at ${width}x${height}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.setViewportSize({ width, height });
    for (const [route, name, heading] of [
      ['/', 'home', 'Continue the feeling'],
      ['/session', 'session', 'Evening Drift'],
    ]) {
      await page.goto(route);
      await expect(
        page.getByRole('heading', { name: heading, exact: true }),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('main')).toHaveCSS('opacity', '1');
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.images].every(
              (img) => img.complete && img.naturalWidth > 0,
            ),
          ),
        )
        .toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await fs.mkdir('docs/design/screenshots', { recursive: true });
      await page.screenshot({
        path: `docs/design/screenshots/${name}-${width}x${height}.png`,
        fullPage: true,
      });
    }
    expect(errors).toEqual([]);
  });
}
test('keyboard dialogs, modes and queue work in a real browser', async ({
  page,
}) => {
  await page.goto('/session');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Session name' });
  await expect(name).toBeFocused();
  await name.fill('Night Drive');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Night Drive' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Go Deeper/ }).click();
  await expect(page.getByRole('button', { name: /Go Deeper/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Select A Walk by Tycho' }).click();
  await expect(
    page.getByRole('heading', { name: 'A Walk', exact: true }),
  ).toBeVisible();
});
test('mobile navigation opens and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.sidebar')).not.toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('link', { name: 'Your Sessions' }).click();
  await expect(
    page.getByRole('heading', { name: 'Evening Drift' }),
  ).toBeVisible();
  await expect(page.locator('.sidebar')).not.toHaveClass(/open/);
  await expect(page.locator('.sidebar')).not.toBeVisible();
});
