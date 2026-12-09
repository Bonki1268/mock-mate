import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { getSetting } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { CohortUpdate, DepartmentUpdate } from '@/shared/schemas/admin';

/**
 * 註冊頁的下拉選單：已停用的系所與屆別不出現（ACC-03）。
 * 一併給學號代碼與學號格式，註冊頁才能在輸入信箱時預先判斷系所與屆別。
 */
export async function listPublicOptions() {
  const db = getDb();
  const [departments, cohorts, studentIdPattern] = await Promise.all([
    db.department.findMany({
      where: { isActive: true },
      select: { id: true, name: true, studentIdCode: true },
      orderBy: { name: 'asc' },
    }),
    db.cohort.findMany({
      where: { isActive: true },
      select: { id: true, label: true, studentIdCode: true },
      orderBy: { label: 'desc' },
    }),
    getSetting('student_id_pattern'),
  ]);
  return { departments, cohorts, studentIdPattern };
}

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };

async function assertNameFree(
  find: () => Promise<{ id: string } | null>,
  selfId: string | undefined,
  message: string,
) {
  const hit = await find();
  if (hit && hit.id !== selfId) throw new AppError('conflict', message);
}

export function listDepartments() {
  return getDb().department.findMany({
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    include: { _count: { select: { users: { where: { role: 'student' } } } } },
  });
}

export function listCohorts() {
  return getDb().cohort.findMany({
    orderBy: [{ isActive: 'desc' }, { label: 'desc' }],
    include: { _count: { select: { users: true } } },
  });
}

export async function createDepartment(actor: SuperAdmin, input: { name: string }, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    await assertNameFree(
      () =>
        tx.department.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' } } }),
      undefined,
      '已經有同名的系所，請換一個名稱。',
    );
    const created = await tx.department.create({ data: { name: input.name } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'department.create',
      targetType: 'department',
      targetId: created.id,
      after: { name: created.name, isActive: created.isActive },
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateDepartment(
  actor: SuperAdmin,
  id: string,
  patch: DepartmentUpdate,
  ctx: Ctx,
) {
  requireUuid(id, '找不到這個系所，請重新整理頁面。');
  return getDb().$transaction(async (tx) => {
    const before = await tx.department.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', '找不到這個系所，請重新整理頁面。');
    if (patch.name !== undefined) {
      await assertNameFree(
        () =>
          tx.department.findFirst({ where: { name: { equals: patch.name, mode: 'insensitive' } } }),
        id,
        '已經有同名的系所，請換一個名稱。',
      );
    }
    if (patch.studentIdCode) {
      await assertNameFree(
        () => tx.department.findFirst({ where: { studentIdCode: patch.studentIdCode } }),
        id,
        '這個學號系所代碼已經給了別的系所，請換一個。',
      );
    }
    const after = await tx.department.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'department.update',
      targetType: 'department',
      targetId: id,
      before: {
        name: before.name,
        isActive: before.isActive,
        allowPositionEdit: before.allowPositionEdit,
        studentIdCode: before.studentIdCode,
      },
      after: {
        name: after.name,
        isActive: after.isActive,
        allowPositionEdit: after.allowPositionEdit,
        studentIdCode: after.studentIdCode,
      },
      ip: ctx.ip,
    });
    return after;
  });
}

export async function createCohort(actor: SuperAdmin, input: { label: string }, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    await assertNameFree(
      () => tx.cohort.findFirst({ where: { label: { equals: input.label, mode: 'insensitive' } } }),
      undefined,
      '已經有同名的畢業屆別，請換一個名稱。',
    );
    const created = await tx.cohort.create({ data: { label: input.label } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'cohort.create',
      targetType: 'cohort',
      targetId: created.id,
      after: { label: created.label, isActive: created.isActive },
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateCohort(actor: SuperAdmin, id: string, patch: CohortUpdate, ctx: Ctx) {
  requireUuid(id, '找不到這個畢業屆別，請重新整理頁面。');
  return getDb().$transaction(async (tx) => {
    const before = await tx.cohort.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', '找不到這個畢業屆別，請重新整理頁面。');
    if (patch.label !== undefined) {
      await assertNameFree(
        () =>
          tx.cohort.findFirst({ where: { label: { equals: patch.label, mode: 'insensitive' } } }),
        id,
        '已經有同名的畢業屆別，請換一個名稱。',
      );
    }
    if (patch.studentIdCode) {
      await assertNameFree(
        () => tx.cohort.findFirst({ where: { studentIdCode: patch.studentIdCode } }),
        id,
        '這個學號入學年度代碼已經給了別的畢業屆別，請換一個。',
      );
    }
    const after = await tx.cohort.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'cohort.update',
      targetType: 'cohort',
      targetId: id,
      before: {
        label: before.label,
        isActive: before.isActive,
        studentIdCode: before.studentIdCode,
      },
      after: { label: after.label, isActive: after.isActive, studentIdCode: after.studentIdCode },
      ip: ctx.ip,
    });
    return after;
  });
}
