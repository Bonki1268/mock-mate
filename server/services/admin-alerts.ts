import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { enqueueEmail, getBoss } from '@/server/jobs/queue';
import { lockKey } from '@/server/services/locks';
import type { MailKind } from '@/shared/schemas/mail';

/**
 * 寄信給每位啟用中的超級管理員（ADM-09），同一件事只寄一次：
 * notifications 的 dedupe_key 唯一，寫入那一筆與排入信件在同一個交易，
 * 多個程序同時檢查也只有一個會寫成功，信件排入失敗時那一筆也不會留下。
 * 有 cooldownMs 時，同一種通知在這段時間內不會再寄（檢查與寫入由諮詢鎖串起來）。
 * 回傳這次有沒有寄出。
 */
export async function sendAdminAlert(opts: {
  kind: MailKind;
  dedupeKey: string;
  payload: Prisma.InputJsonValue;
  now?: Date;
  cooldownMs?: number;
}): Promise<boolean> {
  const { kind, dedupeKey, payload, cooldownMs, now = new Date() } = opts;
  // 第一次啟動佇列要建立連線與佇列，不能佔用交易的逾時。
  await getBoss();
  return getDb().$transaction(async (tx) => {
    if (cooldownMs !== undefined) {
      await lockKey(tx, `admin-alert:${kind}`);
      const recent = await tx.notification.findFirst({
        where: { type: kind, sentAt: { gt: new Date(now.getTime() - cooldownMs) } },
        select: { id: true },
      });
      if (recent) return false;
    }
    const { count } = await tx.notification.createMany({
      data: [{ type: kind, dedupeKey, payload, sentAt: now }],
      skipDuplicates: true,
    });
    if (count === 0) return false;
    const admins = await tx.user.findMany({
      where: { role: 'super_admin', status: 'active', emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    for (const a of admins) await enqueueEmail({ kind, userId: a.id }, tx);
    return true;
  });
}
