import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { loadRouterDeps } from '@/server/ai/deps';
import { scoreAnswers } from '@/server/ai/score';
import type { RouterDeps } from '@/server/ai/router';
import type { Actor } from '@/server/auth/actor';
import { enqueueEmail, getBoss, SCORE_INTERVIEW_QUEUE_OPTIONS } from '@/server/jobs/queue';
import { interviewScope } from '@/server/repos/scope';
import { requireUuid } from '@/server/services/ids';
import { lockInterview, transitionInterview } from '@/server/services/interview-state';
import { activeMaskRules } from '@/server/services/pii-rules';
import { computeTotal } from '@/shared/ai/scoring';
import { maskText } from '@/shared/pii/mask';
import { contentFromRow } from '@/shared/positions/content';
import type { AiConfig } from '@/shared/schemas/ai';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

/** 'failed' 代表這一次嘗試沒有評出結果（模型失敗、輸出無效、預算已滿），是否重試由背景工作決定。 */
export type ScoringAttempt = 'scored' | 'failed' | 'skipped';

const MARGIN_MS = 60_000;
const ATTEMPTS = SCORE_INTERVIEW_QUEUE_OPTIONS.retryLimit + 1;
const ROUNDS_PER_STEP = 2;
const RETRY_WAIT_MS =
  SCORE_INTERVIEW_QUEUE_OPTIONS.retryDelay *
  (2 ** SCORE_INTERVIEW_QUEUE_OPTIONS.retryLimit - 1) *
  1000;

export function scoringTimeoutMs(config: AiConfig): number {
  const seconds = config.routes.scoring.steps.reduce((sum, s) => sum + s.timeoutSeconds, 0);
  return seconds * ATTEMPTS * ROUNDS_PER_STEP * 1000 + RETRY_WAIT_MS + MARGIN_MS;
}

/**
 * SCO-09：評分失敗的面試通知每一位啟用中的超級管理員。
 * 只有真的把狀態從 scoring 改掉的那一方才寄信，所以評分工作與掃描工作搶著處理也只會寄一次。
 */
export async function failScoring(interviewId: string): Promise<boolean> {
  await getBoss();
  return getDb().$transaction(async (tx) => {
    const won = await transitionInterview(tx, interviewId, 'scoring', 'score_failed');
    if (!won) return false;
    const admins = await tx.user.findMany({
      where: { role: 'super_admin', status: 'active', emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    for (const a of admins) await enqueueEmail({ kind: 'scoring_failed', userId: a.id }, tx);
    return true;
  });
}

/**
 * 評分背景工作的一次嘗試：面試不在 scoring 就什麼都不做，所以重複送達、重試或和掃描工作撞在一起都安全。
 * 先遮蔽個資（INT-04），只把遮蔽後的回答交給模型；成功時分數、每題回饋、總評、總分、提示詞與模型
 * 與狀態變更在同一個交易內寫入。
 */
export async function scoreForInterview(
  interviewId: string,
  deps?: RouterDeps,
): Promise<ScoringAttempt> {
  const db = getDb();
  const interview = await db.interview.findUnique({
    where: { id: interviewId },
    include: {
      positionVersion: { include: { position: { include: { category: true } } } },
      scoringScheme: { include: { dimensions: true } },
      questions: { orderBy: { seq: 'asc' }, include: { answer: true } },
    },
  });
  if (interview?.status !== 'scoring') return 'skipped';

  const rules = await activeMaskRules(db);
  const answers = [];
  for (const q of interview.questions) {
    const masked = maskText(q.answer?.rawText ?? '', rules);
    if (q.answer) {
      await db.answer.update({ where: { id: q.answer.id }, data: { maskedText: masked } });
    }
    answers.push({ seq: q.seq, question: q.content, answer: masked });
  }

  const dimensions = interview.scoringScheme.dimensions.toSorted(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  const version = interview.positionVersion;
  const outcome = await scoreAnswers(
    deps ?? (await loadRouterDeps({ interviewId })),
    {
      dimensions,
      position: { ...contentFromRow(version), categoryName: version.position.category.name },
      answers,
    },
    { interviewId },
  );
  if (outcome.kind !== 'ok') return 'failed';

  const { result } = outcome;
  const scored = dimensions.map((d, i) => ({ dimension: d, ...result.dimensions[i]! }));
  const totalScore = computeTotal(
    scored.map((s) => ({ score: s.score, weight: Number(s.dimension.weight) })),
  );

  return db.$transaction(async (tx) => {
    const won = await transitionInterview(tx, interviewId, 'scoring', 'scored', {
      totalScore,
      feedbackSummary: result.summary,
      scoringPromptText: outcome.promptText,
      scoringModelName: outcome.modelName,
    });
    if (!won) return 'skipped';
    await tx.interviewScore.deleteMany({ where: { interviewId } });
    await tx.interviewScore.createMany({
      data: scored.map((s) => ({
        interviewId,
        dimensionId: s.dimension.id,
        score: s.score,
        comment: s.comment,
        source: 'ai' as const,
      })),
    });
    for (const q of interview.questions) {
      if (!q.answer) continue;
      const feedback = result.questions.find((f) => f.seq === q.seq)!.feedback;
      await tx.answer.update({ where: { id: q.answer.id }, data: { feedback } });
    }
    return 'scored';
  });
}

const NOT_FOUND = '找不到這場面試。';

/**
 * SCO-09：管理員對評分失敗的面試按「重新評分」。兩種管理員都只能處理範圍內的面試（他系的回 404），
 * 只有 score_failed 能重新評分；狀態改回 scoring 與排入評分工作在同一個交易內。
 */
export async function rescoreInterview(actor: Admin, id: string, ctx: { ip: string }) {
  requireUuid(id, NOT_FOUND);
  await getBoss();
  await getDb().$transaction(async (tx) => {
    const visible = await tx.interview.findFirst({
      where: { id, ...interviewScope(actor) },
      include: { student: { select: { departmentId: true } } },
    });
    if (!visible) throw new AppError('not_found', NOT_FOUND);
    const locked = await lockInterview(tx, id);
    if (locked?.status !== 'score_failed') {
      throw new AppError(
        'conflict',
        '只有評分失敗的面試可以重新評分，這場面試的狀態已經改變，請重新整理頁面。',
      );
    }
    if (!(await transitionInterview(tx, id, 'score_failed', 'scoring'))) {
      throw new AppError('conflict', '這場面試的狀態剛被改變，請重新整理頁面。');
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'interview.rescore',
      targetType: 'interview',
      targetId: id,
      departmentId: visible.student?.departmentId ?? visible.archivedDepartmentId ?? undefined,
      before: { status: 'score_failed' },
      after: { status: 'scoring' },
      ip: ctx.ip,
    });
  });
}
