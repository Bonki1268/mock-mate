import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { enqueueEmail, stopQueue } from '@/server/jobs/queue';
import { failGeneration } from '@/server/services/interview-generation';
import { resetDb, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(async () => {
  await resetDb();
  await enqueueEmail({ kind: 'verify', userId: '00000000-0000-4000-8000-000000000000' });
  await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'send-email'`);
});
afterAll(stopQueue);

const queued = async () =>
  (
    await getDb().$queryRawUnsafe<{ data: { kind: string; userId: string } }[]>(
      `SELECT data FROM pgboss.job WHERE name = 'send-email'`,
    )
  ).map((r) => r.data);

describe('在交易裡排入信件', () => {
  it('交易回滾就沒有信件工作，提交就剛好一個', async () => {
    const user = await seedUser({ role: 'super_admin' });
    await expect(
      getDb().$transaction(async (tx) => {
        await enqueueEmail({ kind: 'generation_failed', userId: user.id }, tx);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await queued()).toEqual([]);

    await getDb().$transaction((tx) =>
      enqueueEmail({ kind: 'generation_failed', userId: user.id }, tx),
    );
    expect(await queued()).toEqual([{ kind: 'generation_failed', userId: user.id }]);
  });

  it('出題失敗：狀態改變與寄給每位啟用中超級管理員的信件一起提交，只有一次', async () => {
    const student = await seedUser({ role: 'student' });
    const roots = await Promise.all([
      seedUser({ role: 'super_admin' }),
      seedUser({ role: 'super_admin' }),
    ]);
    await seedUser({ role: 'super_admin', status: 'disabled' });
    const { id } = await createFullInterview(student.id, 'generating', 0);

    expect(await failGeneration(id)).toBe(true);
    expect(await failGeneration(id)).toBe(false);
    expect((await getDb().interview.findUniqueOrThrow({ where: { id } })).status).toBe(
      'system_failed',
    );
    expect((await queued()).map((j) => j.userId).sort()).toEqual(roots.map((r) => r.id).sort());
  });
});
