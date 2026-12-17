import { getDb } from '@/server/db';
import { monthlySpend } from '@/server/ai/budget';
import { backupStorage, isStorageLow, type StorageUsage } from '@/server/services/storage';
import { getSetting } from '@/server/settings/service';
import { isCloudConnection, type AiPurpose } from '@/shared/schemas/ai';

const DAY_MS = 86_400_000;
export const STATUS_DAYS = 7;

export type PurposeSuccess = { purpose: AiPurpose; total: number; ok: number; rate: number | null };
export type FallbackReason = { reason: 'timeout' | 'error' | 'invalid'; count: number };

export type SystemStatus = {
  since: Date;
  ai: {
    byPurpose: PurposeSuccess[];
    /** 成功的呼叫中，由本地端連線處理的比例；沒有成功的呼叫時為 null。 */
    localShare: number | null;
    /** 本地端步驟失敗、路由後面還有雲端步驟可以接手的次數，依失敗原因。 */
    cloudFallbacks: { total: number; reasons: FallbackReason[] };
  };
  fallbackQuestionInterviews: number;
  cost: { spent: number; budget: number; ratio: number | null };
  backup: {
    /** 最近一次成功的備份開始時間；從來沒有成功過為 null。 */
    lastOkAt: Date | null;
    lastRun: {
      startedAt: Date;
      finishedAt: Date | null;
      status: 'running' | 'ok' | 'failed';
      local: 'ok' | 'failed' | 'running';
      offsite: 'ok' | 'failed' | 'pending' | 'not_configured';
      errorMessage: string | null;
    } | null;
  };
  storage: StorageUsage & { low: boolean; databaseBytes: number };
};

export async function getSystemStatus(now = new Date()): Promise<SystemStatus> {
  const db = getDb();
  const since = new Date(now.getTime() - STATUS_DAYS * DAY_MS);
  const [config, logs, fallbackQuestionInterviews, spent, budget, last, lastOk, storage, dbSize] =
    await Promise.all([
      getSetting('ai_config'),
      db.aiCallLog.groupBy({
        by: ['purpose', 'provider', 'status'],
        _count: { _all: true },
        where: { createdAt: { gte: since } },
      }),
      db.interview.count({ where: { usedFallback: true, startedAt: { gte: since } } }),
      monthlySpend(db, now),
      getSetting('monthly_budget'),
      db.backup.findFirst({ orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] }),
      db.backup.findFirst({
        where: { status: 'ok' },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      }),
      backupStorage(),
      db.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database()) AS size`,
    ]);

  const localIds = new Set(
    config.connections.filter((c) => !isCloudConnection(c)).map((c) => c.id as string),
  );
  const purposes = [...new Set(logs.map((l) => l.purpose))] as AiPurpose[];
  const byPurpose = purposes
    .map((purpose) => {
      const rows = logs.filter((l) => l.purpose === purpose);
      const total = rows.reduce((n, r) => n + r._count._all, 0);
      const ok = rows.filter((r) => r.status === 'ok').reduce((n, r) => n + r._count._all, 0);
      return { purpose, total, ok, rate: total === 0 ? null : ok / total };
    })
    .sort((a, b) => a.purpose.localeCompare(b.purpose));

  const okRows = logs.filter((l) => l.status === 'ok');
  const okTotal = okRows.reduce((n, r) => n + r._count._all, 0);
  const okLocal = okRows
    .filter((r) => localIds.has(r.provider))
    .reduce((n, r) => n + r._count._all, 0);

  const reasons = new Map<FallbackReason['reason'], number>();
  for (const row of logs) {
    if (row.status === 'ok' || !localIds.has(row.provider)) continue;
    const steps = config.routes[row.purpose].steps;
    const at = steps.findIndex((s) => s.connectionId === row.provider);
    const cloudAfter = steps
      .slice(at + 1)
      .some((s) => config.connections.some((c) => c.id === s.connectionId && isCloudConnection(c)));
    if (!cloudAfter) continue;
    reasons.set(row.status, (reasons.get(row.status) ?? 0) + row._count._all);
  }

  return {
    since,
    ai: {
      byPurpose,
      localShare: okTotal === 0 ? null : okLocal / okTotal,
      cloudFallbacks: {
        total: [...reasons.values()].reduce((a, b) => a + b, 0),
        reasons: [...reasons].map(([reason, count]) => ({ reason, count })),
      },
    },
    fallbackQuestionInterviews,
    cost: { spent, budget, ratio: budget > 0 ? spent / budget : null },
    backup: {
      lastOkAt: lastOk?.startedAt ?? null,
      lastRun: last && {
        startedAt: last.startedAt,
        finishedAt: last.finishedAt,
        status: last.status,
        local: last.status === 'running' ? 'running' : last.sizeBytes !== null ? 'ok' : 'failed',
        offsite: last.offsiteStatus,
        errorMessage: last.errorMessage,
      },
    },
    storage: { ...storage, low: isStorageLow(storage), databaseBytes: Number(dbSize[0]!.size) },
  };
}
