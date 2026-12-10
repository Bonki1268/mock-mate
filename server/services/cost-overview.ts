import { getDb } from '@/server/db';
import { monthlySpend, taipeiMonthStart } from '@/server/ai/budget';
import { getSetting } from '@/server/settings/service';
import type { AiPurpose } from '@/server/generated/prisma/client';

/** PRD §8：學生用掉的費用與管理員試題預覽、注入測試用掉的費用分開看。 */
export const COST_GROUPS = [
  { id: 'student', label: '學生面試', purposes: ['question', 'scoring', 'transcribe', 'classify'] },
  { id: 'preview', label: '試題預覽與設定測試', purposes: ['preview'] },
  { id: 'injection_test', label: '注入測試', purposes: ['injection_test'] },
] as const satisfies readonly { id: string; label: string; purposes: readonly AiPurpose[] }[];

const HISTORY_MONTHS = 6;

/** 台北時間的月份標籤 YYYY-MM，從 now 往前數 count 個月（含本月），新的在前。 */
export function recentMonths(now: Date, count: number): string[] {
  const local = new Date(now.getTime() + 8 * 3_600_000);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - i, 1));
    return d.toISOString().slice(0, 7);
  });
}

export type CostOverview = {
  spent: number;
  budget: number;
  groups: { id: string; label: string; cost: number }[];
  /** 進行中面試預留的預估費用：已算進本月用量，但還沒有實際的呼叫紀錄。 */
  pendingEstimate: number;
  months: { month: string; cost: number }[];
};

export async function getCostOverview(now = new Date()): Promise<CostOverview> {
  const db = getDb();
  const monthStart = taipeiMonthStart(now);
  const months = recentMonths(now, HISTORY_MONTHS);
  const historyStart = new Date(`${months.at(-1)}-01T00:00:00+08:00`);

  const [spent, budget, byPurpose, history] = await Promise.all([
    monthlySpend(db, now),
    getSetting('monthly_budget'),
    db.aiCallLog.groupBy({
      by: ['purpose'],
      _sum: { cost: true },
      where: { createdAt: { gte: monthStart } },
    }),
    db.$queryRaw<{ month: string; cost: string }[]>`
      SELECT to_char(created_at AT TIME ZONE 'Asia/Taipei', 'YYYY-MM') AS month,
             SUM(cost)::text AS cost
      FROM ai_call_logs
      WHERE created_at >= ${historyStart}
      GROUP BY 1`,
  ]);

  const costOf = (purposes: readonly AiPurpose[]) =>
    byPurpose
      .filter((p) => purposes.includes(p.purpose))
      .reduce((sum, p) => sum + Number(p._sum.cost ?? 0), 0);
  const groups = COST_GROUPS.map((g) => ({ id: g.id, label: g.label, cost: costOf(g.purposes) }));
  const logged = groups.reduce((sum, g) => sum + g.cost, 0);
  const byMonth = new Map(history.map((h) => [h.month, Number(h.cost)]));

  return {
    spent,
    budget,
    groups,
    pendingEstimate: Math.max(0, spent - logged),
    months: months.map((month) => ({ month, cost: byMonth.get(month) ?? 0 })),
  };
}
