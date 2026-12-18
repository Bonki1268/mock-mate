import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { LIBRARY_LOCK, lockKey, SYSTEM_USER_ID } from '@/server/services/locks';
import type { Actor } from '@/server/auth/actor';
import type {
  DimensionInput,
  ScoringRestore,
  ScoringSave,
  ScoringSetCreate,
  ScoringSetUpdate,
} from '@/shared/schemas/scoring';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

type Tx = Prisma.TransactionClient;
type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type SchemeRow = Prisma.ScoringSchemeGetPayload<{ include: { dimensions: true } }>;

/**
 * 評分設定的寫入與面試開始時的選擇一次只讓一個交易進行。停用、設為預設還要先拿職位庫的鎖
 * （LIBRARY_LOCK → SCHEME_LOCK），和儲存職位、指定類別的評分設定互斥：檢查「沒有人在用」之後，
 * 不會有人剛好在這時指定它。面試開始只拿這把鎖，不拿職位庫的鎖，所以不會互鎖。
 */
const SCHEME_LOCK = 'scoring_scheme';

/** 資料庫還沒有任何一套時（剛安裝、測試清空資料庫後）建立的全站預設。 */
export const DEFAULT_SET_NAME = '通用';

const NO_SET = '找不到這套評分設定，請重新整理頁面。';
export const STALE_SCHEME = '評分設定剛被其他人修改，請重新整理頁面後再編輯。';

// ---------- 面試開始與初始資料 ----------

/** 全站預設那一套；還沒有時建立「通用」。重複呼叫結果相同。呼叫端已持有 SCHEME_LOCK。 */
async function defaultSet(tx: Tx) {
  const found = await tx.scoringSet.findFirst({ where: { isDefault: true } });
  if (found) return found;
  return tx.scoringSet.upsert({
    where: { name: DEFAULT_SET_NAME },
    update: { isDefault: true, isActive: true },
    create: { name: DEFAULT_SET_NAME, isDefault: true, createdBy: SYSTEM_USER_ID },
  });
}

/** 這套的目前版本；還沒有任何版本時把內建的預設維度寫成第 1 版。呼叫端已持有 SCHEME_LOCK。 */
async function currentVersionOf(tx: Tx, setId: string) {
  const current = await tx.scoringScheme.findFirst({ where: { setId, isCurrent: true } });
  if (current) return current;
  const last = await tx.scoringScheme.aggregate({ where: { setId }, _max: { versionNo: true } });
  return tx.scoringScheme.create({
    data: {
      setId,
      versionNo: (last._max.versionNo ?? 0) + 1,
      isCurrent: true,
      createdBy: SYSTEM_USER_ID,
      dimensions: { create: DEFAULT_DIMENSIONS.map((d, i) => ({ ...d, sortOrder: i })) },
    },
  });
}

/** 初始資料用：確保有全站預設，而且它有目前版本。回傳那個版本與它是不是剛建立的。 */
export async function ensureDefaultScoringVersion(tx: Tx) {
  await lockKey(tx, SCHEME_LOCK);
  const set = await defaultSet(tx);
  const had = (await tx.scoringScheme.count({ where: { setId: set.id, isCurrent: true } })) > 0;
  return { version: await currentVersionOf(tx, set.id), created: !had };
}

/**
 * 面試開始時用哪一套：職位自訂 → 類別 → 全站預設，回傳那套當時的目前版本（SCO-01）。
 * 面試記下這個版本，之後改評分設定不影響已經開始的面試。
 * 指定中的那套不能停用（setScoringSetStatus 會擋），但職位或類別是在取鎖前讀的，
 * 讀完到這裡之間可能有人改成沿用並停用了那套；所以在鎖內再確認啟用中，否則往下一層找。
 */
export async function scoringVersionForInterview(
  tx: Tx,
  choice: { positionSetId: string | null; categorySetId: string | null },
) {
  await lockKey(tx, SCHEME_LOCK);
  const chosen = [choice.positionSetId, choice.categorySetId].filter((id) => id !== null);
  const active = new Set(
    (
      await tx.scoringSet.findMany({
        where: { id: { in: chosen }, isActive: true },
        select: { id: true },
      })
    ).map((s) => s.id),
  );
  const setId = chosen.find((id) => active.has(id)) ?? (await defaultSet(tx)).id;
  return currentVersionOf(tx, setId);
}

