import { createHash } from 'node:crypto';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { revokeAllSessions } from '@/server/auth/session';
import { enqueueEmail } from '@/server/jobs/queue';
import { requireUuid } from '@/server/services/ids';
import { studentScope } from '@/server/repos/scope';
import { anonymizeInterviews } from '@/server/services/retention';
import type { StudentListQuery, UpdateStudentInput } from '@/shared/schemas/admin';

type Admin = Exclude<Actor, { role: 'student' }>;
type Ctx = { ip: string };

const NOT_FOUND = '找不到這位學生，請重新整理頁面。';
const include = { department: true, cohort: true } satisfies Prisma.UserInclude;

/** 所有學生查詢都從這裡開始：範圍條件一律套上 studentScope，他系的學生查不到就是 404。 */
function scoped(actor: Admin, extra: Prisma.UserWhereInput = {}): Prisma.UserWhereInput {
  return { AND: [studentScope(actor), extra] };
}

export async function listStudents(actor: Admin, query: StudentListQuery) {
  const where = scoped(actor, {
    ...(query.q ? { email: { contains: query.q, mode: 'insensitive' as const } } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(query.cohortId ? { cohortId: query.cohortId } : {}),
  });
  const db = getDb();
  const [items, total] = await Promise.all([
    db.user.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.user.count({ where }),
  ]);
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: items.map(toView),
  };
}

function toView(u: Prisma.UserGetPayload<{ include: typeof include }>) {
  return {
    id: u.id,
    email: u.email,
    status: u.status,
    verified: u.emailVerifiedAt !== null,
    departmentId: u.departmentId,
    departmentName: u.department?.name ?? null,
    cohortLabel: u.cohort?.label ?? null,
    entryYear: u.cohort?.studentIdCode ?? null,
    createdAt: u.createdAt,
  };
}

export async function getStudent(actor: Admin, id: string) {
  requireUuid(id, NOT_FOUND);
  const user = await getDb().user.findFirst({ where: scoped(actor, { id }), include });
  if (!user) throw new AppError('not_found', NOT_FOUND);
  return toView(user);
}

const audited = (u: { status: string; departmentId: string | null }) => ({
  status: u.status,
  departmentId: u.departmentId,
});

/** 停用／啟用（ACC-06）與修正系所（ACC-08）；修改前後的值寫入操作日誌。 */
export async function updateStudent(actor: Admin, id: string, patch: UpdateStudentInput, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const before = await tx.user.findFirst({ where: scoped(actor, { id }) });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    if (patch.departmentId) {
      const dept = await tx.department.findFirst({
        where: { id: patch.departmentId, isActive: true },
      });
      if (!dept) {
        throw new AppError('validation_error', '你選的系所不存在或已經停用，請重新選擇。');
      }
    }
    const after = await tx.user.update({
      where: { id },
      data: { status: patch.status, departmentId: patch.departmentId },
    });
    if (after.status === 'disabled') await revokeAllSessions(tx, id);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'student.update',
      targetType: 'user',
      targetId: id,
      // 以修改前的系所記錄，原本的系所管理員在日誌裡看得到學生被移走。
      departmentId: before.departmentId ?? undefined,
      before: audited(before),
      after: audited(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/** ACC-07：寄出重設連結給學生，管理員看不到新密碼。尚未驗證信箱的學生收到的是驗證信。 */
export async function sendStudentResetLink(actor: Admin, id: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  const student = await getDb().$transaction(async (tx) => {
    const target = await tx.user.findFirst({ where: scoped(actor, { id }) });
    if (!target) throw new AppError('not_found', NOT_FOUND);
    if (target.status !== 'active') {
      throw new AppError('validation_error', '這個帳號已經停用，請先啟用後再寄送連結。');
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'student.send_reset_link',
      targetType: 'user',
      targetId: id,
      departmentId: target.departmentId ?? undefined,
      ip: ctx.ip,
    });
    return target;
  });
  await enqueueEmail({ kind: student.emailVerifiedAt ? 'reset' : 'verify', userId: student.id });
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * ACC-12：刪除學生的帳號與登入紀錄，並把他的面試匿名化（分數留作統計，文字清掉）。
 * 管理員要輸入學生的信箱確認；操作日誌只記信箱的雜湊，不留明碼。
 * 還在出題或評分的面試不能刪，避免工作稍後把文字寫回已匿名化的面試。
 */
export async function deleteStudent(actor: Admin, id: string, confirmEmail: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  await getDb().$transaction(async (tx) => {
    const target = await tx.user.findFirst({ where: scoped(actor, { id }) });
    if (!target) throw new AppError('not_found', NOT_FOUND);
    if (confirmEmail.trim().toLowerCase() !== target.email.toLowerCase()) {
      throw new AppError('validation_error', '輸入的信箱和這位學生的信箱不一樣，沒有刪除。');
    }
    // 鎖住學生（開始面試也鎖這一列）與他的每場面試（送出答案也鎖面試列），
    // 正在送出最後一題的請求完成後才檢查，看得到它剛改成的評分中。
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM interviews WHERE student_id = ${id}::uuid ORDER BY id FOR UPDATE`;
    const busy = await tx.interview.count({
      where: { studentId: id, status: { in: ['generating', 'scoring'] } },
    });
    if (busy > 0) {
      throw new AppError('conflict', '這位學生有面試正在出題或評分，請等它完成後再刪除。');
    }
    const interviews = await tx.interview.findMany({
      where: { studentId: id },
      select: { id: true },
    });
    // 不會再有人回來作答的面試直接結束，免得之後被掃描工作送去評分。
    await tx.interview.updateMany({
      where: { studentId: id, status: 'in_progress' },
      data: { status: 'abandoned', finishedAt: new Date() },
    });
    await anonymizeInterviews(
      tx,
      interviews.map((i) => i.id),
    );
    await tx.user.delete({ where: { id } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'student.delete',
      targetType: 'user',
      targetId: id,
      departmentId: target.departmentId ?? undefined,
      before: { emailHash: sha256(target.email.toLowerCase()), interviews: interviews.length },
      ip: ctx.ip,
    });
  });
}
