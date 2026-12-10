import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import { testDatabaseUrl } from './tests/database-url';

const port = 3100;
// 瀏覽器送出的 Origin 必須和 APP_URL 相同，所以一律用 localhost 而不是 127.0.0.1。
const baseURL = `http://localhost:${port}`;
// 伺服器與 worker 都要連到測試資料庫；明確設定的環境變數優先於 .env。
// 備份寫到暫存資料夾；pg_dump 預設透過開發用的 Postgres 容器執行（需要先 npm run db:up），備份的是測試資料庫。
// CI 沒有那個容器，改由環境變數 PG_DUMP_COMMAND 指定直接安裝的 pg_dump 17。
export const E2E_BACKUP_DIR = join(tmpdir(), 'mockmate-e2e-backups');
const env = {
  APP_URL: baseURL,
  MOCKMATE_FAKE_AI: '1',
  DATABASE_URL: testDatabaseUrl(),
  BACKUP_DIR: E2E_BACKUP_DIR,
  PG_DUMP_COMMAND: process.env.PG_DUMP_COMMAND ?? 'sh scripts/pg-dump-dev.sh',
};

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
