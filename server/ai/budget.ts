import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { getSetting } from '@/server/settings/service';
import { runsWithoutCloud, type AiConfig, type AiPrice } from '@/shared/schemas/ai';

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
  // 依序查詢：db 可能是只有一條連線的交易。
  const logs = await db.aiCallLog.aggregate({
    _sum: { cost: true },
    where: { createdAt: { gte: taipeiMonthStart(now) } },
  });
  const pending = await db.interview.aggregate({
    _sum: { estimatedCost: true },
    where: { status: { in: ['generating', 'scoring'] }, id: { not: excludeInterviewId } },
  });
  return Number(logs._sum.cost ?? 0) + Number(pending._sum.estimatedCost ?? 0);
}

export async function isOverBudget(
  db: Db = getDb(),
  now = new Date(),
  excludeInterviewId?: string,
): Promise<boolean> {
  const spent = await monthlySpend(db, now, excludeInterviewId);
  const budget = await getSetting('monthly_budget', db);
  return spent >= budget;
}

/** 學生開始新面試的預算規則（INT-11）：用量達到預算就暫停，全部路由都只用本地模型時不受預算限制。 */
export function pausesNewInterviews(config: AiConfig, spent: number, budget: number): boolean {
  return !runsWithoutCloud(config) && spent >= budget;
}

export function priceFor(config: AiConfig, connectionId: string, model: string) {
  return config.prices.find((p) => p.connectionId === connectionId && p.model === model);
}

export type Usage = { inputTokens: number; outputTokens: number } | { audioSeconds: number };
type Price = Pick<AiPrice, 'inputPerMillion' | 'outputPerMillion' | 'perAudioMinute'>;

/**
 * 文字用途：金額 = 輸入 token × 輸入單價 + 輸出 token × 輸出單價（每百萬 token 的美元）。
 * 語音轉寫：金額 = 音檔秒數 ÷ 60 × 每分鐘單價。
 */
export function callCost(price: Price | undefined, usage: Usage): number {
  if (!price) return 0;
  if ('audioSeconds' in usage) return (usage.audioSeconds / 60) * (price.perAudioMinute ?? 0);
  return (
    (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion) /
    1_000_000
  );
}
