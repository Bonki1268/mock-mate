import { Prisma, type PositionCategory } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { assertLibraryAccess, type LibraryActor } from '@/server/services/library-access';
import { LIBRARY_LOCK, lockKey } from '@/server/services/locks';
import {
  describeShortage,
  fallbackShortage,
  questionNeed,
  type Shortage,
} from '@/server/services/fallback-check';
import { currentBannedTopics } from '@/server/services/global-rules';
import { assertSetSelectable, scoringSetOptions } from '@/server/services/scoring-sets';
import { positionScope } from '@/server/repos/scope';
import { fixedQuestionProblem, forbiddenProblem } from '@/shared/positions/fixed-questions';
import {
  contentFromRow,
  effectiveFeaturedCount,
  effectiveTypeRatio,
  parseMustAsk,
  parseTypeRatio,
  storedFromInput,
  type MustAsk,
  type PositionContentInput,
  type StoredContent,
  type TypeRatio,
} from '@/shared/positions/content';
import type {
  PositionListQuery,
  PositionRestore,
  PositionSave,
  PositionStatusChange,
} from '@/shared/schemas/positions';

type Ctx = { ip: string };
type Tx = Prisma.TransactionClient;

const NOT_FOUND = '找不到這個職位，請重新整理頁面。';
export const STALE_POSITION = '這個職位剛被其他人修改，請重新整理頁面後再編輯。';

const withVersion = { currentVersion: true, category: true, departments: true } as const;
type PositionRow = Prisma.PositionGetPayload<{ include: typeof withVersion }>;

/** 職位查詢都從這裡開始：範圍條件一律套上 positionScope，不在範圍內的就是 404。 */
async function findScoped(tx: Tx, actor: LibraryActor, id: string): Promise<PositionRow> {
  requireUuid(id, NOT_FOUND);
  const row = await tx.position.findFirst({
    where: { AND: [positionScope(actor), { id }] },
    include: withVersion,
  });
  if (!row?.currentVersion) throw new AppError('not_found', NOT_FOUND);
  return row;
}

export async function listPositions(actor: LibraryActor, query: PositionListQuery) {
  await assertLibraryAccess(actor);
  const where: Prisma.PositionWhereInput = {
    AND: [
      positionScope(actor),
      query.categoryId ? { categoryId: query.categoryId } : {},
      query.status ? { status: query.status } : {},
      query.q ? { currentVersion: { name: { contains: query.q, mode: 'insensitive' } } } : {},
      query.departmentId
        ? {
            OR: [
              { allDepartments: true },
              { departments: { some: { departmentId: query.departmentId } } },
            ],
          }
        : {},
    ],
  };
  const db = getDb();
  const [rows, total, departments] = await Promise.all([
    db.position.findMany({
      where,
      include: withVersion,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.position.count({ where }),
    db.department.findMany({ select: { id: true, name: true } }),
  ]);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((p) => ({
      id: p.id,
      name: p.currentVersion?.name ?? '',
      status: p.status,
      categoryId: p.categoryId,
      categoryName: p.category.name,
      versionNo: p.currentVersion?.versionNo ?? 0,
      allDepartments: p.allDepartments,
      departmentNames: p.departments.map((d) => deptName.get(d.departmentId) ?? '').sort(),
      updatedAt: p.updatedAt,
    })),
  };
}

export type PositionDetail = Awaited<ReturnType<typeof getPosition>>;

export async function getPosition(actor: LibraryActor, id: string) {
  await assertLibraryAccess(actor);
  const row = await findScoped(getDb(), actor, id);
  const version = row.currentVersion!;
  return {
    id: row.id,
    status: row.status,
    categoryId: row.categoryId,
    currentVersionId: version.id,
    versionNo: version.versionNo,
    content: contentFromRow(version),
  };
}

export async function listPositionVersions(actor: LibraryActor, id: string) {
  await assertLibraryAccess(actor);
  const db = getDb();
  const position = await findScoped(db, actor, id);
  const rows = await db.positionVersion.findMany({
    where: { positionId: position.id },
    orderBy: { versionNo: 'desc' },
    take: 200,
  });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } },
    select: { id: true, email: true },
  });
  const email = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => ({
    id: r.id,
    versionNo: r.versionNo,
    isCurrent: r.id === position.currentVersionId,
    createdAt: r.createdAt,
    createdByEmail: email.get(r.createdBy) ?? null,
    content: contentFromRow(r),
  }));
}

