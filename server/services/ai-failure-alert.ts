import { getDb } from '@/server/db';
import { sendAdminAlert } from '@/server/services/admin-alerts';

export const FAILURE_STREAK = 5;
const SIX_HOURS_MS = 6 * 3_600_000;

/**
 * ADM-09：最近 5 筆 AI 呼叫紀錄（不分用途）全都不成功就通知；同一種通知 6 小時內最多一封。
 * 寫入失敗的呼叫紀錄時檢查，成功的呼叫不會有連續失敗，不必查。
 */
export async function checkAiFailureStreak(now = new Date()): Promise<boolean> {
  const recent = await getDb().aiCallLog.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: FAILURE_STREAK,
    select: { status: true, purpose: true, errorMessage: true },
  });
  if (recent.length < FAILURE_STREAK || recent.some((r) => r.status === 'ok')) return false;
  return sendAdminAlert({
    kind: 'ai_failures',
    dedupeKey: `ai_failures:${now.toISOString()}`,
    payload: {
      count: FAILURE_STREAK,
      lastError: recent[0]!.errorMessage,
      purposes: recent.map((r) => r.purpose),
    },
    now,
    cooldownMs: SIX_HOURS_MS,
  });
}
