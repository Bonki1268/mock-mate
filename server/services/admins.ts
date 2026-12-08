import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { NO_PASSWORD } from '@/server/auth/password';
import { revokeAllSessions } from '@/server/auth/session';
import { enqueueEmail } from '@/server/jobs/queue';
import { requireUuid } from '@/server/services/ids';
import type { CreateAdminInput, UpdateAdminInput } from '@/shared/schemas/admin';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Tx = Prisma.TransactionClient;

/** 能實際登入的超級管理員：啟用中、信箱已驗證、已設定過密碼。 */
export const USABLE_SUPER_ADMIN: Prisma.UserWhereInput = {
  role: 'super_admin',
  status: 'active',
  emailVerifiedAt: { not: null },
  passwordHash: { not: NO_PASSWORD },
};

/** ADM-11：後台用這個數字判斷要不要顯示「只剩一位超級管理員」的提醒。 */
export async function countActiveSuperAdmins(db: Tx = getDb()): Promise<number> {
  return db.user.count({ where: USABLE_SUPER_ADMIN });
}

const ADMIN_ROLES = ['dept_admin', 'super_admin'] as const;

export async function listAdmins() {
  const users = await getDb().user.findMany({
    where: { role: { in: [...ADMIN_ROLES] } },
    include: { department: true },
    orderBy: [{ role: 'desc' }, { email: 'asc' }],
  });
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    role: u.role as (typeof ADMIN_ROLES)[number],
    departmentId: u.departmentId,
    departmentName: u.department?.name ?? null,
    status: u.status,
    passwordSet: u.passwordHash !== NO_PASSWORD,
  }));
}

function view(u: { email: string; role: string; status: string; departmentId: string | null }) {
  return { email: u.email, role: u.role, status: u.status, departmentId: u.departmentId };
}

async function assertActiveDepartment(tx: Tx, departmentId: string) {
  const dept = await tx.department.findFirst({ where: { id: departmentId, isActive: true } });
  if (!dept) throw new AppError('validation_error', '你選的系所不存在或已經停用，請重新選擇。');
}

/** 新增管理員：不經手任何密碼，系統寄出「設定密碼」連結（TRD §4）。 */
export async function createAdmin(actor: SuperAdmin, input: CreateAdminInput, ctx: Ctx) {
  const created = await getDb().$transaction(async (tx) => {
    if (await tx.user.findUnique({ where: { email: input.email } })) {
      throw new AppError('conflict', '這個信箱已經有帳號了。請換一個信箱，或請對方直接登入。');
    }
    const departmentId = input.role === 'dept_admin' ? input.departmentId || undefined : undefined;
    if (departmentId) await assertActiveDepartment(tx, departmentId);
    const user = await tx.user.create({
      data: {
        email: input.email,
        passwordHash: NO_PASSWORD,
        role: input.role,
        departmentId,
        emailVerifiedAt: new Date(),
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'admin.create',
      targetType: 'user',
      targetId: user.id,
      departmentId: user.departmentId ?? undefined,
      after: view(user),
      ip: ctx.ip,
    });
    return user;
  });
  await enqueueEmail({ kind: 'set_password', userId: created.id });
  return created;
}

async function findAdminOrThrow(tx: Tx, id: string) {
  requireUuid(id, '找不到這位管理員，請重新整理頁面。');
  const user = await tx.user.findFirst({ where: { id, role: { in: [...ADMIN_ROLES] } } });
  if (!user) throw new AppError('not_found', '找不到這位管理員，請重新整理頁面。');
  return user;
}

export async function updateAdmin(
  actor: SuperAdmin,
  id: string,
  patch: UpdateAdminInput,
  ctx: Ctx,
) {
  return getDb().$transaction(async (tx) => {
    // 兩位超級管理員同時互相停用時，靠這個鎖讓第二個請求看到第一個的結果。
    await tx.$queryRaw`SELECT id FROM users WHERE role = 'super_admin' FOR UPDATE`;
    const before = await findAdminOrThrow(tx, id);

    const role = patch.role ?? before.role;
    const status = patch.status ?? before.status;
    let departmentId = patch.departmentId ?? before.departmentId;
    if (role === 'super_admin') departmentId = null;
    if (role === 'dept_admin') {
      if (!departmentId) {
        throw new AppError('validation_error', '系所管理員一定要選擇所屬系所。');
      }
      if (departmentId !== before.departmentId) await assertActiveDepartment(tx, departmentId);
    }

    const wasUsableSuper =
      before.role === 'super_admin' &&
      before.status === 'active' &&
      before.passwordHash !== NO_PASSWORD;
    const staysUsableSuper = role === 'super_admin' && status === 'active';
    if (wasUsableSuper && !staysUsableSuper && (await countActiveSuperAdmins(tx)) <= 1) {
      throw new AppError(
        'conflict',
        '這是最後一位可以登入的超級管理員，不能停用或降級。請先新增另一位超級管理員。',
      );
    }

    const after = await tx.user.update({ where: { id }, data: { role, status, departmentId } });
    // 停用或改角色後，原本登入中的裝置立刻失效。
    if (status === 'disabled' || role !== before.role) await revokeAllSessions(tx, id);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'admin.update',
      targetType: 'user',
      targetId: id,
      departmentId: after.departmentId ?? before.departmentId ?? undefined,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/** ACC-11：替管理員寄出設定或重設密碼的連結；還沒設定過密碼的寄「設定密碼」信。 */
export async function sendAdminResetLink(actor: SuperAdmin, id: string, ctx: Ctx) {
  const user = await getDb().$transaction(async (tx) => {
    const target = await findAdminOrThrow(tx, id);
    if (target.status !== 'active') {
      throw new AppError('validation_error', '這個帳號已經停用，請先啟用後再寄送連結。');
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'admin.send_reset_link',
      targetType: 'user',
      targetId: id,
      departmentId: target.departmentId ?? undefined,
      ip: ctx.ip,
    });
    return target;
  });
  await enqueueEmail({
    kind: user.passwordHash === NO_PASSWORD ? 'set_password' : 'reset',
    userId: user.id,
  });
}
