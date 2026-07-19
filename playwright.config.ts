import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:8080',
    headless: true,
  },
  webServer: [
    {
      command: 'npm run gateway',
      port: 8787,
      reuseExistingServer: !process.env.CI,
      timeout: 10_000,
    },
    {
      command: 'npm run dev',
      port: 8080,
      reuseExistingServer: !process.env.CI,
      timeout: 15_000,
    },
  ],
});