// ---------- 寫入前的共同檢查 ----------

type Draft = { categoryId: string; content: StoredContent };

/**
 * 儲存、還原與上架共用：類別與題型都要是啟用中、適用系所都要存在；系所管理員只能設定本系。
 * 沿用類別比例的版本，類別要有預設比例。必問題與精選題要放得進題數，必問題不能碰到禁問主題。
 * 自訂的評分設定要是啟用中的。
 * 回傳這份內容實際用的題型比例與類別。
 * mode 不是 save 時訊息改成還原或上架的說法，因為使用者不是在改欄位。
 */
export async function assertDraftUsable(
  tx: Tx,
  actor: LibraryActor,
  draft: Draft,
  mode: 'save' | 'restore' | 'publish',
): Promise<{ typeRatio: TypeRatio; category: PositionCategory }> {
  const { content } = draft;
  const category = await tx.positionCategory.findUnique({ where: { id: draft.categoryId } });
  if (!category?.isActive) {
    throw new AppError(
      'validation_error',
      mode === 'save'
        ? '你選的職位類別不存在或已經停用，請重新選擇。'
        : `職位類別${category ? `「${category.name}」` : ''}已經停用，請先到職位類別啟用，或改選其他類別後再儲存。`,
    );
  }
  if (content.typeRatio === null && parseTypeRatio(category.defaultTypeRatio) === null) {
    throw new AppError(
      'validation_error',
      `「${category.name}」類別還沒設定預設題型比例，請改成自訂比例，或請超級管理員先到職位類別設定。`,
    );
  }
  const ratio = effectiveTypeRatio(content, category);
  const typeIds = Object.keys(ratio);
  const types = await tx.questionType.findMany({ where: { id: { in: typeIds } } });
  const inactive = types.filter((t) => !t.isActive).map((t) => `「${t.name}」`);
  if (types.length !== typeIds.length) {
    throw new AppError('validation_error', '你選的題型不存在，請重新整理頁面後再選擇。');
  }
  if (inactive.length > 0) {
    const names = inactive.join('、');
    throw new AppError(
      'validation_error',
      content.typeRatio === null
        ? `「${category.name}」類別的預設比例用到已經停用的題型${names}。請到職位類別調整預設比例，或改成自訂比例。`
        : mode === 'save'
          ? `題型${names}已經停用，不能用在新的版本。請改選其他題型。`
          : `這個內容用到已經停用的題型${names}，無法${mode === 'restore' ? '還原' : '上架'}。請先到題型清單啟用，或改選其他題型後儲存。`,
    );
  }
  if (!content.departments.all) {
    const found = await tx.department.count({ where: { id: { in: content.departments.ids } } });
    if (found !== content.departments.ids.length) {
      throw new AppError('validation_error', '你選的系所不存在，請重新整理頁面後再選擇。');
    }
  }
  if (actor.role === 'dept_admin') {
    const { all, ids } = content.departments;
    if (all || ids.length !== 1 || ids[0] !== actor.departmentId) {
      throw new AppError(
        'validation_error',
        mode === 'restore'
          ? '這個版本的適用系所不只有本系，系所管理員不能還原它。請聯絡超級管理員。'
          : '系所管理員只能把職位設定為適用本系。',
      );
    }
  }
  if (content.scoringSetId !== null) {
    await assertSetSelectable(tx, content.scoringSetId, (name) =>
      mode === 'save'
        ? '你選的評分設定不存在或已經停用，請重新選擇。'
        : `這個內容用的評分設定${name ? `「${name}」` : ''}已經停用，無法${mode === 'restore' ? '還原' : '上架'}。請先到評分設定啟用，或編輯職位改選其他評分設定後儲存。`,
    );
  }
  await assertFixedQuestionsUsable(tx, content, ratio, category, mode);
  return { typeRatio: ratio, category };
}

