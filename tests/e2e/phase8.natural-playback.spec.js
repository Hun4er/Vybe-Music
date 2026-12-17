import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const TRACE_OUTPUT_PATH = path.resolve(
  import.meta.dirname,
  '../../research/data/recommendations/phase8_natural_playback_trace.json',
);

async function loginPhase8User(page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('phase8@example.test');
  await page
    .getByRole('textbox', { name: 'Password' })
    .fill('fictional browser passphrase');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/library/);
}

async function runNaturalSequence(
  page,
  { seedId, seedTitle, mode, direction },
) {
  const capturedEvents = [];
  const refillResponses = [];

  const handleResponse = async (res) => {
    try {
      const url = res.url();
      const method = res.request().method();
      if (
        url.includes('/api/v1/vibe-sessions/') &&
        url.endsWith('/events') &&
        method === 'POST'
      ) {
        const reqBody = res.request().postDataJSON();
        const resJson = await res.json().catch(() => null);
        capturedEvents.push({
          timestamp: new Date().toISOString(),
          status: res.status(),
          eventId: reqBody?.eventId || null,
          eventType: reqBody?.eventType || null,
          recordingId: reqBody?.recordingId || null,
          playbackOccurrenceId: reqBody?.playbackOccurrenceId || null,
          expectedStateRevision: reqBody?.expectedStateRevision ?? null,
          listenedDurationSeconds: reqBody?.listenedDurationSeconds ?? null,
          durationSeconds: reqBody?.durationSeconds ?? null,
          progressionAdvanced: resJson?.data?.progressionAdvanced ?? null,
          eventOutcome: resJson?.data?.eventOutcome ?? null,
          resultingStateRevision: resJson?.data?.session?.stateRevision ?? null,
          resultingProgressionSteps:
            resJson?.data?.session?.progressionStepCount ?? null,
          anchorSeedId:
            resJson?.data?.session?.anchorState?.seed_recording_id ?? null,
          currentRecordingId:
            resJson?.data?.session?.currentRecordingId ?? null,
          progressionTarget:
            resJson?.data?.session?.currentProgressionTarget ?? null,
          playedRecordingIds: resJson?.data?.session?.playedRecordingIds ?? [],
        });
      } else if (
        url.includes('/api/v1/vibe-sessions/') &&
        url.endsWith('/recommendations') &&
        method === 'POST'
      ) {
        const resJson = await res.json().catch(() => null);
        refillResponses.push({
          timestamp: new Date().toISOString(),
          queueLength: resJson?.data?.queueTracks?.length ?? 0,
          topRecordingIds: (resJson?.data?.queueTracks || [])
            .slice(0, 3)
            .map((t) => t.researchRecordingId || t.id),
        });
      }
    } catch {
      /* Ignore closed responses */
    }
  };

  page.on('response', handleResponse);

  try {
    await page.goto('/search?tab=supported');
    await expect(page.getByTestId('supported-tracks-list')).toBeVisible({
      timeout: 20000,
    });
    await page.getByLabel('Filter by dataset').selectOption('fma_small');
    const filterRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/recommendations/supported-tracks') &&
        (res.url().includes(encodeURIComponent(seedId)) ||
          res.url().includes(seedId)),
    );
    await page.getByLabel('Filter supported research tracks').fill(seedId);
    await filterRespPromise;

    const firstRow = page
      .getByTestId('supported-tracks-list')
      .locator('li')
      .first();
    await expect(firstRow).toBeVisible();
    await expect(firstRow).toContainText(seedTitle);

    const startResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/vibe-sessions/start') &&
        res.request().method() === 'POST',
    );
    await firstRow.getByRole('button', { name: 'Start Vibe' }).click();
    const startRes = await startResPromise;
    expect(startRes.status()).toBe(201);
    const startJson = await startRes.json();
    const sessionId = startJson.data.session.id;
    const originalAnchorSeed =
      startJson.data.session.anchorState?.seed_recording_id;
    expect(originalAnchorSeed).toBe(seedId);

    await expect(page).toHaveURL(new RegExp(`/session/${sessionId}`));
    await expect(page.getByTestId('algorithm-recommendation-list')).toBeVisible(
      {
        timeout: 15000,
      },
    );

    if (mode === 'deeper') {
      const modeResPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/mode') && res.request().method() === 'POST',
      );
      await page.getByRole('button', { name: /Go Deeper/ }).click();
      expect((await modeResPromise).status()).toBe(200);

      if (direction && direction !== 'acoustic_immersion') {
        const dirLabel = direction.charAt(0).toUpperCase() + direction.slice(1);
        const dirPromise = page.waitForResponse(
          (res) =>
            res.url().includes('/mode') && res.request().method() === 'POST',
        );
        await page.getByRole('button', { name: dirLabel }).click();
        expect((await dirPromise).status()).toBe(200);
      }
    }

    // Trim trailing recommended items down to 4 via the real Remove button so the first
    // natural transition (4 -> 3) exercises low-water automatic queue refill (<= 3).
    const recItemsLoc = page
      .getByTestId('algorithm-recommendation-list')
      .locator('li');
    let currentRecLen = await recItemsLoc.count();
    while (currentRecLen > 4) {
      await recItemsLoc.last().locator('button.rec-remove-btn').click();
      currentRecLen -= 1;
    }

    // Confirm genuine natural playback has started (never seeking, never pressing Next).
    await expect(
      page.getByRole('button', { name: 'Pause', exact: true }).first(),
    ).toBeVisible({
      timeout: 20000,
    });

    // Wait for 3 consecutive recordings to finish naturally at 1.0x speed,
    // persisting 3 qualifying `complete` events and auto-starting track #4.
    await expect
      .poll(
        () =>
          capturedEvents.filter(
            (e) => e.eventType === 'complete' && e.status === 200,
          ).length,
        {
          timeout: 210000,
          intervals: [1000],
          message: `Waiting for 3 natural track completions in ${mode} mode`,
        },
      )
      .toBeGreaterThanOrEqual(3);

    // Wait for automatic low-water queue refill and 4th track play start
    await expect
      .poll(() => refillResponses.length, {
        timeout: 25000,
        intervals: [500],
        message: 'Waiting for automatic low-water queue refill',
      })
      .toBeGreaterThanOrEqual(1);

    await expect
      .poll(
        () =>
          capturedEvents.filter(
            (e) => e.eventType === 'play' && e.status === 200,
          ).length,
        {
          timeout: 25000,
          intervals: [500],
          message:
            'Waiting for 4th automatically selected track to start playing',
        },
      )
      .toBeGreaterThanOrEqual(4);

    // Reload /session/:id to verify MongoDB persisted state matches live trace cleanly
    const reloadSessionPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/sessions/${sessionId}`) &&
        res.request().method() === 'GET',
    );
    await page.reload();
    const reloaded = await (await reloadSessionPromise).json();
    const dbSession = reloaded?.data;
    expect(dbSession).toBeTruthy();

    const completions = capturedEvents.filter(
      (e) => e.eventType === 'complete' && e.status === 200,
    );
    const plays = capturedEvents.filter(
      (e) => e.eventType === 'play' && e.status === 200,
    );

    expect(completions.length).toBeGreaterThanOrEqual(3);
    const distinctCompOccs = new Set(
      completions.map((c) => c.playbackOccurrenceId),
    );
    expect(distinctCompOccs.size).toBe(completions.length);
    for (const c of completions) {
      expect(c.anchorSeedId).toBe(seedId);
      expect(c.listenedDurationSeconds).toBeGreaterThanOrEqual(15);
    }

    if (mode === 'stay') {
      for (const c of completions) {
        expect(c.progressionAdvanced).toBe(false);
        expect(c.resultingProgressionSteps).toBe(0);
      }
      expect(dbSession.progressionStepCount).toBe(0);
    } else {
      const steps = completions
        .slice(0, 3)
        .map((c) => c.resultingProgressionSteps);
      expect(steps).toEqual([1, 2, 3]);
      expect(dbSession.progressionStepCount).toBeGreaterThanOrEqual(3);
      expect(dbSession.anchorState?.seed_recording_id).toBe(seedId);
    }

    // Queue remains populated via low-water automatic refill or initial lookahead
    await expect(page.getByTestId('algorithm-recommendation-list')).toBeVisible(
      {
        timeout: 15000,
      },
    );
    const queueCount = await page
      .getByTestId('algorithm-recommendation-list')
      .locator('li')
      .count();
    expect(queueCount).toBeGreaterThanOrEqual(3);

    return {
      sessionId,
      mode,
      direction: direction || null,
      seedRecordingId: seedId,
      originalAnchorSeed,
      persistedStateRevision: dbSession.stateRevision,
      persistedProgressionSteps: dbSession.progressionStepCount,
      persistedAnchorSeed: dbSession.anchorState?.seed_recording_id || null,
      finalProgressionTarget: dbSession.currentProgressionTarget || null,
      uiRemainingRecommendationCount: queueCount,
      playEvents: plays.slice(0, 4),
      completionEvents: completions.slice(0, 3),
      refillResponses,
    };
  } finally {
    page.off('response', handleResponse);
  }
}

test.describe('Phase 8 Genuine Natural Automatic Playback Verification', () => {
  test('plays 3 consecutive real CC recordings naturally to completion in Stay in the Vibe and Go Deeper (calmer)', async ({
    page,
  }) => {
    test.setTimeout(460000);
    await loginPhase8User(page);

    const stayTrace = await runNaturalSequence(page, {
      seedId: 'fma_small:10',
      seedTitle: 'Freeway',
      mode: 'stay',
      direction: null,
    });

    const deeperTrace = await runNaturalSequence(page, {
      seedId: 'fma_small:100478',
      seedTitle: 'So On and Yo!',
      mode: 'deeper',
      direction: 'calmer',
    });

    fs.mkdirSync(path.dirname(TRACE_OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(
      TRACE_OUTPUT_PATH,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          playbackRate: 1.0,
          syntheticSeekUsed: false,
          mockedCompletionUsed: false,
          stayInTheVibe: stayTrace,
          goDeeperCalmer: deeperTrace,
        },
        null,
        2,
      ),
    );
  });
});
