import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import type { Actor } from '@/server/auth/actor';
import { AppError } from '@/server/errors';
import { requireUuid } from '@/server/services/ids';
import { currentBannedTopics } from '@/server/services/global-rules';
import { LIBRARY_LOCK, lockKey } from '@/server/services/locks';
import { fixedFitProblem } from '@/server/services/positions';
import { forbiddenProblem } from '@/shared/positions/fixed-questions';
import {
  contentFromRow,
  effectiveTypeRatio,
  parseMustAsk,
  parseTypeRatio,
} from '@/shared/positions/content';
import type { CategoryMustAskUpdate } from '@/shared/schemas/library';

type SuperAdmin = Extract<Actor, { role: 'super_admin' }>;

const NO_CATEGORY = '找不到這個職位類別，請重新整理頁面。';

export type MustAskOverflow = {
  id: string;
  name: string;
  status: 'active' | 'disabled';
  problem: string;
};

/**
 * 設定類別必問題（整份替換）。這個類別的每個職位每場都會問，排在職位自己的必問題前面。
 * 存檔前比對全域規則的禁問關鍵字；再檢查類別底下每個職位（上架中與停用中）的
 * 「類別必問＋職位必問＋精選」仍放得進題數，放不下就列出職位、不儲存。
 */
export async function setCategoryMustAsk(
  actor: SuperAdmin,
  id: string,
  input: CategoryMustAskUpdate,
  ctx: { ip: string },
) {
  requireUuid(id, NO_CATEGORY);
  return getDb().$transaction(async (tx) => {
    await lockKey(tx, LIBRARY_LOCK);
    const before = await tx.positionCategory.findUnique({ where: { id } });
    if (!before) throw new AppError('not_found', NO_CATEGORY);
    const previous = parseMustAsk(before.mustAsk);

    const typeIds = [...new Set(input.mustAsk.map((m) => m.questionTypeId))];
    const types = await tx.questionType.findMany({ where: { id: { in: typeIds } } });
    if (types.length !== typeIds.length) {
      throw new AppError('validation_error', '你選的題型不存在，請重新整理頁面後再選擇。');
    }
    // 已經在用的停用題型可以留著（例如只是刪掉別題），新加或改過的題目不能選停用的題型。
    const keptTypes = new Set(previous.map((m) => m.questionTypeId));
    const inactive = types.filter((t) => !t.isActive && !keptTypes.has(t.id));
    if (inactive.length > 0) {
      throw new AppError(
        'validation_error',
        `題型${inactive.map((t) => `「${t.name}」`).join('、')}已經停用，不能用在必問題。請改選其他題型。`,
      );
    }

    const forbidden = forbiddenProblem(
      '類別必問題',
      input.mustAsk.map((m) => m.content),
      await currentBannedTopics(tx),
    );
    if (forbidden) throw new AppError('validation_error', forbidden);

    const positions = await tx.position.findMany({
      where: { categoryId: id },
      include: { currentVersion: true },
    });
    const overflow: MustAskOverflow[] = [];
    for (const p of positions) {
      if (!p.currentVersion) continue;
      const content = contentFromRow(p.currentVersion);
      // 沿用類別比例、類別卻沒有比例的版本本來就不能存檔或上架，這裡不必替它檢查。
      if (content.typeRatio === null && parseTypeRatio(before.defaultTypeRatio) === null) continue;
      const problem = await fixedFitProblem(
        tx,
        content,
        effectiveTypeRatio(content, before),
        before,
        input.mustAsk,
      );
      if (problem) overflow.push({ id: p.id, name: content.name, status: p.status, problem });
    }
    if (overflow.length > 0) {
      overflow.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
      throw new AppError(
        'conflict',
        `改成這樣的話，${overflow.map((p) => `「${p.name}」`).join('、')}放不下這些必問題。請先調整這些職位的題數、題型比例或必問題，或減少類別必問題。`,
        { kind: 'must_ask_overflow', positions: overflow },
      );
    }

    await tx.positionCategory.update({ where: { id }, data: { mustAsk: input.mustAsk } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'category.update',
      targetType: 'position_category',
      targetId: id,
      before: { mustAsk: previous },
      after: { mustAsk: input.mustAsk },
      ip: ctx.ip,
    });
    return { id, mustAsk: input.mustAsk };
  });
}
