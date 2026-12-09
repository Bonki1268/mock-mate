import { defineConfig } from '@playwright/test';

const port = 3100;
// 瀏覽器送出的 Origin 必須和 APP_URL 相同，所以一律用 localhost 而不是 127.0.0.1。
const baseURL = `http://localhost:${port}`;
const env = { APP_URL: baseURL, MOCKMATE_FAKE_AI: '1' };

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  workers: 1, // 共用同一個資料庫與信箱
  fullyParallel: false,
  use: { baseURL, locale: 'zh-TW' },
  projects: [
    { name: 'desktop', testIgnore: /mobile/ },
    {
      name: 'mobile',
      testMatch: /mobile/,
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: [
    {
      command: `npm run build && PORT=${port} npm run start`,
      url: `${baseURL}/login`,
      env,
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
    {
      // 寄信由 worker 處理，端對端測試也要跑一個。
      command: 'npm run worker',
      wait: { stdout: /worker ready/ },
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
