import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as statusRoute } from '@/app/api/admin/status/route';
import { getDb } from '@/server/db';
import { stopQueue } from '@/server/jobs/queue';
import { runBackup } from '@/server/services/backup';
import { getSystemStatus } from '@/server/services/status';
import { updateSettings } from '@/server/settings/service';
import { aiConfig } from './helpers/ai';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

afterAll(stopQueue);
const NOW = new Date('2026-12-18T12:00:00+08:00');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeEach(async () => {
  await resetDb();
  await getDb().backup.deleteMany();
  delete process.env.FAKE_DUMP_MODE;
});

const log = (
  provider: string,
  status: 'ok' | 'error' | 'timeout' | 'invalid',
  purpose: 'question' | 'scoring' = 'question',
  at = NOW,
  cost = 0,
) =>
  getDb().aiCallLog.create({
    data: {
      purpose,
      provider,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
      cost,
      latencyMs: 1,
      status,
      createdAt: at,
    },
  });

const root = async () => {
  const admin = await seedUser({ role: 'super_admin' });
  await updateSettings(
    { role: 'super_admin', userId: admin.id } as never,
    { ai_config: aiConfig('local-then-cloud'), monthly_budget: 10 },
    { ip: '127.0.0.1' },
  );
  return admin;
};

describe('系統狀態（ADM-08）', () => {
  it('依用途算最近 7 天的成功率，更早的不算', async () => {
    await root();
    await log('anthropic', 'ok');
    await log('anthropic', 'ok');
    await log('anthropic', 'error');
    await log('anthropic', 'timeout');
    await log('anthropic', 'error', 'question', daysAgo(8));
    await log('anthropic', 'ok', 'scoring');
    const { ai } = await getSystemStatus(NOW);
    expect(ai.byPurpose).toEqual([
      { purpose: 'question', total: 4, ok: 2, rate: 0.5 },
      { purpose: 'scoring', total: 1, ok: 1, rate: 1 },
    ]);
  });

  it('本地端處理的比例，以及本地失敗後路由還有雲端步驟的次數與原因', async () => {
    await root();
    await log('ollama', 'ok');
    await log('ollama', 'ok');
    await log('ollama', 'timeout');
    await log('ollama', 'invalid');
    await log('ollama', 'timeout');
    await log('anthropic', 'ok');
    const { ai } = await getSystemStatus(NOW);
    expect(ai.localShare).toBeCloseTo(2 / 3);
    expect(ai.cloudFallbacks.total).toBe(3);
    expect([...ai.cloudFallbacks.reasons].sort((a, b) => a.reason.localeCompare(b.reason))).toEqual(
      [
        { reason: 'invalid', count: 1 },
        { reason: 'timeout', count: 2 },
      ],
    );
  });

  it('只有本地步驟的路由失敗不算改用雲端', async () => {
    const admin = await seedUser({ role: 'super_admin' });
    await updateSettings(
      { role: 'super_admin', userId: admin.id } as never,
      { ai_config: aiConfig('local') },
      { ip: '127.0.0.1' },
    );
    await log('ollama', 'error');
    expect((await getSystemStatus(NOW)).ai.cloudFallbacks.total).toBe(0);
  });

  it('沒有任何呼叫時沒有比例', async () => {
    await root();
    const s = await getSystemStatus(NOW);
    expect(s.ai).toMatchObject({ byPurpose: [], localShare: null });
  });

  it('備用題用了幾場面試、本月費用與預算比例', async () => {
    await root();
    const dept = await seedDepartment('資工系');
    const student = await seedUser({ role: 'student', departmentId: dept.id });
    const a = await createFullInterview(student.id, 'scored', 0);
    await createFullInterview(student.id, 'scored', 0);
    await getDb().interview.update({
      where: { id: a.id },
      data: { usedFallback: true, startedAt: NOW },
    });
    await log('anthropic', 'ok', 'question', NOW, 2.5);
    const s = await getSystemStatus(NOW);
    expect(s.fallbackQuestionInterviews).toBe(1);
    expect(s.cost).toEqual({ spent: 2.5, budget: 10, ratio: 0.25 });
  });

  it('最近一次備份：本機與異地分開；沒設定異地是未設定，不是失敗', async () => {
    await root();
    expect((await getSystemStatus(NOW)).backup.lastRun).toBeNull();
    await runBackup({}, NOW);
    expect((await getSystemStatus(NOW)).backup.lastRun).toMatchObject({
      status: 'ok',
      local: 'ok',
      offsite: 'not_configured',
    });
    process.env.FAKE_DUMP_MODE = 'fail';
    await runBackup({}, new Date(NOW.getTime() + 60_000));
    expect((await getSystemStatus(NOW)).backup.lastRun).toMatchObject({
      status: 'failed',
      local: 'failed',
      offsite: 'pending',
      errorMessage: expect.stringContaining('本機備份失敗'),
    });
  });

  it('儲存空間與資料庫大小', async () => {
    await root();
    const { storage } = await getSystemStatus(NOW);
    expect(storage.totalBytes).toBeGreaterThan(storage.freeBytes);
    expect(storage.freeBytes).toBeGreaterThan(0);
    expect(storage.databaseBytes).toBeGreaterThan(1_000_000);
    expect(typeof storage.low).toBe('boolean');
  });

  it('只有超級管理員讀得到', async () => {
    const dept = await seedDepartment('資工系');
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const get = (cookie?: string) =>
      statusRoute(jsonRequest('/api/admin/status', undefined, { method: 'GET', cookie }));
    expect((await get()).status).toBe(401);
    expect((await get((await requestAs(deptAdmin.id)).headers.get('cookie')!)).status).toBe(403);
    const admin = await seedUser({ role: 'super_admin' });
    const res = await get((await requestAs(admin.id)).headers.get('cookie')!);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty('storage');
  });
});
