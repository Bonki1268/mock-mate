import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { assertLibraryAccess, type LibraryActor } from '@/server/services/library-access';
import { LIBRARY_LOCK, lockKey } from '@/server/services/locks';
import {
  fallbackCounts,
  fallbackShortage,
  questionNeed,
  questionTypeOrder,
  type Shortage,
} from '@/server/services/fallback-check';
import { fallbackEditScope, positionScope } from '@/server/repos/scope';
import type { QuestionTypeId } from '@/shared/ids';
import { allocateQuestions } from '@/shared/positions/allocation';
import { contentFromRow, effectiveTypeRatio, ratioEntries } from '@/shared/positions/content';
import type { FallbackCreate, FallbackListQuery, FallbackUpdate } from '@/shared/schemas/library';

type Ctx = { ip: string };
type Tx = Prisma.TransactionClient;

const NOT_FOUND = '找不到這個備用題，請重新整理頁面。';

const include = { category: true, questionType: true } satisfies Prisma.FallbackQuestionInclude;
type Row = Prisma.FallbackQuestionGetPayload<{ include: typeof include }>;

function view(actor: LibraryActor, q: Row, ownerName: string | null) {
  return {
    id: q.id,
    content: q.content,
    difficulty: q.difficulty,
    isActive: q.isActive,
    categoryId: q.categoryId,
    categoryName: q.category.name,
    questionTypeId: q.questionTypeId,
    questionTypeName: q.questionType.name,
    ownerDepartmentId: q.ownerDepartmentId,
    ownerDepartmentName: ownerName,
    /** 系所管理員只能改自己系所建立的備用題；其餘列只能看。 */
    editable: actor.role === 'super_admin' || q.ownerDepartmentId === actor.departmentId,
    updatedAt: q.updatedAt,
  };
}

export async function listFallback(actor: LibraryActor, query: FallbackListQuery) {
  await assertLibraryAccess(actor);
  const where: Prisma.FallbackQuestionWhereInput = {
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.questionTypeId ? { questionTypeId: query.questionTypeId } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.status ? { isActive: query.status === 'active' } : {}),
  };
  const db = getDb();
  const [rows, total, departments] = await Promise.all([
    db.fallbackQuestion.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.fallbackQuestion.count({ where }),
    db.department.findMany({ select: { id: true, name: true } }),
  ]);
  const dept = new Map(departments.map((d) => [d.id, d.name]));
  // 同類別已有一字不差的精選題：畫面顯示「已在精選」，不再給「加入精選」。
  const featured =
    rows.length === 0
      ? []
      : await db.featuredQuestion.findMany({
          where: { OR: rows.map((q) => ({ categoryId: q.categoryId, content: q.content })) },
          select: { categoryId: true, content: true },
        });
  const inFeatured = new Set(featured.map((f) => `${f.categoryId}\n${f.content}`));
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((q) => ({
      ...view(actor, q, q.ownerDepartmentId ? (dept.get(q.ownerDepartmentId) ?? null) : null),
      inFeatured: inFeatured.has(`${q.categoryId}\n${q.content}`),
    })),
  };
}

/** 新放進題庫的題目：類別與題型都要是啟用中（備用題與精選題共用）。 */
export async function assertUsable(tx: Tx, categoryId: string, typeId: string) {
  const category = await tx.positionCategory.findUnique({ where: { id: categoryId } });
  const type = await tx.questionType.findUnique({ where: { id: typeId } });
  if (!category?.isActive) {
    throw new AppError('validation_error', '你選的職位類別不存在或已經停用，請重新選擇。');
  }
  if (!type?.isActive) {
    throw new AppError('validation_error', '你選的題型不存在或已經停用，請重新選擇。');
  }
}

const audited = (q: {
  categoryId: string;
  questionTypeId: string;
  difficulty: string;
  content: string;
  isActive: boolean;
}) => ({
  categoryId: q.categoryId,
  questionTypeId: q.questionTypeId,
  difficulty: q.difficulty,
  content: q.content,
  isActive: q.isActive,
});

