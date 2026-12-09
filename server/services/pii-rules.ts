import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import type { Actor } from '@/server/auth/actor';
import { getSetting } from '@/server/settings/service';
import { maskText, studentIdMaskRule, type MaskRule } from '@/shared/pii/mask';
import type { PiiRuleCreate, PiiRuleTest, PiiRuleUpdate } from '@/shared/schemas/pii';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;
type Ctx = { ip: string };
type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;
type Row = Prisma.PiiRuleGetPayload<object>;

const NOT_FOUND = '找不到這條規則，請重新整理頁面。';
// 套用順序固定：先建立的先套用。
const ORDER = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

export function listPiiRules(db: Db = getDb()) {
  return db.piiRule.findMany({ orderBy: [...ORDER] });
}

/** 評分前套用的規則：啟用中的儲存規則，最後接上學號格式產生的規則（INT-04）。 */
export async function activeMaskRules(db: Db = getDb()): Promise<MaskRule[]> {
  const stored: MaskRule[] = await db.piiRule.findMany({
    where: { isActive: true },
    orderBy: [...ORDER],
    select: { pattern: true, replacement: true },
  });
  const studentId = studentIdMaskRule(await getSetting('student_id_pattern', db));
  return studentId ? [...stored, studentId] : stored;
}

const view = (r: Row) => ({
  name: r.name,
  pattern: r.pattern,
  replacement: r.replacement,
  isBuiltin: r.isBuiltin,
  isActive: r.isActive,
});

export async function createPiiRule(actor: SuperAdmin, input: PiiRuleCreate, ctx: Ctx) {
  return getDb().$transaction(async (tx) => {
    const created = await tx.piiRule.create({ data: input });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'pii_rule.create',
      targetType: 'pii_rule',
      targetId: created.id,
      after: view(created),
      ip: ctx.ip,
    });
    return created;
  });
}

export async function updatePiiRule(actor: SuperAdmin, id: string, patch: PiiRuleUpdate, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  return getDb().$transaction(async (tx) => {
    const before = await tx.piiRule.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    const after = await tx.piiRule.update({ where: { id }, data: patch });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'pii_rule.update',
      targetType: 'pii_rule',
      targetId: id,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
    return after;
  });
}

/** 內建規則只能停用或修改，不能刪除（INT-04）。 */
export async function deletePiiRule(actor: SuperAdmin, id: string, ctx: Ctx) {
  requireUuid(id, NOT_FOUND);
  await getDb().$transaction(async (tx) => {
    const before = await tx.piiRule.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NOT_FOUND);
    if (before.isBuiltin) {
      throw new AppError('conflict', '內建規則不能刪除，不需要時請改成停用。');
    }
    await tx.piiRule.delete({ where: { id } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'pii_rule.delete',
      targetType: 'pii_rule',
      targetId: id,
      before: view(before),
      ip: ctx.ip,
    });
  });
}

/** ADM-05：用啟用中的規則遮蔽貼上的文字；正在編輯的規則用尚未儲存的內容取代（帶 id）或接在最後（新規則）。 */
export async function testPiiMasking(input: PiiRuleTest): Promise<{ masked: string }> {
  const saved = await getDb().piiRule.findMany({ orderBy: [...ORDER] });
  const draft = input.rule;
  const rules: MaskRule[] = saved.flatMap((r) =>
    draft?.id === r.id ? [draft] : r.isActive ? [r] : [],
  );
  if (draft && !saved.some((r) => r.id === draft.id)) rules.push(draft);
  const studentId = studentIdMaskRule(await getSetting('student_id_pattern'));
  if (studentId) rules.push(studentId);
  return { masked: maskText(input.text, rules) };
}
