import type { Prisma } from '@/server/generated/prisma/client';

export type AuditEntry = {
  /** 系統自己做的事（評分時的標記）沒有操作者。 */
  actorId: string | null;
  action: string; // 例如 settings.update
  targetType: string;
  targetId?: string;
  departmentId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ip: string;
};

/** 在呼叫端的交易內寫入操作日誌；呼叫端負責先把機密值遮掉。 */
export async function writeAudit(tx: Prisma.TransactionClient, e: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: e.actorId,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      departmentId: e.departmentId,
      before: e.before,
      after: e.after,
      ip: e.ip,
    },
  });
}
