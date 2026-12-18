import { z } from 'zod';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { lockKey, SYSTEM_USER_ID } from '@/server/services/locks';
import type { Actor } from '@/server/auth/actor';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import type { BannedTopic, RulesRestore, RulesSave } from '@/shared/schemas/library';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Tx = Prisma.TransactionClient;

export const STALE_RULES = '全域規則剛被其他人修改，請重新整理頁面後再編輯。';

const StoredTopics = z.array(z.object({ name: z.string(), keywords: z.array(z.string()) }));

export type RuleVersionView = {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  tone: string;
  bannedTopics: BannedTopic[];
  createdAt: Date;
  createdByEmail: string | null;
};

type Row = Prisma.GlobalRuleVersionGetPayload<object>;

export function rulesContent(row: Row) {
  return { tone: row.tone, bannedTopics: StoredTopics.parse(row.bannedTopics) };
}

/** 全部版本（新的在前）與目前版本；還沒有儲存過任何版本時 current 是 null。 */
export async function getRules(): Promise<{
  current: RuleVersionView | null;
  versions: RuleVersionView[];
}> {
  const db = getDb();
  const rows = await db.globalRuleVersion.findMany({ orderBy: { versionNo: 'desc' } });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } },
    select: { id: true, email: true },
  });
  const email = new Map(users.map((u) => [u.id, u.email]));
  const versions = rows.map((r) => ({
    id: r.id,
    versionNo: r.versionNo,
    isCurrent: r.isCurrent,
    ...rulesContent(r),
    createdAt: r.createdAt,
    createdByEmail: email.get(r.createdBy) ?? null,
  }));
  return { current: versions.find((v) => v.isCurrent) ?? null, versions };
}

/** 目前生效的版本（第 3 階段出題時使用）。 */
export async function getCurrentRules(db: Tx | ReturnType<typeof getDb> = getDb()) {
  const row = await db.globalRuleVersion.findFirst({ where: { isCurrent: true } });
  return row ? { id: row.id, versionNo: row.versionNo, ...rulesContent(row) } : null;
}

/** 目前的禁問主題；還沒有人儲存過全域規則時用預設值（與出題相同）。 */
export async function currentBannedTopics(db: Tx | ReturnType<typeof getDb> = getDb()) {
  return (await getCurrentRules(db))?.bannedTopics ?? DEFAULT_BANNED_TOPICS;
}

const RULES_LOCK = 'global_rules';

/**
 * 面試的外鍵不能為空，但全新的環境還沒有人儲存過全域規則（第 3 階段出題時在記憶體裡退回預設值）。
 * 沒有目前版本時，把程式內建的預設規則寫成第 1 版；已有目前版本就原樣回傳。重複呼叫結果相同。
 */
export async function ensureCurrentGlobalRules(tx: Tx) {
  await lockKey(tx, RULES_LOCK);
  const current = await tx.globalRuleVersion.findFirst({ where: { isCurrent: true } });
  if (current) return current;
  const last = await tx.globalRuleVersion.aggregate({ _max: { versionNo: true } });
  return tx.globalRuleVersion.create({
    data: {
      versionNo: (last._max.versionNo ?? 0) + 1,
      tone: DEFAULT_TONE,
      bannedTopics: DEFAULT_BANNED_TOPICS.map((t) => ({ name: t.name, keywords: [...t.keywords] })),
      isCurrent: true,
      createdBy: SYSTEM_USER_ID,
    },
  });
}

/** 寫入新版本並切換目前版本；呼叫端已持有鎖，且已確認 baseVersionId 仍是目前版本。 */
async function appendVersion(
  tx: Tx,
  actor: SuperAdmin,
  current: Row | null,
  next: { tone: string; bannedTopics: BannedTopic[] },
) {
  if (current) {
    await tx.globalRuleVersion.update({ where: { id: current.id }, data: { isCurrent: false } });
  }
  const last = await tx.globalRuleVersion.aggregate({ _max: { versionNo: true } });
  return tx.globalRuleVersion.create({
    data: {
      versionNo: (last._max.versionNo ?? 0) + 1,
      tone: next.tone,
      bannedTopics: next.bannedTopics,
      isCurrent: true,
      createdBy: actor.userId,
    },
  });
}

async function lockedCurrent(tx: Tx, baseVersionId: string | null) {
  await lockKey(tx, RULES_LOCK);
  const current = await tx.globalRuleVersion.findFirst({ where: { isCurrent: true } });
  if ((current?.id ?? null) !== baseVersionId) throw new AppError('conflict', STALE_RULES);
  return current;
}

const audited = (row: Row | null) =>
  row ? { versionNo: row.versionNo, ...rulesContent(row) } : { versionNo: 0 };

export async function saveRules(actor: SuperAdmin, input: RulesSave, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const current = await lockedCurrent(tx, input.baseVersionId);
    const created = await appendVersion(tx, actor, current, input);
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'global_rules.update',
      targetType: 'global_rule_version',
      targetId: created.id,
      before: audited(current),
      after: audited(created),
      ip: ctx.ip,
    });
    return created;
  });
}

/** 還原：把舊版本的內容複製成一個新的版本，舊版本本身不會被改動。 */
export async function restoreRules(actor: SuperAdmin, input: RulesRestore, ctx: Ctx) {
  const notFound = '找不到這個版本，請重新整理頁面。';
  requireUuid(input.versionId, notFound);
  return getDb().$transaction(async (tx) => {
    const current = await lockedCurrent(tx, input.baseVersionId);
    const source = await tx.globalRuleVersion.findUnique({ where: { id: input.versionId } });
    if (!source) throw new AppError('not_found', notFound);
    if (source.id === current?.id) {
      throw new AppError('validation_error', '這已經是目前的版本，不需要還原。');
    }
    const created = await appendVersion(tx, actor, current, rulesContent(source));
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'global_rules.restore',
      targetType: 'global_rule_version',
      targetId: created.id,
      before: audited(current),
      after: { ...audited(created), restoredFromVersionNo: source.versionNo },
      ip: ctx.ip,
    });
    return created;
  });
}
