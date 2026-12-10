import { getDb } from '@/server/db';
import { monthlySpend } from '@/server/ai/budget';
import { enqueueEmail, getBoss } from '@/server/jobs/queue';
import { recentMonths } from '@/server/services/cost-overview';
import { getSetting } from '@/server/settings/service';
import type { MailKind } from '@/shared/schemas/mail';

type BudgetKind = Extract<MailKind, 'budget_alert' | 'budget_exceeded'>;

const KINDS = ['budget_alert', 'budget_exceeded'] as const satisfies readonly BudgetKind[];

const keyOf = (kind: BudgetKind, month: string) => `${kind}:${month}`;

/**
 * PRD §8：本月費用第一次達到預算警示比例、以及第一次達到預算時，各寄一封信給每位啟用中的超級管理員。
 * 每個月每種通知只會有一筆 notifications（dedupe_key 是 種類:月份），寫入那一筆與排入信件在同一個交易，
 * 所以不管 AI 呼叫、掃描工作、多個程序同時檢查，同一個月都只會寄一次；信件排入失敗時那一筆也不會留下。
 * 預算是 0 代表管理員把雲端 AI 關掉了，不通知。
 */
export async function checkBudgetAlerts(now = new Date()): Promise<BudgetKind[]> {
  const db = getDb();
  const month = recentMonths(now, 1)[0]!;

  // 每次 AI 呼叫之後都會檢查，先用一個便宜的查詢確認這個月還有沒有通知沒寄。
  const sent = await db.notification.findMany({
    where: { dedupeKey: { in: KINDS.map((k) => keyOf(k, month)) } },
    select: { type: true },
  });
  const pending = KINDS.filter((k) => !sent.some((n) => n.type === k));
  if (pending.length === 0) return [];

  const [budget, ratio] = await Promise.all([
    getSetting('monthly_budget'),
    getSetting('budget_alert_ratio'),
  ]);
  if (budget <= 0) return [];
  const spent = await monthlySpend(db, now);
  const due = pending.filter((k) => spent >= (k === 'budget_alert' ? budget * ratio : budget));
  if (due.length === 0) return [];

  // 第一次啟動佇列要建立連線與佇列，不能佔用交易的逾時。
  await getBoss();
  const queued: BudgetKind[] = [];
  await db.$transaction(async (tx) => {
    const admins = await tx.user.findMany({
      where: { role: 'super_admin', status: 'active', emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    for (const kind of due) {
      const { count } = await tx.notification.createMany({
        data: [
          {
            type: kind,
            dedupeKey: keyOf(kind, month),
            payload: { month, spent, budget },
            sentAt: now,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) continue;
      queued.push(kind);
      for (const a of admins) await enqueueEmail({ kind, userId: a.id }, tx);
    }
  });
  return queued;
}