// 還原與上架時使用者不在編輯表單裡，要告訴他去哪裡改。
const FIXED_NEXT_STEP = {
  save: '請改寫後再儲存。',
  restore: '這個版本不能直接還原，請編輯目前的版本改寫必問題後再儲存。',
  publish: '請先編輯職位，改寫必問題後再上架。',
} as const;

async function assertFixedQuestionsUsable(
  tx: Tx,
  content: StoredContent,
  ratio: TypeRatio,
  category: PositionCategory,
  mode: 'save' | 'restore' | 'publish',
) {
  const problem =
    (await fixedFitProblem(tx, content, ratio, category, parseMustAsk(category.mustAsk))) ??
    forbiddenProblem(
      '必問題',
      content.mustAsk.map((m) => m.content),
      await currentBannedTopics(tx),
      FIXED_NEXT_STEP[mode],
    );
  if (problem) throw new AppError('validation_error', problem);
}

/**
 * 類別必問題、職位必問題與精選題放不放得進這份內容的題數；放得進回傳 null。
 * 改類別必問題時傳入改後的類別必問題，檢查沿用這個類別的每個職位。
 */
export async function fixedFitProblem(
  tx: Tx,
  content: StoredContent,
  ratio: TypeRatio,
  category: PositionCategory,
  categoryMustAsk: readonly MustAsk[],
): Promise<string | null> {
  const featuredCount = effectiveFeaturedCount(content, category);
  const mustAsk = [...categoryMustAsk, ...content.mustAsk];
  if (mustAsk.length === 0 && featuredCount === 0) return null;
  const types = await tx.questionType.findMany({
    where: { id: { in: mustAsk.map((m) => m.questionTypeId) } },
    select: { id: true, name: true },
  });
  return fixedQuestionProblem({
    questionCount: content.questionCount,
    counts: await questionNeed(tx, { questionCount: content.questionCount, typeRatio: ratio }),
    categoryMustAsk,
    mustAsk: content.mustAsk,
    featuredCount,
    typeName: (id) => types.find((t) => t.id === id)?.name ?? '（未知題型）',
  });
}

function shortageError(shortages: Shortage[], categoryName: string, consequence: string) {
  return new AppError(
    'conflict',
    `「${categoryName}」類別的備用題不夠，${consequence}。目前${describeShortage(shortages)}，請先到備用題庫補題。`,
    { kind: 'fallback_shortage', shortages },
  );
}

/** 上架中的職位內容不能讓備用題不足；停用中的職位不檢查，上架時才檢查。 */
async function assertFallbackEnough(
  tx: Tx,
  draft: Draft,
  typeRatio: TypeRatio,
  consequence: string,
) {
  const need = await questionNeed(tx, {
    questionCount: draft.content.questionCount,
    typeRatio,
  });
  const shortages = await fallbackShortage(tx, { categoryId: draft.categoryId, need });
  if (shortages.length > 0) {
    const category = await tx.positionCategory.findUniqueOrThrow({
      where: { id: draft.categoryId },
    });
    throw shortageError(shortages, category.name, consequence);
  }
}

const auditView = (categoryId: string, versionNo: number, c: StoredContent) => ({
  categoryId,
  versionNo,
  ...c,
});

/** 這個職位在操作日誌上屬於哪個系所：適用系所剛好只有一個時記下來，系所管理員的日誌看得到。 */
const auditDepartment = (c: StoredContent) =>
  !c.departments.all && c.departments.ids.length === 1 ? c.departments.ids[0] : undefined;

async function writeVersion(
  tx: Tx,
  actor: LibraryActor,
  positionId: string,
  versionNo: number,
  content: StoredContent,
) {
  return tx.positionVersion.create({
    data: {
      positionId,
      versionNo,
      name: content.name,
      description: content.description,
      questionCount: content.questionCount,
      typeRatio: content.typeRatio ?? Prisma.DbNull,
      featuredPerInterview: content.featuredPerInterview,
      scoringSetId: content.scoringSetId,
      mustAsk: content.mustAsk,
      difficulty: content.difficulty,
      scoringFocus: content.scoringFocus,
      departmentIds: content.departments,
      createdBy: actor.userId,
    },
  });
}

