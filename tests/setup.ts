import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testDatabaseUrl } from './database-url';

process.env.DATABASE_URL = testDatabaseUrl();

process.env.APP_URL ??= 'http://localhost:3000';
process.env.APP_SECRET ??= randomBytes(32).toString('hex');
// 備份一律寫到每次執行專用的暫存資料夾，並用假的 pg_dump；不碰 .env 裡的設定。
process.env.BACKUP_DIR = mkdtempSync(join(tmpdir(), 'mockmate-backups-'));
process.env.PG_DUMP_COMMAND = 'node tests/fixtures/fake-pg-dump.mjs';
