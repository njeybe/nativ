import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'journey.spec.mjs',
  outputDir: process.env.NATIV_JOURNEY_DIR,
  reporter: [['junit', { outputFile: 'reports/lockout.xml' }]],
  use: {
    baseURL: process.env.NATIV_JOURNEY_URL,
    screenshot: 'on',
    video: 'on',
  },
});
