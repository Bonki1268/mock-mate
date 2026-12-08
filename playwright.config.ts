import { defineConfig } from '@playwright/test';

const port = 3100;

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: `http://127.0.0.1:${port}`, locale: 'zh-TW' },
  webServer: {
    command: `npm run build && PORT=${port} npm run start`,
    url: `http://127.0.0.1:${port}/home`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
