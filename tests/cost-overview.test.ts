import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import type { AiPurpose } from '@/server/generated/prisma/client';
import { getCostOverview, recentMonths } from '@/server/services/cost-overview';
import { resetDb, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(resetDb);

const log = (purpose: AiPurpose, cost: number, at: string) =>
  getDb().aiCallLog.create({
    data: {
      purpose,
      provider: 'anthropic',
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
      cost,
      latencyMs: 1,
      status: 'ok',
      createdAt: new Date(at),
    },
  });

describe('費用概況', () => {
  const now = new Date('2026-12-15T12:00:00+08:00');

  it('月份標籤依台北時間往前數，跨年也對', () => {
    expect(recentMonths(new Date('2027-02-01T00:30:00+08:00'), 4)).toEqual([
      '2027-02',
      '2027-01',
      '2026-12',
      '2026-11',
    ]);
    expect(recentMonths(new Date('2026-12-31T20:00:00Z'), 1)).toEqual(['2027-01']);
  });

  it('本月依用途分組，上月的不算進本月，預估費用另列', async () => {
    await log('question', 1, '2026-12-02T10:00:00+08:00');
    await log('scoring', 0.5, '2026-12-03T10:00:00+08:00');
    await log('transcribe', 0.25, '2026-12-03T10:00:00+08:00');
    await log('classify', 0.25, '2026-12-03T10:00:00+08:00');
    await log('preview', 0.4, '2026-12-04T10:00:00+08:00');
    await log('injection_test', 0.1, '2026-12-05T10:00:00+08:00');
    await log('question', 9, '2026-11-30T23:00:00+08:00');
    const student = await seedUser({ role: 'student' });
    await createFullInterview(student.id, 'generating', 0.05);

    const o = await getCostOverview(now);
    expect(o.groups).toEqual([
      { id: 'student', label: '學生面試', cost: 2 },
      { id: 'preview', label: '試題預覽與設定測試', cost: 0.4 },
      { id: 'injection_test', label: '注入測試', cost: 0.1 },
    ]);
    expect(o.pendingEstimate).toBeCloseTo(0.05, 6);
    expect(o.spent).toBeCloseTo(2.55, 6);
    expect(o.budget).toBe(50);
  });

  it('最近 6 個月的合計，沒有紀錄的月份是 0，更早的不列', async () => {
    await log('question', 1, '2026-12-02T10:00:00+08:00');
    await log('preview', 2, '2026-12-03T10:00:00+08:00');
    await log('question', 4, '2026-10-31T23:59:00+08:00');
    await log('question', 8, '2026-07-01T00:00:00+08:00');
    await log('question', 16, '2026-06-30T23:59:00+08:00');
    const { months } = await getCostOverview(now);
    expect(months).toEqual([
      { month: '2026-12', cost: 3 },
      { month: '2026-11', cost: 0 },
      { month: '2026-10', cost: 4 },
      { month: '2026-09', cost: 0 },
      { month: '2026-08', cost: 0 },
      { month: '2026-07', cost: 8 },
    ]);
  });
});