/** 備用題可以在任何啟用中的類別新增；系所管理員建立的題目記下建立系所。 */
export async function createFallback(actor: LibraryActor, input: FallbackCreate, ctx: Ctx) {
  await assertLibraryAccess(actor);
  return getDb().$transaction(async (tx) => {
    await assertUsable(tx, input.categoryId, input.questionTypeId);
    const ownerDepartmentId = actor.role === 'dept_admin' ? actor.departmentId : null;
    const created = await tx.fallbackQuestion.create({
      data: {
        categoryId: input.categoryId,
        questionTypeId: input.questionTypeId,
        difficulty: input.difficulty,
        content: input.content,
        ownerDepartmentId,
        createdBy: actor.userId,
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'fallback.create',
      targetType: 'fallback_question',
      targetId: created.id,
      departmentId: ownerDepartmentId ?? undefined,
      after: audited(created),
      ip: ctx.ip,
    });
    return created;
  });
}

export type AffectedPosition = { id: string; name: string; need: number; have: number };

/**
 * 少一題這個類別與題型的備用題，哪些上架中的職位會不夠（或原本就不夠、更不夠）。
 * 備用題「是否足夠」只看數量，所以不管是停用、改題型或改類別，影響都一樣。
 */
async function positionsAffectedByRemoval(
  tx: Tx,
  categoryId: string,
  typeId: string,
): Promise<AffectedPosition[]> {
  const positions = await tx.position.findMany({
    where: { categoryId, status: 'active' },
    include: { currentVersion: true, category: true },
  });
  const order = await questionTypeOrder(tx);
  const counts = await fallbackCounts(tx, categoryId);
  const have = counts.get(typeId as QuestionTypeId) ?? 0;
  const affected: AffectedPosition[] = [];
  for (const p of positions) {
    if (!p.currentVersion) continue;
    const content = contentFromRow(p.currentVersion);
    const need =
      allocateQuestions(
        content.questionCount,
        ratioEntries(effectiveTypeRatio(content, p.category)),
        order,
      ).get(typeId as QuestionTypeId) ?? 0;
    if (need > 0 && have - 1 < need) affected.push({ id: p.id, name: content.name, need, have });
  }
  return affected.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

async function findEditable(tx: Tx, actor: LibraryActor, id: string): Promise<Row> {
  requireUuid(id, NOT_FOUND);
  const row = await tx.fallbackQuestion.findFirst({
    where: { AND: [fallbackEditScope(actor), { id }] },
    include,
  });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

/** 停用前先看會影響哪些上架中的職位（對話框顯示用）；系所管理員只看得到本系職位的名稱。 */
export async function fallbackImpact(actor: LibraryActor, id: string) {
  await assertLibraryAccess(actor);
  return getDb().$transaction(async (tx) => {
    const row = await findEditable(tx, actor, id);
    if (!row.isActive) return { affected: [], hiddenCount: 0 };
    return visibleAffected(
      tx,
      actor,
      await positionsAffectedByRemoval(tx, row.categoryId, row.questionTypeId),
    );
  });
}

/** 系所管理員看不到別系職位的名稱，只告訴他還有幾個。 */
async function visibleAffected(tx: Tx, actor: LibraryActor, affected: AffectedPosition[]) {
  if (actor.role === 'super_admin') return { affected, hiddenCount: 0 };
  const visible = new Set(
    (
      await tx.position.findMany({
        where: { AND: [positionScope(actor), { id: { in: affected.map((a) => a.id) } }] },
        select: { id: true },
      })
    ).map((p) => p.id),
  );
  return {
    affected: affected.filter((a) => visible.has(a.id)),
    hiddenCount: affected.filter((a) => !visible.has(a.id)).length,
  };
}

export async function updateFallback(
  actor: LibraryActor,
  id: string,
  patch: FallbackUpdate,
  ctx: Ctx,
) {
  await assertLibraryAccess(actor);
  const { confirmShortage, ...changes } = patch;
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const before = await findEditable(tx, actor, id);
    const next = {
      categoryId: changes.categoryId ?? before.categoryId,
      questionTypeId: changes.questionTypeId ?? before.questionTypeId,
      isActive: changes.isActive ?? before.isActive,
    };
    const moved =
      next.categoryId !== before.categoryId || next.questionTypeId !== before.questionTypeId;
    // 新放進去的類別與題型、重新啟用時都要是啟用中；只改內容或難度時不檢查，舊資料照常可以編輯。
    if (moved || (next.isActive && !before.isActive)) {
      await assertUsable(tx, next.categoryId, next.questionTypeId);
    }
    // 這題原本算在備用題數量裡，停用或搬走就等於少一題。
    const removes = before.isActive && (!next.isActive || moved);
    if (removes) {
      const affected = await positionsAffectedByRemoval(
        tx,
        before.categoryId,
        before.questionTypeId,
      );
      if (affected.length > 0) {
        const shown = await visibleAffected(tx, actor, affected);
        const names = shown.affected.map((a) => `「${a.name}」`).join('、');
        const hidden =
          shown.hiddenCount > 0 ? `${names ? '，以及' : ''}其他 ${shown.hiddenCount} 個職位` : '';
        if (actor.role === 'dept_admin') {
          throw new AppError(
            'conflict',
            `這題是上架中職位需要的備用題，不能停用或移動：${names}${hidden}。請聯絡超級管理員處理。`,
            { kind: 'fallback_impact', ...shown },
          );
        }
        if (!confirmShortage) {
          throw new AppError(
            'conflict',
            `停用後，這些上架中的職位備用題會不足：${names}。確認要停用請再按一次確認。`,
            { kind: 'fallback_impact', ...shown },
          );
        }
      }
    }
    const after = await tx.fallbackQuestion.update({
      where: { id },
      data: {
        categoryId: changes.categoryId,
        questionTypeId: changes.questionTypeId,
        difficulty: changes.difficulty,
        content: changes.content,
        isActive: changes.isActive,
      },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'fallback.update',
      targetType: 'fallback_question',
      targetId: id,
      departmentId: before.ownerDepartmentId ?? undefined,
      before: audited(before),
      after: audited(after),
      ip: ctx.ip,
    });
    return after;
  });
}

// ---------- 缺題提醒（ADM-03） ----------

export type ShortageReport = {
  categoryId: string;
  categoryName: string;
  positions: { id: string; name: string; shortages: Shortage[] }[];
};

/** 有上架職位的類別缺備用題時顯示提醒；系所管理員只看得到本系的職位。 */
export async function listShortageReports(actor: LibraryActor): Promise<ShortageReport[]> {
  await assertLibraryAccess(actor);
  const db = getDb();
  const positions = await db.position.findMany({
    where: { AND: [positionScope(actor), { status: 'active' }] },
    include: { currentVersion: true, category: true },
  });
  const reports = new Map<string, ShortageReport>();
  for (const p of positions) {
    if (!p.currentVersion) continue;
    const content = contentFromRow(p.currentVersion);
    const shortages = await fallbackShortage(db, {
      categoryId: p.categoryId,
      need: await questionNeed(db, {
        questionCount: content.questionCount,
        typeRatio: effectiveTypeRatio(content, p.category),
      }),
    });
    if (shortages.length === 0) continue;
    const report = reports.get(p.categoryId) ?? {
      categoryId: p.categoryId,
      categoryName: p.category.name,
      positions: [],
    };
    report.positions.push({ id: p.id, name: content.name, shortages });
    reports.set(p.categoryId, report);
  }
  return [...reports.values()].sort((a, b) =>
    a.categoryName.localeCompare(b.categoryName, 'zh-Hant'),
  );
}
