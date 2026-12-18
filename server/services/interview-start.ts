import { z } from 'zod';
import { getDb } from '@/server/db';
import { monthlySpend, pausesNewInterviews } from '@/server/ai/budget';
import { getBoss } from '@/server/jobs/queue';
import { studentPositionScope } from '@/server/repos/scope';
import { lockKey } from '@/server/services/locks';
import { ensureCurrentGlobalRules } from '@/server/services/global-rules';
import { scoringVersionForInterview } from '@/server/services/scoring-sets';
import { syncInterview } from '@/server/services/interview-sync';
import { getSetting } from '@/server/settings/service';
import { isUnfinished, UNFINISHED } from '@/shared/interviews/status';
import { contentFromRow, effectiveTypeRatio, parseMustAsk } from '@/shared/positions/content';

export type StartResult =
  | { kind: 'started'; id: string }
  | { kind: 'existing'; id: string }
  | { kind: 'limit_reached'; used: number; limit: number }
  | { kind: 'budget_paused' }
  | { kind: 'position_unavailable' };

// 所有人共用的預算檢查要一個接一個做；鎖的順序固定是「學生 → 預算 → 規則與評分方案」。
const BUDGET_LOCK = 'interview-budget';

/**
 * INT-11、INT-12：在同一個交易內鎖住學生、檢查次數與預算、佔用並建立面試。
 * 同一學生連按兩次，第二次拿到第一次的那一場；多人搶最後一份預算，只有放得下的人開得成。
 */
export async function startInterview(
  studentId: string,
  positionId: string,
  now = new Date(),
): Promise<StartResult> {
  const [limit, estimatedCost, budget, aiConfig] = await Promise.all([
    getSetting('interview_limit_per_student'),
    getSetting('interview_estimated_cost'),
    getSetting('monthly_budget'),
    getSetting('ai_config'),
  ]);

  await getBoss();
  return getDb().$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${studentId}::uuid AND role = 'student' FOR UPDATE`;
    if (locked.length === 0) return { kind: 'position_unavailable' };

    const open = await tx.interview.findFirst({
      where: { studentId, status: { in: [...UNFINISHED] } },
    });
    if (open) {
      const current = open.status === 'in_progress' ? await syncInterview(tx, open.id, now) : open;
      if (isUnfinished(current.status)) return { kind: 'existing', id: current.id };
    }

    const used = await tx.interview.count({ where: { studentId, countsTowardLimit: true } });
    if (used >= limit) return { kind: 'limit_reached', used, limit };

    await lockKey(tx, BUDGET_LOCK);
    if (pausesNewInterviews(aiConfig, await monthlySpend(tx, now), budget)) {
      return { kind: 'budget_paused' };
    }

    const student = await tx.user.findUniqueOrThrow({ where: { id: studentId } });
    const position = z.uuid().safeParse(positionId).success
      ? await tx.position.findFirst({
          where: { id: positionId, ...studentPositionScope(student.departmentId) },
          include: { currentVersion: true, category: true },
        })
      : null;
    if (!position?.currentVersion) return { kind: 'position_unavailable' };

    const rules = await ensureCurrentGlobalRules(tx);
    // 職位自訂 → 類別 → 全站預設；記下那套此刻的目前版本，之後改評分設定不影響這一場。
    const scheme = await scoringVersionForInterview(tx, {
      positionSetId: position.currentVersion.scoringSetId,
      categorySetId: position.category.scoringSetId,
    });
    const created = await tx.interview.create({
      data: {
        studentId,
        positionVersionId: position.currentVersion.id,
        typeRatioUsed: effectiveTypeRatio(
          contentFromRow(position.currentVersion),
          position.category,
        ),
        // 類別必問題在背景出題時才用到；先記下，開始之後改類別也不影響這一場。
        categoryMustAskUsed: parseMustAsk(position.category.mustAsk),
        globalRuleVersionId: rules.id,
        scoringSchemeId: scheme.id,
        status: 'generating',
        estimatedCost,
        startedAt: now,
      },
    });
    return { kind: 'started', id: created.id };
  });
}