/** position_departments 與目前版本同步；適用全部系所時不留資料列，旗標在 positions 上。 */
async function mirrorDepartments(tx: Tx, positionId: string, content: StoredContent) {
  await tx.positionDepartment.deleteMany({ where: { positionId } });
  if (!content.departments.all) {
    await tx.positionDepartment.createMany({
      data: content.departments.ids.map((departmentId) => ({ positionId, departmentId })),
    });
  }
}

// ---------- 新增、儲存、還原 ----------

export async function createPosition(actor: LibraryActor, input: PositionContentInput, ctx: Ctx) {
  await assertLibraryAccess(actor);
  const content = storedFromInput(input);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const draft = { categoryId: input.categoryId, content };
    await assertDraftUsable(tx, actor, draft, 'save');
    const position = await tx.position.create({
      data: {
        categoryId: input.categoryId,
        allDepartments: content.departments.all,
        ownerDepartmentId: actor.role === 'dept_admin' ? actor.departmentId : null,
        createdBy: actor.userId,
      },
    });
    const version = await writeVersion(tx, actor, position.id, 1, content);
    await tx.position.update({
      where: { id: position.id },
      data: { currentVersionId: version.id },
    });
    await mirrorDepartments(tx, position.id, content);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'position.create',
      targetType: 'position',
      targetId: position.id,
      departmentId: auditDepartment(content),
      after: { status: 'disabled', ...auditView(input.categoryId, 1, content) },
      ip: ctx.ip,
    });
    return { id: position.id, versionId: version.id, versionNo: 1 };
  });
}

/** 儲存與還原共用：確認沒有被別人先改、內容可用、上架中的備用題夠，再寫入新版本。 */
async function appendPositionVersion(
  actor: LibraryActor,
  id: string,
  baseVersionId: string,
  ctx: Ctx,
  pick: (tx: Tx, current: PositionRow) => Promise<{ draft: Draft; restoredFrom?: number }>,
  mode: 'save' | 'restore',
) {
  await assertLibraryAccess(actor);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const position = await findScoped(tx, actor, id);
    if (position.currentVersionId !== baseVersionId) throw new AppError('conflict', STALE_POSITION);
    const before = position.currentVersion!;
    const { draft, restoredFrom } = await pick(tx, position);
    const { typeRatio: ratio } = await assertDraftUsable(tx, actor, draft, mode);
    if (position.status === 'active') {
      await assertFallbackEnough(
        tx,
        draft,
        ratio,
        mode === 'save' ? '所以無法儲存這次的修改' : '所以無法還原這個版本',
      );
    }
    const version = await writeVersion(tx, actor, id, before.versionNo + 1, draft.content);
    await tx.position.update({
      where: { id },
      data: {
        categoryId: draft.categoryId,
        allDepartments: draft.content.departments.all,
        currentVersionId: version.id,
      },
    });
    await mirrorDepartments(tx, id, draft.content);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: mode === 'save' ? 'position.update' : 'position.restore',
      targetType: 'position',
      targetId: id,
      departmentId: auditDepartment(draft.content) ?? auditDepartment(contentFromRow(before)),
      before: auditView(position.categoryId, before.versionNo, contentFromRow(before)),
      after: {
        ...auditView(draft.categoryId, version.versionNo, draft.content),
        ...(restoredFrom ? { restoredFromVersionNo: restoredFrom } : {}),
      },
      ip: ctx.ip,
    });
    return { id, versionId: version.id, versionNo: version.versionNo };
  });
}

export function savePosition(actor: LibraryActor, id: string, input: PositionSave, ctx: Ctx) {
  const { baseVersionId, ...rest } = input;
  return appendPositionVersion(
    actor,
    id,
    baseVersionId,
    ctx,
    async () => ({ draft: { categoryId: rest.categoryId, content: storedFromInput(rest) } }),
    'save',
  );
}

