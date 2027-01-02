import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { FakeProvider } from '@/server/ai/fake-provider';
import { runRoute } from '@/server/ai/router';
import { getBoss, stopQueue } from '@/server/jobs/queue';
import { checkBudgetAlerts } from '@/server/services/budget-alert';
import { sweepInterviews } from '@/server/services/interview-sweep';
import { updateSettings } from '@/server/settings/service';
import { handleSendEmail } from '@/server/jobs/send-email';
import { routerDeps } from './helpers/ai';
import { configureMail } from './helpers/app';
import { waitForMail } from './helpers/mailpit';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(async () => {
  await resetDb();
  await getBoss();
  await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'send-email'`);
});
afterAll(stopQueue);

const NOW = new Date('2026-12-15T12:00:00+08:00');

const log = (cost: number, at = NOW) =>
  getDb().aiCallLog.create({
    data: {
      purpose: 'question',
      provider: 'anthropic',
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
      cost,
      latencyMs: 1,
      status: 'ok',
      createdAt: at,
    },
  });

async function setBudget(monthly_budget: number, budget_alert_ratio = 0.8) {
  const admin = await seedUser({ role: 'super_admin' });
  await updateSettings(
    { role: 'super_admin', userId: admin.id } as never,
    { monthly_budget, budget_alert_ratio },
    { ip: '127.0.0.1' },
  );
  return admin;
}

const queued = async () =>
  (
    await getDb().$queryRawUnsafe<{ data: { kind: string; userId: string } }[]>(
      `SELECT data FROM pgboss.job WHERE name = 'send-email'`,
    )
  ).map((r) => r.data);

describe('預算警示信', () => {
  it('低於警示比例不寄；達到後寄給每位啟用中的超級管理員，只有一次', async () => {
    const first = await setBudget(10);
    const second = await seedUser({ role: 'super_admin' });
    await seedUser({ role: 'super_admin', status: 'disabled' });
    await seedUser({ role: 'dept_admin', departmentId: (await seedDepartment('資工系')).id });

    await log(7.99);
    expect(await checkBudgetAlerts(NOW)).toEqual([]);
    expect(await queued()).toEqual([]);

    await log(0.01);
    expect(await checkBudgetAlerts(NOW)).toEqual(['budget_alert']);
    expect(await checkBudgetAlerts(NOW)).toEqual([]);
    const jobs = await queued();
    expect(jobs.every((j) => j.kind === 'budget_alert')).toBe(true);
    expect(jobs.map((j) => j.userId).sort()).toEqual([first.id, second.id].sort());
  });

  it('達到預算本身再寄一次，警示信不會重複', async () => {
    await setBudget(10);
    await log(8);
    await checkBudgetAlerts(NOW);
    await log(2);
    expect(await checkBudgetAlerts(NOW)).toEqual(['budget_exceeded']);
    expect(await checkBudgetAlerts(NOW)).toEqual([]);
    expect((await queued()).map((j) => j.kind).sort()).toEqual(['budget_alert', 'budget_exceeded']);
  });

  it('一次跳過警示線直接超過預算：兩封都寄，各一次', async () => {
    await setBudget(10);
    await log(11);
    expect((await checkBudgetAlerts(NOW)).sort()).toEqual(['budget_alert', 'budget_exceeded']);
    expect(await getDb().notification.count()).toBe(2);
  });

  it('同時檢查也只寄一次', async () => {
    const admin = await setBudget(10);
    await log(9);
    await Promise.all(Array.from({ length: 5 }, () => checkBudgetAlerts(NOW)));
    expect(await queued()).toEqual([{ kind: 'budget_alert', userId: admin.id }]);
    expect(await getDb().notification.count()).toBe(1);
  });

  it('下個月重新計算，同樣的情形會再寄', async () => {
    await setBudget(10);
    await log(9);
    await checkBudgetAlerts(NOW);
    const nextMonth = new Date('2027-01-05T12:00:00+08:00');
    expect(await checkBudgetAlerts(nextMonth)).toEqual([]);
    await log(9, nextMonth);
    expect(await checkBudgetAlerts(nextMonth)).toEqual(['budget_alert']);
    const keys = (await getDb().notification.findMany()).map((n) => n.dedupeKey).sort();
    expect(keys).toEqual(['budget_alert:2026-12', 'budget_alert:2027-01']);
  });

  it('月份依台北時間：月底最後一分鐘算上個月，月初算新的月份', async () => {
    await setBudget(10);
    await log(9, new Date('2026-12-31T23:59:00+08:00'));
    await checkBudgetAlerts(new Date('2026-12-31T23:59:30+08:00'));
    expect(await checkBudgetAlerts(new Date('2027-01-01T00:00:30+08:00'))).toEqual([]);
    expect((await getDb().notification.findFirstOrThrow()).dedupeKey).toBe('budget_alert:2026-12');
  });

  it('預算是 0 代表關閉雲端 AI，不寄信', async () => {
    await setBudget(0);
    await log(1);
    expect(await checkBudgetAlerts(NOW)).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it('警示比例 0 不寄接近預算的警示，用完預算時仍會通知', async () => {
    await setBudget(10, 0);
    await log(1);
    expect(await checkBudgetAlerts(NOW)).toEqual([]);
    await log(10);
    expect(await checkBudgetAlerts(NOW)).toEqual(['budget_exceeded']);
  });

  it('進行中面試的預估費用也算，掃描工作會補檢查', async () => {
    await setBudget(10);
    // 掃描工作照實際時間算本月費用，紀錄也要記在同一個時間，不能用固定的 NOW。
    const now = new Date();
    await log(7, now);
    const student = await seedUser({ role: 'student' });
    await createFullInterview(student.id, 'generating', 1.5);
    await sweepInterviews(now);
    expect((await getDb().notification.findMany()).map((n) => n.type)).toEqual(['budget_alert']);
  });

  it('寫入 AI 呼叫紀錄之後檢查，越線的那一次呼叫就通知', async () => {
    const admin = await setBudget(0.001);
    const Out = z.object({ answer: z.string() });
    const result = await runRoute(
      routerDeps({ anthropic: new FakeProvider(() => ({ answer: 'ok' })) }),
      { purpose: 'question', system: 's', user: 'u', schema: Out },
    );
    expect(result.kind).toBe('ok');
    expect((await queued()).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: 'budget_alert', userId: admin.id },
      { kind: 'budget_exceeded', userId: admin.id },
    ]);
  });

  it('信件連結指向系統設定的費用分頁', async () => {
    await configureMail();
    const admin = await setBudget(10);
    for (const kind of ['budget_alert', 'budget_exceeded'] as const) {
      await handleSendEmail({ kind, userId: admin.id });
    }
    const mail = await waitForMail(admin.email);
    expect(mail.link).toBe(`${process.env.APP_URL}/admin/settings?tab=budget`);
  });
});
