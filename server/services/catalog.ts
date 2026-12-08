import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import type { Actor } from '@/server/auth/actor';
import type { CategoryUpdate, QuestionTypeUpdate } from '@/shared/schemas/library';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };

const NO_TYPE = '找不到這個題型，請重新整理頁面。';
const NO_CATEGORY = '找不到這個職位類別，請重新整理頁面。';

// ---------- 題型清單（JOB-08） ----------

export function listQuestionTypes() {
  return getDb().questionType.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}

const typeView = (t: {
  name: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
}) => ({
  name: t.name,
  description: t.description,
  isActive: t.isActive,
  sortOrder: t.sortOrder,
});

export async function createQuestionType(
  actor: SuperAdmin,
  input: { name: string; description?: string },
  ctx: Ctx,
) {
  return getDb().$transaction(async (tx) => {
    const dup = await tx.questionType.findFirst({
      where: { name: { equals: input.name, mode: 'insensitive' } },
    });
    if (dup) throw new AppError('conflict', '已經有同名的題型，請換一個名稱。');
    const last = await tx.questionType.aggregate({ _max: { sortOrder: true } });
    const created = await tx.questionType.create({
      data: {
        name: input.name,
        description: input.description || null,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'question_type.create',
      targetType: 'question_type',
      targetId: created.id,
      after: typeView(created),
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateQuestionType(
  actor: SuperAdmin,
  id: string,
  patch: QuestionTypeUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NO_TYPE);
  return getDb().$transaction(async (tx) => {
    const before = await tx.questionType.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_TYPE);
    if (patch.name !== undefined) {
      const dup = await tx.questionType.findFirst({
        where: { name: { equals: patch.name, mode: 'insensitive' }, id: { not: id } },
      });
      if (dup) throw new AppError('conflict', '已經有同名的題型，請換一個名稱。');
    }
    const after = await tx.questionType.update({
      where: { id },
      data: {
        name: patch.name,
        description: patch.description === undefined ? undefined : patch.description || null,
        isActive: patch.isActive,
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'question_type.update',
      targetType: 'question_type',
      targetId: id,
      before: typeView(before),
      after: typeView(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/** 依傳入的順序重排題型；清單在別處被改過（新增了題型）就請使用者重新整理。 */
export async function reorderQuestionTypes(actor: SuperAdmin, ids: string[], ctx: Ctx) {
  await getDb().$transaction(async (tx) => {
    const all = await tx.questionType.findMany({ select: { id: true, sortOrder: true } });
    const known = new Set(all.map((t) => t.id));
    if (
      ids.length !== known.size ||
      new Set(ids).size !== ids.length ||
      !ids.every((i) => known.has(i))
    ) {
      throw new AppError('conflict', '題型清單剛被其他人修改，請重新整理頁面後再調整順序。');
    }
    const before = all.toSorted((a, b) => a.sortOrder - b.sortOrder).map((t) => t.id);
    for (const [index, id] of ids.entries()) {
      await tx.questionType.update({ where: { id }, data: { sortOrder: index } });
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'question_type.reorder',
      targetType: 'question_type',
      before: { order: before },
      after: { order: ids },
      ip: ctx.ip,
    });
  });
}

// ---------- 職位類別（JOB-01） ----------

export async function listCategories() {
  const db = getDb();
  const [categories, active] = await Promise.all([
    db.positionCategory.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { positions: true } } },
    }),
    db.position.groupBy({ by: ['categoryId'], where: { status: 'active' }, _count: true }),
  ]);
  const activeBy = new Map(active.map((a) => [a.categoryId, a._count]));
  return categories.map((c) => ({
    id: c.id,
    name: c.name,
    isActive: c.isActive,
    positionCount: c._count.positions,
    activePositionCount: activeBy.get(c.id) ?? 0,
  }));
}

export async function createCategory(actor: SuperAdmin, input: { name: string }, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const dup = await tx.positionCategory.findFirst({
      where: { name: { equals: input.name, mode: 'insensitive' } },
    });
    if (dup) throw new AppError('conflict', '已經有同名的職位類別，請換一個名稱。');
    const created = await tx.positionCategory.create({ data: { name: input.name } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.create',
      targetType: 'position_category',
      targetId: created.id,
      after: { name: created.name, isActive: created.isActive },
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateCategory(
  actor: SuperAdmin,
  id: string,
  patch: CategoryUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NO_CATEGORY);
  return getDb().$transaction(async (tx) => {
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    if (patch.name !== undefined) {
      const dup = await tx.positionCategory.findFirst({
        where: { name: { equals: patch.name, mode: 'insensitive' }, id: { not: id } },
      });
      if (dup) throw new AppError('conflict', '已經有同名的職位類別，請換一個名稱。');
    }
    const after = await tx.positionCategory.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.update',
      targetType: 'position_category',
      targetId: id,
      before: { name: before.name, isActive: before.isActive },
      after: { name: after.name, isActive: after.isActive },
      ip: ctx.ip,
    });
    return after;
  });
}
