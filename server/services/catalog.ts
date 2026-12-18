import { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { LIBRARY_LOCK, lockKey } from '@/server/services/locks';
import { fallbackShortage, questionNeed, type Shortage } from '@/server/services/fallback-check';
import {
  activePositionsInCategory,
  activePositionsUsingType,
  fixedFitProblem,
} from '@/server/services/positions';
import type { Actor } from '@/server/auth/actor';
import {
  contentFromRow,
  effectiveTypeRatio,
  parseMustAsk,
  parseTypeRatio,
  ratioFromInput,
  type TypeRatio,
} from '@/shared/positions/content';
import { assertSetSelectable } from '@/server/services/scoring-sets';
import type {
  CategoryRatioUpdate,
  CategoryScoringUpdate,
  CategoryUpdate,
  QuestionTypeUpdate,
} from '@/shared/schemas/library';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Tx = Prisma.TransactionClient;

/** 仍被上架中的職位使用就不能停用；列出這些職位，管理員才知道要先改哪裡。 */
function inUse(what: string, positions: { id: string; name: string }[]) {
  return new AppError(
    'conflict',
    `${what}還有上架中的職位在使用，不能停用：${positions.map((p) => `「${p.name}」`).join('、')}。請先停用或修改這些職位。`,
    { kind: 'in_use', positions },
  );
}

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
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.questionType.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_TYPE);
    if (patch.isActive === false && before.isActive) {
      const using = await activePositionsUsingType(tx, id);
      if (using.length > 0) throw inUse(`題型「${before.name}」`, using);
      // 沿用類別的新職位預設會用到類別比例；題型停用後這些職位存檔或上架才失敗，而且只有超級管理員能修。
      const categories = await tx.$queryRaw<{ name: string }[]>`
        SELECT name FROM position_categories
        WHERE jsonb_exists(default_type_ratio, ${id}) ORDER BY name`;
      if (categories.length > 0) {
        throw new AppError(
          'conflict',
          `題型「${before.name}」還在${categories.map((c) => `「${c.name}」`).join('、')}的預設題型比例裡，不能停用。請先到職位庫，在這些類別的整類設定修改預設比例。`,
          { kind: 'in_category_ratio', categories: categories.map((c) => c.name) },
        );
      }
      // 類別必問題用到這個題型時也不能停用：停用後這個類別的職位都分不到這個題型，存檔與上架都會失敗。
      const askedBy = await tx.$queryRaw<{ name: string }[]>`
        SELECT name FROM position_categories
        WHERE jsonb_path_exists(must_ask, '$[*] ? (@.questionTypeId == $id)', jsonb_build_object('id', ${id}::text))
        ORDER BY name`;
      if (askedBy.length > 0) {
        throw new AppError(
          'conflict',
          `題型「${before.name}」還是${askedBy.map((c) => `「${c.name}」`).join('、')}類別必問題的題型，不能停用。請先到職位庫，在這些類別的整類設定修改必問題。`,
          { kind: 'in_category_must_ask', categories: askedBy.map((c) => c.name) },
        );
      }
    }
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

/**
 * 類別清單與各類別的職位數。scope 是職位的範圍條件：系所管理員只數得到自己能維護的職位，
 * 不會從數字看出其他系所有多少職位。
 */
export async function listCategories(scope: Prisma.PositionWhereInput = {}) {
  const db = getDb();
  const [categories, active] = await Promise.all([
    db.positionCategory.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { positions: { where: scope } } } },
    }),
    db.position.groupBy({
      by: ['categoryId'],
      where: { AND: [scope, { status: 'active' }] },
      _count: true,
    }),
  ]);
  const activeBy = new Map(active.map((a) => [a.categoryId, a._count]));
  return categories.map((c) => ({
    id: c.id,
    name: c.name,
    isActive: c.isActive,
    defaultTypeRatio: parseTypeRatio(c.defaultTypeRatio),
    featuredPerInterview: c.featuredPerInterview,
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
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    if (patch.isActive === false && before.isActive) {
      const using = await activePositionsInCategory(tx, id);
      if (using.length > 0) throw inUse(`職位類別「${before.name}」`, using);
    }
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

/**
 * 類別的評分設定：沿用這個類別的職位下一場面試就用這套（已經開始的面試不受影響）。
 * null 代表沿用全站預設。只能選啟用中的那套。
 */
export async function setCategoryScoringSet(
  actor: SuperAdmin,
  id: string,
  input: CategoryScoringUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NO_CATEGORY);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    if (input.scoringSetId !== null) {
      await assertSetSelectable(
        tx,
        input.scoringSetId,
        () => '你選的評分設定不存在或已經停用，請重新選擇。',
      );
    }
    await tx.positionCategory.update({
      where: { id },
      data: { scoringSetId: input.scoringSetId },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.update',
      targetType: 'position_category',
      targetId: id,
      before: { scoringSetId: before.scoringSetId },
      after: { scoringSetId: input.scoringSetId },
      ip: ctx.ip,
    });
    return { id, scoringSetId: input.scoringSetId };
  });
}

// ---------- 類別的預設題型比例 ----------

export type InheritingPosition = {
  id: string;
  name: string;
  status: 'active' | 'disabled';
  questionCount: number;
};

