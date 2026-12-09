import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { getSetting } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';

type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

const TAIPEI_OFFSET_MS = 8 * 3_600_000;

/** 預算依伺服器時區 Asia/Taipei 的月份計算（UTC+8，沒有日光節約時間）。 */
export function taipeiMonthStart(now: Date): Date {
  const local = new Date(now.getTime() + TAIPEI_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - TAIPEI_OFFSET_MS);
}

/**
 * 本月已用費用 = 本月 ai_call_logs 費用加上進行中面試的預估費用（TRD §6）。
 * 出題中的面試判斷預算時要排除自己預留的那一筆，否則最後一個名額會被自己擠到超過預算。
 */
export async function monthlySpend(
  db: Db = getDb(),
  now = new Date(),
  excludeInterviewId?: string,
): Promise<number> {
  const [logs, pending] = await Promise.all([
    db.aiCallLog.aggregate({
      _sum: { cost: true },
      where: { createdAt: { gte: taipeiMonthStart(now) } },
    }),
    db.interview.aggregate({
      _sum: { estimatedCost: true },
      where: { status: { in: ['generating', 'scoring'] }, id: { not: excludeInterviewId } },
    }),
  ]);
  return Number(logs._sum.cost ?? 0) + Number(pending._sum.estimatedCost ?? 0);
}

export async function isOverBudget(
  db: Db = getDb(),
  now = new Date(),
  excludeInterviewId?: string,
): Promise<boolean> {
  const [spent, budget] = await Promise.all([
    monthlySpend(db, now, excludeInterviewId),
    getSetting('monthly_budget', db),
  ]);
  return spent >= budget;
}

export function priceFor(config: AiConfig, connectionId: string, model: string) {
  return config.prices.find((p) => p.connectionId === connectionId && p.model === model);
}

/** 金額 = 輸入 token × 輸入單價 + 輸出 token × 輸出單價；單價是每百萬 token 的美元。 */
export function callCost(
  price: { inputPerMillion: number; outputPerMillion: number } | undefined,
  usage: { inputTokens: number; outputTokens: number },
): number {
  if (!price) return 0;
  return (
    (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion) /
    1_000_000
  );
}
