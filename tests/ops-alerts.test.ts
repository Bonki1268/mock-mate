import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { getBoss, stopQueue } from '@/server/jobs/queue';
import { handleSendEmail } from '@/server/jobs/send-email';
import { checkAiFailureStreak } from '@/server/services/ai-failure-alert';
import { failStaleBackups, runBackup } from '@/server/services/backup';
import { checkStorage, isStorageLow } from '@/server/services/storage';
import { configureMail } from './helpers/app';
import { waitForMail } from './helpers/mailpit';
import { resetDb, seedUser } from './helpers/db';

const NOW = new Date('2026-12-18T09:00:00+08:00');
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000);
const GB = 1024 ** 3;

beforeEach(async () => {
  await resetDb();
  await getBoss();
  await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'send-email'`);
  delete process.env.FAKE_DUMP_MODE;
});
afterAll(stopQueue);

const queued = async () =>
  (
    await getDb().$queryRawUnsafe<{ data: { kind: string; userId: string } }[]>(
      `SELECT data FROM pgboss.job WHERE name = 'send-email'`,
    )
  ).map((r) => r.data);

const log = (
  status: 'ok' | 'error' | 'timeout' | 'invalid',
  at: Date,
  purpose: 'question' | 'scoring' = 'question',
) =>
  getDb().aiCallLog.create({
    data: {
      purpose,
      provider: 'anthropic',
      model: 'm',
      inputTokens: 0,
      outputTokens: 0,
      cost: 0,
      latencyMs: 1,
      status,
      errorMessage: status === 'ok' ? null : `失敗 ${status}`,
      createdAt: at,
    },
  });

describe('AI 連續失敗', () => {
  it('最近 5 筆都失敗才通知，不分用途；通知給每位啟用中的超級管理員', async () => {
    const a = await seedUser({ role: 'super_admin' });
    const b = await seedUser({ role: 'super_admin' });
    await seedUser({ role: 'super_admin', status: 'disabled' });
    const statuses = ['error', 'timeout', 'invalid', 'error'] as const;
    for (const [i, s] of statuses.entries()) await log(s, hours(i / 60));
    expect(await checkAiFailureStreak(NOW)).toBe(false);
    await log('error', hours(0.5), 'scoring');
    expect(await checkAiFailureStreak(NOW)).toBe(true);
    const jobs = await queued();
    expect(jobs.every((j) => j.kind === 'ai_failures')).toBe(true);
    expect(jobs.map((j) => j.userId).sort()).toEqual([a.id, b.id].sort());
  });

  it('中間有一次成功就不算連續', async () => {
    await seedUser({ role: 'super_admin' });
    for (const [i, s] of (['error', 'error', 'ok', 'error', 'error', 'error'] as const).entries()) {
      await log(s, hours(i / 60));
    }
    expect(await checkAiFailureStreak(NOW)).toBe(false);
    expect(await queued()).toEqual([]);
  });

  it('6 小時內最多一封，過了才會再寄', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 5; i += 1) await log('error', hours(i / 60));
    expect(await checkAiFailureStreak(NOW)).toBe(true);
    expect(await checkAiFailureStreak(hours(5.9))).toBe(false);
    expect(await checkAiFailureStreak(hours(6.1))).toBe(true);
    expect(await queued()).toHaveLength(2);
  });

  it('同時檢查也只寄一封', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 5; i += 1) await log('error', hours(i / 60));
    await Promise.all(Array.from({ length: 5 }, () => checkAiFailureStreak(NOW)));
    expect(await queued()).toHaveLength(1);
  });
});

describe('備份失敗', () => {
  it('每份失敗的備份通知一次', async () => {
    const admin = await seedUser({ role: 'super_admin' });
    process.env.FAKE_DUMP_MODE = 'fail';
    await runBackup({}, NOW);
    await runBackup({}, hours(1));
    expect((await queued()).map((j) => [j.kind, j.userId])).toEqual([
      ['backup_failed', admin.id],
      ['backup_failed', admin.id],
    ]);
    const keys = (await getDb().notification.findMany()).map((n) => n.dedupeKey);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((k) => k.startsWith('backup_failed:'))).toBe(true);
  });

  it('成功的備份不通知', async () => {
    await seedUser({ role: 'super_admin' });
    await runBackup({}, NOW);
    expect(await queued()).toEqual([]);
  });

  it('卡住而被標為中斷的備份也通知，重複檢查不會重複寄', async () => {
    await seedUser({ role: 'super_admin' });
    await getDb().backup.create({
      data: { type: 'auto', fileName: 'old.dump', startedAt: hours(-5) },
    });
    await failStaleBackups(NOW);
    await failStaleBackups(NOW);
    expect(await queued()).toHaveLength(1);
  });
});

describe('空間不足', () => {
  it('剩不到 10% 或不到 2 GB 就算不足', () => {
    expect(isStorageLow({ freeBytes: 50 * GB, totalBytes: 500 * GB })).toBe(false);
    expect(isStorageLow({ freeBytes: 49 * GB, totalBytes: 500 * GB })).toBe(true);
    expect(isStorageLow({ freeBytes: 1.9 * GB, totalBytes: 10 * GB })).toBe(true);
    expect(isStorageLow({ freeBytes: 3 * GB, totalBytes: 10 * GB })).toBe(false);
  });

  it('空間夠就不寄；不足時每天最多一封', async () => {
    await seedUser({ role: 'super_admin' });
    const ok = async () => ({ freeBytes: 100 * GB, totalBytes: 200 * GB });
    const low = async () => ({ freeBytes: 1 * GB, totalBytes: 200 * GB });
    expect(await checkStorage(NOW, ok)).toBe(false);
    expect(await checkStorage(NOW, low)).toBe(true);
    expect(await checkStorage(hours(3), low)).toBe(false);
    expect(await checkStorage(hours(25), low)).toBe(true);
    expect(await queued()).toHaveLength(2);
  });

  it('每天排程的時間稍有提早也照樣寄：以台北日期去重，不看距離上一封幾小時', async () => {
    await seedUser({ role: 'super_admin' });
    const low = async () => ({ freeBytes: 1 * GB, totalBytes: 200 * GB });
    expect(await checkStorage(hours(-1), low)).toBe(true);
    expect(await checkStorage(hours(23 - 1 / 60), low)).toBe(true);
    expect(await checkStorage(hours(23 + 14), low)).toBe(false);
    expect(await queued()).toHaveLength(2);
  });
});

describe('信件', () => {
  it('三種通知的連結都指向系統狀態頁', async () => {
    await configureMail();
    const admin = await seedUser({ role: 'super_admin' });
    for (const kind of ['ai_failures', 'backup_failed', 'storage_low'] as const) {
      await handleSendEmail({ kind, userId: admin.id });
    }
    expect((await waitForMail(admin.email)).link).toBe('http://localhost:3000/admin/status');
  });
});