// ---------- 讀取 ----------

export type SchemeVersionView = {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: Date;
  createdByEmail: string | null;
  dimensions: DimensionInput[];
};

export function sortedDimensions(scheme: SchemeRow): DimensionInput[] {
  return scheme.dimensions
    .toSorted((a, b) => a.sortOrder - b.sortOrder)
    .map((d) => ({ name: d.name, description: d.description, weight: Number(d.weight) }));
}

type Named = { id: string; name: string };

/** 指定這套的類別與職位（職位看目前版本）；停用前要是空的。 */
async function usageOf(
  db: Tx,
  setId: string,
): Promise<{ categories: Named[]; positions: Named[] }> {
  const [categories, positions] = await Promise.all([
    db.positionCategory.findMany({
      where: { scoringSetId: setId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    db.position.findMany({
      where: { currentVersion: { scoringSetId: setId } },
      select: { id: true, currentVersion: { select: { name: true } } },
    }),
  ]);
  return {
    categories,
    positions: positions
      .map((p) => ({ id: p.id, name: p.currentVersion!.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW')),
  };
}

export type ScoringSetSummary = {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  dimensionCount: number;
  currentVersionNo: number | null;
  categoryCount: number;
  positionCount: number;
};

/** 評分設定列表：預設那套在最前面，接著啟用中的、停用的，各自依名稱排序。 */
export async function listScoringSets(): Promise<ScoringSetSummary[]> {
  const db = getDb();
  await db.$transaction(async (tx) => {
    await lockKey(tx, SCHEME_LOCK);
    await defaultSet(tx);
  });
  const [sets, categories, positions] = await Promise.all([
    db.scoringSet.findMany({
      include: {
        versions: {
          where: { isCurrent: true },
          include: { _count: { select: { dimensions: true } } },
        },
      },
    }),
    db.positionCategory.groupBy({
      by: ['scoringSetId'],
      where: { scoringSetId: { not: null } },
      _count: true,
    }),
    db.position.findMany({
      where: { currentVersion: { scoringSetId: { not: null } } },
      select: { currentVersion: { select: { scoringSetId: true } } },
    }),
  ]);
  const categoryCount = new Map(categories.map((c) => [c.scoringSetId, c._count]));
  const positionCount = Map.groupBy(positions, (p) => p.currentVersion!.scoringSetId);
  return sets
    .map((s) => ({
      id: s.id,
      name: s.name,
      isDefault: s.isDefault,
      isActive: s.isActive,
      // 預設那套第一場面試開始前可能還沒有版本，維度就是內建的預設維度。
      dimensionCount: s.versions[0]?._count.dimensions ?? DEFAULT_DIMENSIONS.length,
      currentVersionNo: s.versions[0]?.versionNo ?? null,
      categoryCount: categoryCount.get(s.id) ?? 0,
      positionCount: positionCount.get(s.id)?.length ?? 0,
    }))
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        Number(b.isActive) - Number(a.isActive) ||
        a.name.localeCompare(b.name, 'zh-TW'),
    );
}

export type ScoringSetDetail = Awaited<ReturnType<typeof getScoringSet>>;

/** 一套評分設定的頁面：名稱與狀態、目前版本、所有版本、誰在用。 */
export async function getScoringSet(id: string) {
  requireUuid(id, NO_SET);
  const db = getDb();
  const set = await db.scoringSet.findUnique({ where: { id } });
  if (!set) throw new AppError('not_found', NO_SET);
  const [rows, usage] = await Promise.all([
    db.scoringScheme.findMany({
      where: { setId: id },
      orderBy: { versionNo: 'desc' },
      include: { dimensions: true },
    }),
    usageOf(db, id),
  ]);
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } },
    select: { id: true, email: true },
  });
  const email = new Map(users.map((u) => [u.id, u.email]));
  const versions: SchemeVersionView[] = rows.map((r) => ({
    id: r.id,
    versionNo: r.versionNo,
    isCurrent: r.isCurrent,
    createdAt: r.createdAt,
    createdByEmail: email.get(r.createdBy) ?? null,
    dimensions: sortedDimensions(r),
  }));
  return {
    id: set.id,
    name: set.name,
    isDefault: set.isDefault,
    isActive: set.isActive,
    current: versions.find((v) => v.isCurrent) ?? null,
    versions,
    usage,
  };
}

/** 新增一套時預先帶入的維度：全站預設那套的目前維度，還沒有時用內建的預設維度。 */
export async function defaultSetDimensions(): Promise<DimensionInput[]> {
  const current = await getDb().scoringScheme.findFirst({
    where: { isCurrent: true, set: { isDefault: true } },
    include: { dimensions: true },
  });
  return current ? sortedDimensions(current) : [...DEFAULT_DIMENSIONS];
}

export type ScoringSetOption = { id: string; name: string; isDefault: boolean; isActive: boolean };

/** 類別、職位表單與報表的選項：所有套（停用的也列，讓已指定的看得到名稱），預設那套在最前面。 */
export async function scoringSetOptions(): Promise<ScoringSetOption[]> {
  const sets = await getDb().scoringSet.findMany({
    select: { id: true, name: true, isDefault: true, isActive: true },
  });
  return sets.sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name, 'zh-TW'),
  );
}

