import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import type { Actor } from '@/server/auth/actor';
import type { AuditLogQuery } from '@/shared/schemas/audit';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const DAY_MS = 86_400_000;
const dayStart = (ymd: string) => new Date(`${ymd}T00:00:00+08:00`);

/** 系所管理員只看得到本系的紀錄；沒有系所的紀錄（全站設定、系統工作）只有超級管理員看得到。 */
function auditScope(actor: Admin): Prisma.AuditLogWhereInput {
  return actor.role === 'dept_admin' ? { departmentId: actor.departmentId } : {};
}

/** OPS-02：查詢操作日誌，新的在前。日期是台北時間（含當天）。 */
export async function listAuditLogs(actor: Admin, query: AuditLogQuery) {
  const db = getDb();
  const and: Prisma.AuditLogWhereInput[] = [auditScope(actor)];
  if (query.from || query.to) {
    and.push({
      createdAt: {
        ...(query.from ? { gte: dayStart(query.from) } : {}),
        ...(query.to ? { lt: new Date(dayStart(query.to).getTime() + DAY_MS) } : {}),
      },
    });
  }
  if (query.action) and.push({ action: { startsWith: query.action } });
  if (query.targetType) and.push({ targetType: query.targetType });
  if (query.actor) {
    const users = await db.user.findMany({
      where: { email: { contains: query.actor, mode: 'insensitive' } },
      select: { id: true },
      take: 500,
    });
    and.push({ actorId: { in: users.map((u) => u.id) } });
  }
  const where: Prisma.AuditLogWhereInput = { AND: and };

  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.auditLog.count({ where }),
  ]);
  const actorIds = [...new Set(rows.flatMap((r) => (r.actorId ? [r.actorId] : [])))];
  const emails = new Map(
    (
      await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } })
    ).map((u) => [u.id, u.email]),
  );
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      /** 系統自己做的事沒有操作者；帳號已刪除的操作者是 null 加 actorId。 */
      actorEmail: r.actorId ? (emails.get(r.actorId) ?? null) : null,
      actorId: r.actorId,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      before: r.before,
      after: r.after,
      ip: r.ip,
    })),
  };
}

/** 篩選用的選項：目前紀錄裡出現過的對象類型。 */
export async function auditTargetTypes(actor: Admin): Promise<string[]> {
  const rows = await getDb().auditLog.findMany({
    where: auditScope(actor),
    distinct: ['targetType'],
    select: { targetType: true },
    orderBy: { targetType: 'asc' },
  });
  return rows.map((r) => r.targetType);
}
