import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { callCost, isOverBudget, monthlySpend, taipeiMonthStart } from '@/server/ai/budget';
import { updateSettings } from '@/server/settings/service';
import { resetDb, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(resetDb);

const log = (cost: number, createdAt: Date) =>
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
      createdAt,
    },
  });

describe('月預算', () => {
  it('月份依 Asia/Taipei 計算，月初在前一天的 16:00 UTC', () => {
    expect(taipeiMonthStart(new Date('2026-12-01T00:30:00+08:00')).toISOString()).toBe(
      '2026-11-30T16:00:00.000Z',
    );
    expect(taipeiMonthStart(new Date('2026-11-30T23:59:00+08:00')).toISOString()).toBe(
      '2026-10-31T16:00:00.000Z',
    );
  });

  it('已用費用 = 本月紀錄 + 生成中與評分中面試的預估費用，上月與已完成的不算', async () => {
    const now = new Date('2026-12-15T12:00:00+08:00');
    await log(1.5, new Date('2026-12-01T00:10:00+08:00'));
    await log(9, new Date('2026-11-30T23:50:00+08:00'));
    const student = await seedUser({ role: 'student' });
    await createFullInterview(student.id, 'generating', 2);
    await createFullInterview(student.id, 'scoring', 0.5);
    await createFullInterview(student.id, 'scored', 100);
    expect(await monthlySpend(getDb(), now)).toBeCloseTo(4, 6);
  });

  it('已用費用達到預算（含剛好等於）就是超過', async () => {
    const admin = await seedUser({ role: 'super_admin' });
    const actor = { role: 'super_admin' as const, userId: admin.id } as never;
    await updateSettings(actor, { monthly_budget: 3 }, { ip: '127.0.0.1' });
    const now = new Date();
    await log(2.99, now);
    expect(await isOverBudget(getDb(), now)).toBe(false);
    await log(0.01, now);
    expect(await isOverBudget(getDb(), now)).toBe(true);
  });

  it('費用換算與沒有單價時的處理', () => {
    expect(
      callCost(
        { inputPerMillion: 4, outputPerMillion: 20 },
        { inputTokens: 1_000_000, outputTokens: 500_000 },
      ),
    ).toBe(14);
    expect(callCost(undefined, { inputTokens: 5, outputTokens: 5 })).toBe(0);
  });
});
