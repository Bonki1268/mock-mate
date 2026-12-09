import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import type { Actor } from '@/server/auth/actor';
import type {
  InjectionRuleCreate,
  InjectionRuleTest,
  InjectionRuleUpdate,
} from '@/shared/schemas/injection';
import {
  checkInjectionPattern,
  detectInjection,
  type InjectionRule,
} from '@/shared/security/injection';
import { normalizeText } from '@/shared/security/normalize';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;
type Row = Prisma.InjectionRuleGetPayload<object>;

const NOT_FOUND = '找不到這條規則，請重新整理頁面。';
// 內建規則先、再依建立順序，畫面與測試結果的順序固定。
const ORDER = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

export function listInjectionRules(db: Db = getDb()) {
  return db.injectionRule.findMany({ orderBy: [...ORDER] });
}

/** 評分時套用的規則：啟用中的全部規則（SEC-03）。 */
export function activeInjectionRules(db: Db = getDb()): Promise<InjectionRule[]> {
  return db.injectionRule.findMany({
    where: { isActive: true },
    orderBy: [...ORDER],
    select: { id: true, name: true, kind: true, pattern: true },
  });
}

const view = (r: Row) => ({
  name: r.name,
  kind: r.kind,
  pattern: r.pattern,
  isBuiltin: r.isBuiltin,
  isActive: r.isActive,
});

export async function createInjectionRule(actor: SuperAdmin, input: InjectionRuleCreate, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const created = await tx.injectionRule.create({ data: input });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_rule.create',
      targetType: 'injection_rule',
      targetId: created.id,
      after: view(created),
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updateInjectionRule(
  actor: SuperAdmin,
  id: string,
  patch: InjectionRuleUpdate,
  ctx: Ctx,
) {
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const before = await tx.injectionRule.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    // 只改了類型或只改了內容時，另一半取自現有的規則，兩者合起來要成立。
    const check = checkInjectionPattern(patch.kind ?? before.kind, patch.pattern ?? before.pattern);
    if (!check.ok) throw new AppError('validation_error', check.message);
    const after = await tx.injectionRule.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_rule.update',
      targetType: 'injection_rule',
      targetId: id,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/** 內建規則只能停用或修改，不能刪除（ADM-04）。 */
export async function deleteInjectionRule(actor: SuperAdmin, id: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  await getDb().$transaction(async (tx) => {
    const before = await tx.injectionRule.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    if (before.isBuiltin) {
      throw new AppError('conflict', '內建規則不能刪除，不需要時請改成停用。');
    }
    await tx.injectionRule.delete({ where: { id } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'injection_rule.delete',
      targetType: 'injection_rule',
      targetId: id,
      before: view(before),
      ip: ctx.ip,
    });
  });
}

/** ADM-04：貼上一段文字，顯示正規化之後的內容，以及啟用中的規則有哪幾條命中。 */
export async function testInjectionRules(input: InjectionRuleTest) {
  const hits = detectInjection(input.text, await activeInjectionRules());
  return {
    normalized: normalizeText(input.text),
    hits: hits.map((r) => ({ id: r.id, name: r.name })),
  };
}
