import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import type { Actor } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { assertUsable } from '@/server/services/fallback';
import { currentBannedTopics } from '@/server/services/global-rules';
import { assertLibraryAccess, type LibraryActor } from '@/server/services/library-access';
import { LIBRARY_LOCK, lockKey } from '@/server/services/locks';
import { featuredEditScope } from '@/server/repos/scope';
import { forbiddenProblem } from '@/shared/positions/fixed-questions';
import { parseMustAsk } from '@/shared/positions/content';
import type {
  CategoryFeaturedUpdate,
  FeaturedCreate,
  FeaturedListQuery,
  FeaturedUpdate,
} from '@/shared/schemas/library';

type Ctx = { ip: string };
type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Tx = Prisma.TransactionClient;

const NOT_FOUND = '找不到這題精選題，請重新整理頁面。';
const NO_CATEGORY = '找不到這個職位類別，請重新整理頁面。';
const NO_FALLBACK = '找不到這個備用題，請重新整理頁面。';

const include = { category: true, questionType: true } satisfies Prisma.FeaturedQuestionInclude;
type Row = Prisma.FeaturedQuestionGetPayload<{ include: typeof include }>;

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
    ownerDepartmentName: ownerName,
    /** 系所管理員只能改自己系所建立的精選題；其餘列只能看。 */
    editable: actor.role === 'super_admin' || q.ownerDepartmentId === actor.departmentId,
  };
}

export async function listFeatured(actor: LibraryActor, query: FeaturedListQuery) {
  await assertLibraryAccess(actor);
  const where: Prisma.FeaturedQuestionWhereInput = {
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.questionTypeId ? { questionTypeId: query.questionTypeId } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.status ? { isActive: query.status === 'active' } : {}),
  };
  const db = getDb();
  const [rows, total, departments] = await Promise.all([
    db.featuredQuestion.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.featuredQuestion.count({ where }),
    db.department.findMany({ select: { id: true, name: true } }),
  ]);
  const dept = new Map(departments.map((d) => [d.id, d.name]));
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((q) =>
      view(actor, q, q.ownerDepartmentId ? (dept.get(q.ownerDepartmentId) ?? null) : null),
    ),
  };
}

/** 各類別每場抽幾題，與目前啟用的精選題數量（精選題庫頁頂端的設定表）。 */
export async function featuredByCategory() {
  const db = getDb();
  const [categories, counts] = await Promise.all([
    db.positionCategory.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, featuredPerInterview: true },
    }),
    db.featuredQuestion.groupBy({ by: ['categoryId'], where: { isActive: true }, _count: true }),
  ]);
  const active = new Map(counts.map((c) => [c.categoryId, c._count]));
  return categories.map((c) => ({ ...c, activeCount: active.get(c.id) ?? 0 }));
}