/** 還原：把舊版本的內容複製成新版本（類別維持目前的類別，因為類別不隨版本保存）。 */
export function restorePosition(actor: LibraryActor, id: string, input: PositionRestore, ctx: Ctx) {
  return appendPositionVersion(
    actor,
    id,
    input.baseVersionId,
    ctx,
    async (tx, current) => {
      const source = await tx.positionVersion.findFirst({
        where: { id: input.versionId, positionId: id },
      });
      if (!source) throw new AppError('not_found', '找不到這個版本，請重新整理頁面。');
      if (source.id === current.currentVersionId) {
        throw new AppError('validation_error', '這已經是目前的版本，不需要還原。');
      }
      return {
        draft: { categoryId: current.categoryId, content: contentFromRow(source) },
        restoredFrom: source.versionNo,
      };
    },
    'restore',
  );
}

// ---------- 上架與停用（JOB-04） ----------

export async function setPositionStatus(
  actor: LibraryActor,
  id: string,
  input: PositionStatusChange,
  ctx: Ctx,
) {
  await assertLibraryAccess(actor);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const position = await findScoped(tx, actor, id);
    if (position.currentVersionId !== input.baseVersionId) {
      throw new AppError('conflict', STALE_POSITION);
    }
    if (position.status === input.status) return { id, status: position.status };
    if (input.status === 'active') {
      const draft = {
        categoryId: position.categoryId,
        content: contentFromRow(position.currentVersion!),
      };
      const { typeRatio: ratio } = await assertDraftUsable(tx, actor, draft, 'publish');
      await assertFallbackEnough(tx, draft, ratio, '所以無法上架');
    }
    await tx.position.update({ where: { id }, data: { status: input.status } });
    const content = contentFromRow(position.currentVersion!);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: input.status === 'active' ? 'position.publish' : 'position.disable',
      targetType: 'position',
      targetId: id,
      departmentId: auditDepartment(content),
      before: { status: position.status },
      after: { status: input.status, versionNo: position.currentVersion!.versionNo },
      ip: ctx.ip,
    });
    return { id, status: input.status };
  });
}

// ---------- 停用題型與類別前的檢查（JOB-04） ----------

export async function activePositionsUsingType(db: Tx, typeId: string) {
  return db.$queryRaw<{ id: string; name: string }[]>`
    SELECT p.id, v.name FROM positions p
    JOIN position_versions v ON v.id = p.current_version_id
    JOIN position_categories c ON c.id = p.category_id
    WHERE p.status = 'active'
      AND jsonb_exists(COALESCE(v.type_ratio, c.default_type_ratio), ${typeId})
    ORDER BY v.name`;
}

export async function activePositionsInCategory(db: Tx, categoryId: string) {
  const rows = await db.position.findMany({
    where: { categoryId, status: 'active' },
    select: { id: true, currentVersion: { select: { name: true } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.currentVersion?.name ?? '' }));
}

// ---------- 表單需要的選項 ----------

/** 職位表單的下拉選項、評分設定與各類別的備用題數量（右側面板即時比對用）。 */
export async function positionFormOptions(actor: LibraryActor) {
  const db = getDb();
  const [categories, types, departments, counts, scoringSets] = await Promise.all([
    db.positionCategory.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    db.questionType.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }),
    db.department.findMany({
      where: actor.role === 'dept_admin' ? { id: actor.departmentId } : {},
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    }),
    db.fallbackQuestion.groupBy({
      by: ['categoryId', 'questionTypeId'],
      where: { isActive: true },
      _count: true,
    }),
    scoringSetOptions(),
  ]);
  const fallbackCounts: Record<string, Record<string, number>> = {};
  for (const row of counts) {
    (fallbackCounts[row.categoryId] ??= {})[row.questionTypeId] = row._count;
  }
  return {
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      isActive: c.isActive,
      defaultTypeRatio: parseTypeRatio(c.defaultTypeRatio),
      featuredPerInterview: c.featuredPerInterview,
      mustAsk: parseMustAsk(c.mustAsk),
      scoringSetId: c.scoringSetId,
    })),
    types: types.map((t) => ({ id: t.id, name: t.name, isActive: t.isActive })),
    departments: departments.map((d) => ({ id: d.id, name: d.name, isActive: d.isActive })),
    fallbackCounts,
    scoringSets,
  };
}
