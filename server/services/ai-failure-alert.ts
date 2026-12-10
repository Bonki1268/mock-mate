import { getDb } from '@/server/db';
import type { AiPurpose } from '@/server/generated/prisma/client';
import { sendAdminAlert } from '@/server/services/admin-alerts';

export const FAILURE_STREAK = 5;
const SIX_HOURS_MS = 6 * 3_600_000;
const ADMIN_PURPOSES: ReadonlySet<AiPurpose> = new Set(['preview', 'injection_test']);

/**
 * ADM-09：記下一次路由呼叫的最終結果；最近 5 次（不分用途）都失敗就通知，同一種通知 6 小時內最多一封。
 * 一次呼叫可能試過好幾步、寫好幾筆 ai_call_logs，所以這裡只看呼叫的最終結果。管理員的預覽與注入測試不算。
 */
export async function recordRoutedCall(
  purpose: AiPurpose,
  ok: boolean,
  now = new Date(),
): Promise<boolean> {
  if (ADMIN_PURPOSES.has(purpose)) return false;
  const db = getDb();
  await db.aiRoutedCall.create({ data: { purpose, ok, createdAt: now } });
  if (ok) return false;
  const recent = await db.aiRoutedCall.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: FAILURE_STREAK,
    select: { ok: true, purpose: true },
  });
  if (recent.length < FAILURE_STREAK || recent.some((r) => r.ok)) return false;
  return sendAdminAlert({
    kind: 'ai_failures',
    dedupeKey: `ai_failures:${now.toISOString()}`,
    payload: { count: FAILURE_STREAK, purposes: recent.map((r) => r.purpose) },
    now,
    cooldownMs: SIX_HOURS_MS,
  });
}