/** 類別或職位要指定的那一套要存在而且啟用中；呼叫端已持有 LIBRARY_LOCK。 */
export async function assertSetSelectable(
  tx: Tx,
  setId: string,
  message: (name?: string) => string,
) {
  const set = await tx.scoringSet.findUnique({ where: { id: setId } });
  if (!set?.isActive) throw new AppError('validation_error', message(set?.name));
  return set;
}

// ---------- 修改（SCO-01、ADM-06；只有超級管理員） ----------

/** 寫入新版本並切換這套的目前版本；舊版本與用它評分的面試都不動。 */
async function appendVersion(
  tx: Tx,
  actor: SuperAdmin,
  setId: string,
  current: SchemeRow | null,
  dimensions: readonly DimensionInput[],
) {
  if (current) {
    await tx.scoringScheme.update({ where: { id: current.id }, data: { isCurrent: false } });
  }
  const last = await tx.scoringScheme.aggregate({ where: { setId }, _max: { versionNo: true } });
  return tx.scoringScheme.create({
    data: {
      setId,
      versionNo: (last._max.versionNo ?? 0) + 1,
      isCurrent: true,
      createdBy: actor.userId,
      dimensions: { create: dimensions.map((d, i) => ({ ...d, sortOrder: i })) },
    },
    include: { dimensions: true },
  });
}

async function lockedSet(tx: Tx, setId: string) {
  requireUuid(setId, NO_SET);
  await lockKey(tx, SCHEME_LOCK);
  const set = await tx.scoringSet.findUnique({ where: { id: setId } });
  if (!set) throw new AppError('not_found', NO_SET);
  return set;
}

/** 確認編輯前看到的目前版本還是目前版本，沒有被別人先改。 */
async function lockedCurrent(tx: Tx, setId: string, baseVersionId: string | null) {
  const set = await lockedSet(tx, setId);
  const current = await tx.scoringScheme.findFirst({
    where: { setId, isCurrent: true },
    include: { dimensions: true },
  });
  if ((current?.id ?? null) !== baseVersionId) throw new AppError('conflict', STALE_SCHEME);
  return { set, current };
}

const audited = (row: SchemeRow | null) =>
  row ? { versionNo: row.versionNo, dimensions: sortedDimensions(row) } : { versionNo: 0 };

async function assertNameFree(tx: Tx, name: string, exceptId?: string) {
  const same = await tx.scoringSet.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : {} },
  });
  if (same) {
    throw new AppError('conflict', `已經有一套叫「${same.name}」的評分設定，請換一個名稱。`);
  }
}

