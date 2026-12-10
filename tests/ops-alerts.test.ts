import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeProvider } from '@/server/ai/fake-provider';
import { ProviderError, type LLMProvider } from '@/server/ai/provider';
import { runRoute, type RouteCall } from '@/server/ai/router';
import { getDb } from '@/server/db';
import { getBoss, stopQueue } from '@/server/jobs/queue';
import { handleSendEmail } from '@/server/jobs/send-email';
import { recordRoutedCall } from '@/server/services/ai-failure-alert';
import { failStaleBackups, runBackup } from '@/server/services/backup';
import { checkStorage, isStorageLow } from '@/server/services/storage';
import { configureMail } from './helpers/app';
import { waitForMail } from './helpers/mailpit';
import { routerDeps } from './helpers/ai';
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

const Out = z.object({ answer: z.string() });
const failing = () =>
  new FakeProvider(() => {
    throw new ProviderError('invalid', '輸出格式不對');
  });
const good = () => new FakeProvider(() => ({ answer: 'ok' }));
const route = (
  providers: Record<string, LLMProvider>,
  over: Partial<RouteCall<{ answer: string }>> = {},
) =>
  runRoute(routerDeps(providers, { steps: 'local-then-cloud' }), {
    purpose: 'question',
    system: 's',
    user: 'u',
    schema: Out,
    ...over,
  });
const failedCall = (over: Partial<RouteCall<{ answer: string }>> = {}) =>
  route({ ollama: failing(), anthropic: failing() }, over);
const alerts = async () => (await queued()).filter((j) => j.kind === 'ai_failures');

describe('AI 連續失敗', () => {
  it('連續 5 次路由呼叫的最終結果都失敗才通知，不分用途；通知給每位啟用中的超級管理員', async () => {
    const a = await seedUser({ role: 'super_admin' });
    const b = await seedUser({ role: 'super_admin' });
    await seedUser({ role: 'super_admin', status: 'disabled' });
    // 每次呼叫兩步、各重生一次，共寫 4 筆失敗的呼叫紀錄；要算的是呼叫，不是紀錄。
    for (let i = 0; i < 4; i += 1) await failedCall();
    expect(await getDb().aiCallLog.count()).toBe(16);
    expect(await alerts()).toEqual([]);
    await failedCall({ purpose: 'scoring' });
    expect((await alerts()).map((j) => j.userId).sort()).toEqual([a.id, b.id].sort());
  });

  it('第一步失敗、下一步成功的呼叫算成功，會中斷連續失敗', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 3; i += 1) await failedCall();
    await route({ ollama: failing(), anthropic: good() });
    for (let i = 0; i < 4; i += 1) await failedCall();
    expect(await alerts()).toEqual([]);
    await failedCall();
    expect(await alerts()).toHaveLength(1);
  });

  it('管理員的預覽與注入測試不算', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 3; i += 1) await failedCall({ logPurpose: 'preview' });
    for (let i = 0; i < 3; i += 1) await failedCall({ purpose: 'injection_test' });
    expect(await alerts()).toEqual([]);
  });

  it('6 小時內最多一封，過了才會再寄', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 4; i += 1) await recordRoutedCall('question', false, NOW);
    expect(await recordRoutedCall('question', false, NOW)).toBe(true);
    expect(await recordRoutedCall('question', false, hours(5.9))).toBe(false);
    expect(await recordRoutedCall('question', false, hours(6.1))).toBe(true);
    expect(await alerts()).toHaveLength(2);
  });

  it('同時失敗也只寄一封', async () => {
    await seedUser({ role: 'super_admin' });
    for (let i = 0; i < 4; i += 1) await recordRoutedCall('question', false, NOW);
    await Promise.all(Array.from({ length: 5 }, () => recordRoutedCall('scoring', false, NOW)));
    expect(await alerts()).toHaveLength(1);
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
    expect((await waitForMail(admin.email)).link).toBe(`${process.env.APP_URL}/admin/status`);
  });
});
