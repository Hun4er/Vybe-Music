import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'phase8.natural-playback.spec.js',
  fullyParallel: false,
  workers: 1,
  timeout: 480000,
  use: {
    baseURL: 'http://localhost:5180',
    browserName: 'chromium',
    launchOptions: {
      ...(process.env.VYBE_E2E_BROWSER_PATH
        ? { executablePath: process.env.VYBE_E2E_BROWSER_PATH }
        : {}),
      args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
    },
    headless: true,
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/e2e-phase8-server.js',
      url: 'http://localhost:5018/api/v1/ready',
      reuseExistingServer: false,
      timeout: 180000,
    },
    {
      command:
        'npm run dev --workspace client -- --host localhost --port 5180 --strictPort --bypass-lock',
      url: 'http://localhost:5180',
      reuseExistingServer: false,
      timeout: 60000,
      env: { VITE_API_BASE_URL: 'http://localhost:5018/api/v1' },
    },
  ],
});
