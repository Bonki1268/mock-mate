import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { lockKey, SYSTEM_USER_ID } from '@/server/services/locks';
import type { Actor } from '@/server/auth/actor';
import type { DimensionInput, ScoringRestore, ScoringSave } from '@/shared/schemas/scoring';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

type Tx = Prisma.TransactionClient;

const SCHEME_LOCK = 'scoring_scheme';

/**
 * 面試要記下當時的評分方案（SCO-01），但第 5 階段才有編輯畫面。沒有目前版本時，
 * 把內建的預設維度寫成第 1 版；已有目前版本就原樣回傳。重複呼叫結果相同。
 */
export async function ensureCurrentScoringScheme(tx: Tx) {
  await lockKey(tx, SCHEME_LOCK);
  const current = await tx.scoringScheme.findFirst({ where: { isCurrent: true } });
  if (current) return current;
  const last = await tx.scoringScheme.aggregate({ _max: { versionNo: true } });
  return tx.scoringScheme.create({
    data: {
      versionNo: (last._max.versionNo ?? 0) + 1,
      isCurrent: true,
      createdBy: SYSTEM_USER_ID,
      dimensions: {
        create: DEFAULT_DIMENSIONS.map((d, i) => ({ ...d, sortOrder: i })),
      },
    },
  });
}

// ---------- 評分設定頁（SCO-01、ADM-06） ----------

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type SchemeRow = Prisma.ScoringSchemeGetPayload<{ include: { dimensions: true } }>;

export const STALE_SCHEME = '評分設定剛被其他人修改，請重新整理頁面後再編輯。';

export type SchemeVersionView = {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: Date;
  createdByEmail: string | null;
  dimensions: DimensionInput[];
};

/** 維度一律依 sort_order 排序；面試評分時 d1..dn 也是這個順序。 */
export function sortedDimensions(scheme: SchemeRow): DimensionInput[] {
  return scheme.dimensions
    .toSorted((a, b) => a.sortOrder - b.sortOrder)
    .map((d) => ({ name: d.name, description: d.description, weight: Number(d.weight) }));
}

/** 全部版本（新的在前）與目前版本；還沒有任何版本時 current 是 null。 */
export async function getScoringSchemes(): Promise<{
  current: SchemeVersionView | null;
  versions: SchemeVersionView[];
}> {
  const db = getDb();
  const rows = await db.scoringScheme.findMany({
    orderBy: { versionNo: 'desc' },
    include: { dimensions: true },
  });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } },
    select: { id: true, email: true },
  });
  const email = new Map(users.map((u) => [u.id, u.email]));
  const versions = rows.map((r) => ({
    id: r.id,
    versionNo: r.versionNo,
    isCurrent: r.isCurrent,
    createdAt: r.createdAt,
    createdByEmail: email.get(r.createdBy) ?? null,
    dimensions: sortedDimensions(r),
  }));
  return { current: versions.find((v) => v.isCurrent) ?? null, versions };
}

/** 寫入新版本並切換目前版本；呼叫端已持有鎖，且已確認 baseVersionId 仍是目前版本。舊版本與用它評分的面試都不動。 */
async function appendVersion(
  tx: Tx,
  actor: SuperAdmin,
  current: SchemeRow | null,
  dimensions: readonly DimensionInput[],
) {
  if (current) {
    await tx.scoringScheme.update({ where: { id: current.id }, data: { isCurrent: false } });
  }
  const last = await tx.scoringScheme.aggregate({ _max: { versionNo: true } });
  return tx.scoringScheme.create({
    data: {
      versionNo: (last._max.versionNo ?? 0) + 1,
      isCurrent: true,
      createdBy: actor.userId,
      dimensions: { create: dimensions.map((d, i) => ({ ...d, sortOrder: i })) },
    },
    include: { dimensions: true },
  });
}

async function lockedCurrent(tx: Tx, baseVersionId: string | null) {
  await lockKey(tx, SCHEME_LOCK);
  const current = await tx.scoringScheme.findFirst({
    where: { isCurrent: true },
    include: { dimensions: true },
  });
  if ((current?.id ?? null) !== baseVersionId) throw new AppError('conflict', STALE_SCHEME);
  return current;
}

const audited = (row: SchemeRow | null) =>
  row ? { versionNo: row.versionNo, dimensions: sortedDimensions(row) } : { versionNo: 0 };

export async function saveScoringScheme(actor: SuperAdmin, input: ScoringSave, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const current = await lockedCurrent(tx, input.baseVersionId);
    const created = await appendVersion(tx, actor, current, input.dimensions);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_scheme.update',
      targetType: 'scoring_scheme',
      targetId: created.id,
      before: audited(current),
      after: audited(created),
      ip: ctx.ip,
    });
    return created;
  });
}

/** 還原：把舊版本的維度複製成一個新的版本，舊版本本身不會被改動。 */
export async function restoreScoringScheme(actor: SuperAdmin, input: ScoringRestore, ctx: Ctx) {
  const notFound = '找不到這個版本，請重新整理頁面。';
  requireUuid(input.versionId, notFound);
  return getDb().$transaction(async (tx) => {
    const current = await lockedCurrent(tx, input.baseVersionId);
    const source = await tx.scoringScheme.findUnique({
      where: { id: input.versionId },
      include: { dimensions: true },
    });
    if (!source) throw new AppError('not_found', notFound);
    if (source.id === current?.id) {
      throw new AppError('validation_error', '這已經是目前的版本，不需要還原。');
    }
    const created = await appendVersion(tx, actor, current, sortedDimensions(source));
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'scoring_scheme.restore',
      targetType: 'scoring_scheme',
      targetId: created.id,
      before: audited(current),
      after: { ...audited(created), restoredFromVersionNo: source.versionNo },
      ip: ctx.ip,
    });
    return created;
  });
}
