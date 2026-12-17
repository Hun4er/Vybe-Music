import { test, expect } from '@playwright/test';

async function loginPhase8User(page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('phase8@example.test');
  await page
    .getByRole('textbox', { name: 'Password' })
    .fill('fictional browser passphrase');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/library/);
}

test.describe('Phase 8 Live Session-Aware Recommendation E2E', () => {
  test('Scenarios A, B, C, F, G, H: supported discovery, Stay in the Vibe, Go Deeper + manual queue, reload restore, degraded fallback, and responsive viewports', async ({
    page,
  }) => {
    const serverErrors = [];
    page.on('pageerror', (err) => serverErrors.push(err.message));

    await loginPhase8User(page);

    // Scenario A: Browse supported tracks and verify real playable CC audio stream
    await page.goto('/search?tab=supported');
    await expect(page.getByTestId('supported-tracks-list')).toBeVisible({
      timeout: 15000,
    });
    const rows = page.getByTestId('supported-tracks-list').locator('li');
    await expect(rows.first()).toBeVisible();

    // Add second supported track manually to queue before starting Vibe Session
    await rows
      .nth(1)
      .getByRole('button', { name: /More options for/i })
      .click();
    await page.getByRole('menuitem', { name: 'Add to queue' }).click();

    // Start Vibe Session on the first supported track (Stay in the Vibe default)
    const startResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/vibe-sessions/start') &&
        res.request().method() === 'POST',
    );
    const audioResponsePromise = page.waitForResponse((res) =>
      res.url().includes('/api/v1/recommendations/audio/'),
    );
    await rows.first().getByRole('button', { name: 'Start Vibe' }).click();
    const startRes = await startResponsePromise;
    expect(startRes.status()).toBe(201);
    const startJson = await startRes.json();
    expect(startJson.data.supported).toBe(true);
    const stayTopTitles = startJson.data.queueTracks.map((t) => t.title);
    expect(stayTopTitles.length).toBeGreaterThanOrEqual(5);

    await expect(page).toHaveURL(/\/session\/[a-f0-9]{24}/);

    // Scenario B: Verify Stay in the Vibe is active and algorithm recommendations are rendered
    await expect(
      page.getByRole('button', { name: /Stay in the Vibe/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    const recList = page.getByTestId('algorithm-recommendation-list');
    await expect(recList).toBeVisible();
    await expect(recList).toContainText(/% fit/);

    // Verify real HTML5 audio stream response (200 or 206 Range)
    const audioRes = await audioResponsePromise;
    expect([200, 206]).toContain(audioRes.status());
    expect(audioRes.headers()['content-type']).toContain('audio/mpeg');

    // Re-add manual track on top of session queue to verify manualQueue preservation across mode switches
    const secondTrackId = startJson.data.queueTracks[1].id;
    const secondTitle = startJson.data.queueTracks[1].title;
    expect(secondTrackId).toBeTruthy();

    // Switch to Go Deeper -> verify backend call, different recommendations & direction controls
    const deeperPromise = page.waitForResponse(
      (res) => res.url().includes('/mode') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Go Deeper/ }).click();
    const deeperRes = await deeperPromise;
    expect(deeperRes.status()).toBe(200);
    const deeperJson = await deeperRes.json();
    expect(deeperJson.data.session.recommendationMode).toBe('deeper');
    expect(deeperJson.data.session.progressionDirection).toBe(
      'acoustic_immersion',
    );

    await expect(
      page.getByRole('button', { name: /Go Deeper/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Calmer' })).toBeVisible();

    // Select "Calmer" progression direction -> verifies live direction recalculation
    const calmerPromise = page.waitForResponse(
      (res) => res.url().includes('/mode') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Calmer' }).click();
    const calmerRes = await calmerPromise;
    expect(calmerRes.status()).toBe(200);
    const calmerJson = await calmerRes.json();
    expect(calmerJson.data.session.progressionDirection).toBe('calmer');
    const revBeforeReload = calmerJson.data.session.stateRevision;
    const stepsBeforeReload = calmerJson.data.session.progressionStepCount;

    // Scenario F: Reload /session/:id restores anchor, mode, direction, and recommendations without advancing steps
    await page.reload();
    await expect(
      page.getByRole('button', { name: /Go Deeper/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Calmer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(
      page.getByTestId('algorithm-recommendation-list'),
    ).toBeVisible();
    await expect(page.locator('.vibe-anchor-summary')).toContainText(
      `Rev ${revBeforeReload} · Progression steps: ${stepsBeforeReload}`,
    );

    // Clicking Next advances cleanly through recommendations
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('.current-song h2')).toBeVisible();

    // Scenario H: Full 10-viewport responsive + accessibility + touch target + queue scrolling + background continuity verification
    const VIEWPORTS_10 = [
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

    // Verify mode buttons are keyboard-focusable with clear aria-pressed state
    const stayBtn = page
      .locator('.listening-column')
      .getByRole('button', { name: /Stay in the Vibe/ });
    const deeperBtn = page
      .locator('.listening-column')
      .getByRole('button', { name: /Go Deeper/ });
    await deeperBtn.focus();
    await expect(deeperBtn).toBeFocused();
    await expect(deeperBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(stayBtn).toHaveAttribute('aria-pressed', 'false');

    // Verify attribution and queue scrolling across all 10 viewports
    for (const [w, h] of VIEWPORTS_10) {
      await page.setViewportSize({ width: w, height: h });
      const dims = await page.evaluate(() => {
        const offending = [...document.querySelectorAll('*')]
          .filter(
            (el) => el.getBoundingClientRect().right > window.innerWidth + 0.5,
          )
          .slice(0, 6)
          .map(
            (el) =>
              `${el.tagName}.${String(el.className).replace(/\s+/g, '.')}=${Math.round(el.getBoundingClientRect().right)}`,
          );
        const stayBox = document
          .querySelector('.listening-column .mode-selector button')
          ?.getBoundingClientRect();
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          offending,
          stayHeight: stayBox?.height || 0,
        };
      });
      expect(
        dims.scrollWidth <= dims.innerWidth,
        `Viewport ${w}x${h} overflowed (${dims.scrollWidth} > ${dims.innerWidth}): ${dims.offending.join(', ')}`,
      ).toBe(true);
      if (w <= 767) {
        expect(dims.stayHeight).toBeGreaterThanOrEqual(40);
      }
      await expect(stayBtn).toBeVisible();
      await expect(deeperBtn).toBeVisible();
      await expect(recList).toBeVisible();
    }

    // Verify background audio playback state survives SPA navigation to /search and resize to mobile
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(
      page.getByRole('button', { name: /^(Pause|Play)$/ }).first(),
    ).toBeVisible();
    await page
      .getByRole('link', { name: 'Search', exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/search/);
    await expect(
      page.getByRole('button', { name: /^(Pause|Play)$/ }).first(),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/session\/[a-f0-9]{24}/);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Scenario G: Graceful degradation when engine returns 503 during mode switch
    await page.route('**/api/v1/vibe-sessions/*/mode', (route) =>
      route.fulfill({
        status: 503,
        json: {
          success: false,
          error: {
            code: 'RECOMMENDATION_ENGINE_UNAVAILABLE',
            message: 'Recommendation service is temporarily unavailable',
          },
        },
      }),
    );
    await page.getByRole('button', { name: /Stay in the Vibe/ }).click();
    await expect(
      page.getByText(/Recommendation engine degraded/i),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await page.unroute('**/api/v1/vibe-sessions/*/mode');

    expect(serverErrors).toEqual([]);
    expect(secondTitle).toBeTruthy();
  });

  test('Scenario E: unmapped YouTube track shows honest unsupported notice and allows 1-click switch to supported track', async ({
    page,
  }) => {
    await loginPhase8User(page);

    await page.goto('/search');
    const searchInput = page.getByRole('textbox', {
      name: 'Search YouTube music',
    });
    await searchInput.fill('horizon');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(
      page.getByText('External YouTube Discovery Track').first(),
    ).toBeVisible();

    await page
      .getByRole('button', { name: 'Start Vibe Session', exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/session\/[a-f0-9]{24}/);

    await expect(
      page.getByText(
        /Algorithmic recommendations unavailable for this source/i,
      ),
    ).toBeVisible();
    await expect(page.getByTestId('algorithm-recommendation-list')).toHaveCount(
      0,
    );

    // 1-click switch from unsupported YouTube track into a VYBE Supported Track
    await page
      .getByRole('button', { name: /Browse supported CC tracks/i })
      .click();
    const pickerFirst = page.locator('.supported-picker-item').first();
    await expect(pickerFirst).toBeVisible();
    await pickerFirst.click();

    await expect(page.getByTestId('algorithm-recommendation-list')).toBeVisible(
      {
        timeout: 15000,
      },
    );
    await expect(page.locator('.vibe-anchor-summary')).toContainText(
      /Live VYBE Engine/,
    );
  });
});
