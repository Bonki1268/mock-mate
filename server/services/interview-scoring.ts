import { getDb } from '@/server/db';
import type { Prisma } from '@/server/generated/prisma/client';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { loadRouterDeps } from '@/server/ai/deps';
import { scoreAnswers } from '@/server/ai/score';
import type { RouterDeps } from '@/server/ai/router';
import type { Actor } from '@/server/auth/actor';
import { enqueueEmail, getBoss, type ScoreInterviewJob } from '@/server/jobs/queue';
import { interviewScope } from '@/server/repos/scope';
import { requireUuid } from '@/server/services/ids';
import { lockInterview, transitionInterview } from '@/server/services/interview-state';
import { normalizeAnswer } from '@/shared/security/normalize';
import { detectInjectionFlags, detectScoreAnomalies } from '@/server/services/interview-flags';
import { activeMaskRules } from '@/server/services/pii-rules';
import { getSetting } from '@/server/settings/service';
import { computeTotal } from '@/shared/ai/scoring';
import { maskText } from '@/shared/pii/mask';
import { contentFromRow } from '@/shared/positions/content';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

/** 'failed' 代表這一次嘗試沒有評出結果（模型失敗、輸出無效、預算已滿），是否重試由背景工作決定。 */
export type ScoringAttempt = 'scored' | 'failed' | 'skipped';

/** 學生被刪除或保存期限到了的面試已經匿名化，評分結果不能再寫回去。 */
const STILL_HAS_STUDENT = { studentId: { not: null } } satisfies Prisma.InterviewWhereInput;

/**
 * SCO-09：評分失敗的面試通知每一位啟用中的超級管理員。
 * 只有真的把狀態從 scoring 改掉的那一方才寄信，所以評分工作與掃描工作搶著處理也只會寄一次；
 * 輪次不符的舊工作改不到已經重新評分的面試。
 */
export async function failScoring({ interviewId, round }: ScoreInterviewJob): Promise<boolean> {
  await getBoss();
  return getDb().$transaction(async (tx) => {
    const won = await transitionInterview(tx, interviewId, 'scoring', 'score_failed', undefined, {
      scoringRound: round,
    });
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
 * 評分背景工作的一次嘗試：面試不在 scoring、或已經重新評分（輪次不符）就什麼都不做，所以重複送達、重試或和掃描工作撞在一起都安全。
 * 先正規化（SEC-02）再遮蔽個資（INT-04），接著偵測注入（SEC-03），只把遮蔽後的回答交給模型；成功時分數、每題回饋、總評、總分、提示詞與模型
 * 與狀態變更在同一個交易內寫入；有任何標記原因（注入、分數異常）時，同一個交易內把面試標為待檢視並寫入操作日誌（SEC-04）。
 */
export async function scoreForInterview(
  { interviewId, round }: ScoreInterviewJob,
  deps?: RouterDeps,
): Promise<ScoringAttempt> {
  const db = getDb();
  const interview = await db.interview.findUnique({
    where: { id: interviewId },
    include: {
      student: { select: { departmentId: true } },
      positionVersion: { include: { position: { include: { category: true } } } },
      scoringScheme: { include: { dimensions: true } },
      questions: { orderBy: { seq: 'asc' }, include: { answer: true } },
    },
  });
  if (interview?.status !== 'scoring' || interview.scoringRound !== round) return 'skipped';

  const rules = await activeMaskRules(db);
  const maxChars = await getSetting('answer_max_chars', db);
  // 儲存時已經正規化過；這裡再做一次，讓舊資料與設定上限被調低之後的回答也一樣，且遮蔽比對到的是正規化後的文字（SEC-02）。
  const normalized = interview.questions.map((q) => ({
    seq: q.seq,
    text: normalizeAnswer(q.answer?.rawText ?? '', maxChars),
  }));
  const masked = normalized.map((a) => ({ seq: a.seq, text: maskText(a.text, rules) }));

  const routerDeps = deps ?? (await loadRouterDeps({ interviewId }));
  // SEC-03：偵測只標記，不改變也不阻擋評分；偵測用的是送給模型的那份文字。
  const injection = await detectInjectionFlags(db, routerDeps, masked, { interviewId });
  const answers = [];
  for (const q of interview.questions) {
    const text = masked.find((a) => a.seq === q.seq)!.text;
    if (q.answer) {
      await db.answer.updateMany({
        where: { id: q.answer.id, question: { interview: STILL_HAS_STUDENT } },
        data: { maskedText: text, injectionRisk: injection.risks.get(q.seq) ?? null },
      });
    }
    answers.push({ seq: q.seq, question: q.content, answer: text });
  }

  const dimensions = interview.scoringScheme.dimensions.toSorted(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  const version = interview.positionVersion;
  const outcome = await scoreAnswers(
    routerDeps,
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

  const reasons = [
    ...injection.reasons,
    ...(await detectScoreAnomalies(db, {
      interviewId,
      positionId: version.positionId,
      totalScore,
      answers: normalized,
    })),
  ];

  return db.$transaction(async (tx) => {
    const won = await transitionInterview(
      tx,
      interviewId,
      'scoring',
      'scored',
      {
        totalScore,
        feedbackSummary: result.summary,
        scoringPromptText: outcome.promptText,
        scoringModelName: outcome.modelName,
        flagReasons: reasons,
        ...(reasons.length > 0 && { reviewStatus: 'pending' }),
      },
      { scoringRound: round, ...STILL_HAS_STUDENT },
    );
    if (!won) return 'skipped';
    if (reasons.length === 0) {
      // 重新評分這一輪沒有標記：上一輪留下的待處理退回 none；已檢視的與「排除在統計之外」都是管理員的決定，不動。
      await tx.interview.updateMany({
        where: { id: interviewId, reviewStatus: 'pending' },
        data: { reviewStatus: 'none' },
      });
    } else {
      await writeAudit(tx, {
        actorId: null,
        action: 'interview.flag',
        targetType: 'interview',
        targetId: interviewId,
        departmentId:
          interview.student?.departmentId ?? interview.archivedDepartmentId ?? undefined,
        after: { kinds: reasons.map((r) => r.kind) },
        ip: 'system',
      });
    }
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
    if (locked?.studentId === null) {
      throw new AppError('conflict', '這場面試已經匿名化，不能重新評分。');
    }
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
