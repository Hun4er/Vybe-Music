import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'phase3.spec.js',
  fullyParallel: false,
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: 'http://localhost:5179',
    browserName: 'chromium',
    launchOptions: process.env.VYBE_E2E_BROWSER_PATH
      ? { executablePath: process.env.VYBE_E2E_BROWSER_PATH }
      : {},
    headless: true,
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/e2e-phase3-server.js',
      url: 'http://localhost:5012/api/v1/ready',
      reuseExistingServer: false,
      timeout: 180000,
    },
    {
      command:
        'npm run dev --workspace client -- --host localhost --port 5179 --strictPort --bypass-lock',
      url: 'http://localhost:5179',
      reuseExistingServer: false,
      timeout: 60000,
      env: { VITE_API_BASE_URL: 'http://localhost:5012/api/v1' },
    },
  ],
});
