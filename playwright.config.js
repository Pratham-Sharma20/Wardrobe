import { defineConfig } from '@playwright/test';

export default defineConfig({
  testIgnore: process.env.RUN_CLOUD_BROWSER === '1' ? [] : ['**/cloud-backup.spec.js'],
  testDir: './tests/browser',
  timeout: 120_000,
  use: {
    baseURL: 'http://127.0.0.1:4178',
    channel: process.platform === 'win32' ? 'msedge' : 'chromium',
  },
  projects: [
    { name: 'keyboard', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'mobile-390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
    { name: 'mobile-320', use: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4178 --strictPort',
    url: 'http://127.0.0.1:4178',
  },
});