async function assertNotForbidden(tx: Tx, content: string) {
  const problem = forbiddenProblem('精選題', [content], await currentBannedTopics(tx));
  if (problem) throw new AppError('validation_error', problem);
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

/** 精選題可以在任何啟用中的類別新增；系所管理員建立的題目記下建立系所。 */
export async function createFeatured(actor: LibraryActor, input: FeaturedCreate, ctx: Ctx) {
  await assertLibraryAccess(actor);
  return getDb().$transaction(async (tx) => {
    await assertUsable(tx, input.categoryId, input.questionTypeId);
    await assertNotForbidden(tx, input.content);
    const ownerDepartmentId = actor.role === 'dept_admin' ? actor.departmentId : null;
    const created = await tx.featuredQuestion.create({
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
      action: 'featured.create',
      targetType: 'featured_question',
      targetId: created.id,
      departmentId: ownerDepartmentId ?? undefined,
      after: audited(created),
      ip: ctx.ip,
    });
    return created;
  });
}

/** 精選題不影響職位能不能上架（抽不到就少抽、由 AI 補），所以停用與搬移不需要檢查職位。 */
/**
 * 把一題備用題複製成精選題（類別、題型、難度、內容照抄）。走 createFeatured，
 * 所以權限、類別與題型要啟用、禁問比對都和手動新增一樣；同類別已有一字不差的精選題就不再加。
 */
export async function addFallbackToFeatured(actor: LibraryActor, fallbackId: string, ctx: Ctx) {
  await assertLibraryAccess(actor);
  requireUuid(fallbackId, NO_FALLBACK);
  const db = getDb();
  const source = await db.fallbackQuestion.findUnique({ where: { id: fallbackId } });
  if (!source) throw new AppError('not_found', NO_FALLBACK);
  const existing = await db.featuredQuestion.findFirst({
    where: { categoryId: source.categoryId, content: source.content },
  });
  if (existing) throw new AppError('conflict', '這題已經在精選題庫裡了。');
  return createFeatured(
    actor,
    {
      categoryId: source.categoryId,
      questionTypeId: source.questionTypeId,
      difficulty: source.difficulty,
      content: source.content,
    },
    ctx,
  );
}

export async function updateFeatured(
  actor: LibraryActor,
  id: string,
  patch: FeaturedUpdate,
  ctx: Ctx,
) {
  await assertLibraryAccess(actor);
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const before = await tx.featuredQuestion.findFirst({
      where: { AND: [featuredEditScope(actor), { id }] },
    });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    const next = {
      categoryId: patch.categoryId ?? before.categoryId,
      questionTypeId: patch.questionTypeId ?? before.questionTypeId,
      isActive: patch.isActive ?? before.isActive,
    };
    const moved =
      next.categoryId !== before.categoryId || next.questionTypeId !== before.questionTypeId;
    if (moved || (next.isActive && !before.isActive)) {
      await assertUsable(tx, next.categoryId, next.questionTypeId);
    }
    if (patch.content !== undefined || (next.isActive && !before.isActive)) {
      await assertNotForbidden(tx, patch.content ?? before.content);
    }
    const after = await tx.featuredQuestion.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'featured.update',
      targetType: 'featured_question',
      targetId: id,
      departmentId: before.ownerDepartmentId ?? undefined,
      before: audited(before),
      after: audited(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/**
 * 類別每場抽幾題精選題。沿用類別設定的職位下一場就用新的題數，
 * 所以先確認那些職位的「類別必問＋職位必問＋精選」仍放得進題數，放不進就列出職位、不儲存。
 */
export async function setCategoryFeaturedCount(
  actor: SuperAdmin,
  id: string,
  input: CategoryFeaturedUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NO_CATEGORY);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    const inheriting = await tx.position.findMany({
      where: { categoryId: id, currentVersion: { featuredPerInterview: null } },
      select: { currentVersion: { select: { name: true, questionCount: true, mustAsk: true } } },
    });
    const categoryMustAsk = parseMustAsk(before.mustAsk).length;
    const tooMany = inheriting
      .map((p) => p.currentVersion!)
      .filter(
        (v) =>
          categoryMustAsk + parseMustAsk(v.mustAsk).length + input.featuredPerInterview >
          v.questionCount,
      )
      .map((v) => `「${v.name}」`)
      .sort();
    if (tooMany.length > 0) {
      throw new AppError(
        'validation_error',
        `每場抽 ${input.featuredPerInterview} 題的話，${tooMany.join('、')}的必問題加精選題會超過題數。請先調整這些職位的必問題或改成自訂精選題數。`,
      );
    }
    const after = await tx.positionCategory.update({
      where: { id },
      data: { featuredPerInterview: input.featuredPerInterview },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.update',
      targetType: 'position_category',
      targetId: id,
      before: { featuredPerInterview: before.featuredPerInterview },
      after: { featuredPerInterview: after.featuredPerInterview },
      ip: ctx.ip,
    });
    return { id, featuredPerInterview: after.featuredPerInterview };
  });
}