export async function createScoringSet(actor: SuperAdmin, input: ScoringSetCreate, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, SCHEME_LOCK);
    await assertNameFree(tx, input.name);
    // 第一套（全新的資料庫）就是全站預設，避免沒有預設可用。
    const hasDefault = (await tx.scoringSet.count({ where: { isDefault: true } })) > 0;
    const set = await tx.scoringSet.create({
      data: { name: input.name, isDefault: !hasDefault, createdBy: actor.userId },
    });
    const version = await appendVersion(tx, actor, set.id, null, input.dimensions);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_set.create',
      targetType: 'scoring_set',
      targetId: set.id,
      after: { name: set.name, isDefault: set.isDefault, ...audited(version) },
      ip: ctx.ip,
    });
    return { id: set.id, versionId: version.id, versionNo: version.versionNo };
  });
}

export async function saveScoringSet(
  actor: SuperAdmin,
  setId: string,
  input: ScoringSave,
  ctx: Ctx,
) {
  return getDb().$transaction(async (tx) => {
    const { set, current } = await lockedCurrent(tx, setId, input.baseVersionId);
    const created = await appendVersion(tx, actor, set.id, current, input.dimensions);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_scheme.update',
      targetType: 'scoring_set',
      targetId: set.id,
      before: { name: set.name, ...audited(current) },
      after: { name: set.name, ...audited(created) },
      ip: ctx.ip,
    });
    return created;
  });
}

export async function restoreScoringSet(
  actor: SuperAdmin,
  setId: string,
  input: ScoringRestore,
  ctx: Ctx,
) {
  const notFound = '找不到這個版本，請重新整理頁面。';
  requireUuid(input.versionId, notFound);
  return getDb().$transaction(async (tx) => {
    const { set, current } = await lockedCurrent(tx, setId, input.baseVersionId);
    const source = await tx.scoringScheme.findFirst({
      where: { id: input.versionId, setId: set.id },
      include: { dimensions: true },
    });
    if (!source) throw new AppError('not_found', notFound);
    if (source.id === current?.id) {
      throw new AppError('validation_error', '這已經是目前的版本，不需要還原。');
    }
    const created = await appendVersion(tx, actor, set.id, current, sortedDimensions(source));
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_scheme.restore',
      targetType: 'scoring_set',
      targetId: set.id,
      before: { name: set.name, ...audited(current) },
      after: { name: set.name, ...audited(created), restoredFromVersionNo: source.versionNo },
      ip: ctx.ip,
    });
    return created;
  });
}

const quoted = (items: Named[]) => items.map((i) => `「${i.name}」`).join('、');

/** 重新命名、設為全站預設、停用或啟用。 */
export async function updateScoringSet(
  actor: SuperAdmin,
  setId: string,
  input: ScoringSetUpdate,
  ctx: Ctx,
) {
  return getDb().$transaction(async (tx) => {
    // 停用要確認沒有類別或職位指定它，和儲存職位、指定類別的評分設定互斥（見 SCHEME_LOCK）。
    await lockKey(tx, LIBRARY_LOCK);
    const before = await lockedSet(tx, setId);
    const view = (s: typeof before) => ({
      name: s.name,
      isDefault: s.isDefault,
      isActive: s.isActive,
    });

    if ('name' in input) {
      await assertNameFree(tx, input.name, before.id);
    } else if ('isDefault' in input) {
      if (!before.isActive) {
        throw new AppError('validation_error', '停用中的評分設定不能設為全站預設，請先啟用。');
      }
      await tx.scoringSet.updateMany({
        where: { isDefault: true, NOT: { id: before.id } },
        data: { isDefault: false },
      });
    } else if (!input.isActive) {
      if (before.isDefault) {
        throw new AppError(
          'validation_error',
          '全站預設的評分設定不能停用。請先把另一套設為全站預設，再停用這一套。',
        );
      }
      const usage = await usageOf(tx, before.id);
      const users = [
        ...(usage.categories.length > 0 ? [`類別${quoted(usage.categories)}`] : []),
        ...(usage.positions.length > 0 ? [`職位${quoted(usage.positions)}`] : []),
      ];
      if (users.length > 0) {
        throw new AppError(
          'conflict',
          `還有${users.join('，')}指定這套評分設定，不能停用。請先把它們改成別的評分設定或沿用。`,
          { kind: 'in_use', ...usage },
        );
      }
    }

    const after = await tx.scoringSet.update({ where: { id: before.id }, data: input });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_set.update',
      targetType: 'scoring_set',
      targetId: before.id,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
    return view(after);
  });
}