/** 目前版本沿用這個類別比例的職位。 */
async function inheritingPositions(tx: Tx, categoryId: string): Promise<InheritingPosition[]> {
  const rows = await tx.position.findMany({
    where: { categoryId, currentVersion: { typeRatio: { equals: Prisma.DbNull } } },
    include: { currentVersion: true },
  });
  return rows
    .map((p) => ({
      id: p.id,
      name: p.currentVersion!.name,
      status: p.status,
      questionCount: p.currentVersion!.questionCount,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

/** 類別頁的整類設定：類別、題型清單、沿用中的職位、各題型的備用題數量與啟用中的精選題數量。 */
export async function getCategorySettings(id: string) {
  requireUuid(id, NO_CATEGORY);
  const db = getDb();
  const category = await db.positionCategory.findUnique({ where: { id } });
  if (!category) throw new AppError('not_found', NO_CATEGORY);
  const [types, positions, counts, featuredActive] = await Promise.all([
    listQuestionTypes(),
    inheritingPositions(db, id),
    db.fallbackQuestion.groupBy({
      by: ['questionTypeId'],
      where: { categoryId: id, isActive: true },
      _count: true,
    }),
    db.featuredQuestion.count({ where: { categoryId: id, isActive: true } }),
  ]);
  return {
    category: {
      id: category.id,
      name: category.name,
      isActive: category.isActive,
      defaultTypeRatio: parseTypeRatio(category.defaultTypeRatio),
      featuredPerInterview: category.featuredPerInterview,
      featuredActive,
      mustAsk: parseMustAsk(category.mustAsk),
      scoringSetId: category.scoringSetId,
    },
    types: types.map((t) => ({ id: t.id, name: t.name, isActive: t.isActive })),
    positions,
    fallbackCounts: Object.fromEntries(counts.map((c) => [c.questionTypeId, c._count])),
  };
}

export type RatioShortage = { id: string; name: string; shortages: Shortage[] };

/**
 * 設定類別的預設題型比例。沿用中的職位下一場面試就用新比例，所以先檢查上架中的那些備用題夠不夠；
 * 不夠時列出職位，管理員確認（confirmShortage）後才儲存。停用中的職位上架時才檢查。
 */
export async function setCategoryRatio(
  actor: SuperAdmin,
  id: string,
  input: CategoryRatioUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NO_CATEGORY);
  const ratio = ratioFromInput(input.typeRatio);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    await assertTypesActive(tx, ratio);

    // 沿用中的職位改用新比例之後的樣子。
    const inherited = effectiveTypeRatio(
      { typeRatio: null },
      { name: before.name, defaultTypeRatio: ratio },
    );
    // 必問題（類別＋職位）與精選題要放得下：沿用中的職位不論上架或停用都檢查，
    // 否則之後這些職位存檔、上架才失敗，而類別必問題只有超級管理員能改。
    const categoryMustAsk = parseMustAsk(before.mustAsk);
    const overflow: { id: string; name: string; status: string; problem: string }[] = [];
    for (const p of await tx.position.findMany({
      where: { categoryId: id, currentVersion: { typeRatio: { equals: Prisma.DbNull } } },
      include: { currentVersion: true },
    })) {
      const content = contentFromRow(p.currentVersion!);
      const problem = await fixedFitProblem(tx, content, inherited, before, categoryMustAsk);
      if (problem) overflow.push({ id: p.id, name: content.name, status: p.status, problem });
    }
    if (overflow.length > 0) {
      overflow.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
      throw new AppError(
        'conflict',
        `改成這個比例後，${overflow.map((p) => `「${p.name}」`).join('、')}放不下必問題或精選題：${overflow[0]!.problem}`,
        { kind: 'must_ask_overflow', positions: overflow },
      );
    }

    const short: RatioShortage[] = [];
    for (const p of await inheritingPositions(tx, id)) {
      if (p.status !== 'active') continue;
      const need = await questionNeed(tx, {
        questionCount: p.questionCount,
        typeRatio: inherited,
      });
      const shortages = await fallbackShortage(tx, { categoryId: id, need });
      if (shortages.length > 0) short.push({ id: p.id, name: p.name, shortages });
    }
    if (short.length > 0 && !input.confirmShortage) {
      throw new AppError(
        'conflict',
        `改成這個比例後，${short.map((p) => `「${p.name}」`).join('、')}的備用題會不夠。確認後仍可儲存，但 AI 出題失敗時這些職位的面試會開不成。`,
        { kind: 'ratio_shortage', positions: short },
      );
    }

    const after = await tx.positionCategory.update({
      where: { id },
      data: { defaultTypeRatio: ratio },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.update',
      targetType: 'position_category',
      targetId: id,
      before: { defaultTypeRatio: parseTypeRatio(before.defaultTypeRatio) },
      after: {
        defaultTypeRatio: ratio,
        ...(short.length > 0 ? { confirmedShortage: short.map((p) => p.name) } : {}),
      },
      ip: ctx.ip,
    });
    return { id: after.id, defaultTypeRatio: ratio };
  });
}

async function assertTypesActive(tx: Tx, ratio: TypeRatio) {
  const ids = Object.keys(ratio);
  const types = await tx.questionType.findMany({ where: { id: { in: ids } } });
  if (types.length !== ids.length) {
    throw new AppError('validation_error', '你選的題型不存在，請重新整理頁面後再選擇。');
  }
  const inactive = types.filter((t) => !t.isActive).map((t) => `「${t.name}」`);
  if (inactive.length > 0) {
    throw new AppError(
      'validation_error',
      `題型${inactive.join('、')}已經停用，不能用在預設比例。請改選其他題型。`,
    );
  }
}
