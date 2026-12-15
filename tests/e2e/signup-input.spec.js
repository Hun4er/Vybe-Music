import { test, expect } from '@playwright/test';

test('signup remains open while typing, editing and submitting incomplete names', async ({
  page,
}) => {
  const errors = [];
  const crashes = [];
  const submissions = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('crash', () => crashes.push('renderer crashed'));
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().includes('/auth/register')
    ) {
      submissions.push(request.url());
    }
  });
  await page.goto('/register');
  const name = page.getByLabel('Display name', { exact: true });
  for (const value of ['Nihar', "O'Connor", 'निहार', 'Listener 🎵']) {
    await name.fill('');
    await name.pressSequentially(value, { delay: 40 });
    await expect(name).toHaveValue(value);
    await name.press('Enter');
    await expect(page).toHaveURL(/\/register$/);
    await expect(name).toBeVisible();
  }
  await name.fill('n'.repeat(100));
  await expect(name).toHaveValue('n'.repeat(80));
  await page.context().setOffline(true);
  try {
    await name.fill('');
    await name.pressSequentially('Offline Listener', { delay: 40 });
    await expect(name).toHaveValue('Offline Listener');
    expect(page.isClosed()).toBe(false);
    expect(errors).toEqual([]);
    expect(crashes).toEqual([]);
    expect(submissions).toEqual([]);
  } finally {
    await page.context().setOffline(false);
  }
});
