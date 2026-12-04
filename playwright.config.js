const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './test/e2e',
  workers: 1,
  timeout: 45000,
  use: {
    headless: true,
    permissions: ['microphone'],
    launchOptions: {
      // A shared browser build can be pointed to when the bundled revision is absent.
      ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    },
  },
});
