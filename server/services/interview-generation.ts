import { getDb } from '@/server/db';
import { loadRouterDeps } from '@/server/ai/deps';
import { generateQuestionSet } from '@/server/ai/generate';
import type { RouterDeps } from '@/server/ai/router';
import { enqueueEmail, getBoss } from '@/server/jobs/queue';
import { rulesContent } from '@/server/services/global-rules';
import { transitionInterview } from '@/server/services/interview-state';
import { getSetting } from '@/server/settings/service';
import {
  contentFromRow,
  effectiveFeaturedCount,
  parseMustAsk,
  TypeRatioJson,
} from '@/shared/positions/content';

export type GenerationResult = 'in_progress' | 'system_failed' | 'skipped';

/**
 * INT-09：出題失敗的場次退回佔用的次數，並通知每一位啟用中的超級管理員。
 * 只有真的把狀態從 generating 改掉的那一方才寄信，所以出題工作與掃描工作搶著處理也只會寄一次。
 */
export async function failGeneration(interviewId: string): Promise<boolean> {
  // 第一次啟動佇列要建立連線與佇列，不能佔用交易的逾時與面試列的鎖。
  await getBoss();
  return getDb().$transaction(async (tx) => {
    const won = await transitionInterview(tx, interviewId, 'generating', 'system_failed', {
      countsTowardLimit: false,
    });
    if (!won) return false;
    const admins = await tx.user.findMany({
      where: { role: 'super_admin', status: 'active', emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    for (const a of admins) await enqueueEmail({ kind: 'generation_failed', userId: a.id }, tx);
    return true;
  });
}

/**
 * 出題背景工作的內容：面試不在 generating 就什麼都不做，所以重複送達、重試或和掃描工作撞在一起都安全。
 * 用面試開始時記下的職位版本與全域規則版本出題，結果一次寫入（題目、提示詞、模型、是否備用題）。
 */
export async function generateForInterview(
  interviewId: string,
  deps?: RouterDeps,
): Promise<GenerationResult> {
  const db = getDb();
  const interview = await db.interview.findUnique({
    where: { id: interviewId },
    include: {
      positionVersion: { include: { position: { include: { category: true } } } },
      globalRuleVersion: true,
    },
  });
  if (interview?.status !== 'generating') return 'skipped';
  const stamped = await db.interview.updateMany({
    where: { id: interviewId, status: 'generating' },
    data: { generationStartedAt: new Date() },
  });
  // 讀取之後才被掃描工作判定失敗，就不再花錢出題。
  if (stamped.count === 0) return 'skipped';

  const version = interview.positionVersion;
  const content = contentFromRow(version);
  const outcome = await generateQuestionSet(deps ?? (await loadRouterDeps({ interviewId })), {
    purpose: 'question',
    interviewId,
    categoryId: version.position.categoryId,
    // 用開始時記下的比例與類別必問題：類別在開始之後才改，也不影響這一場。
    position: { ...content, typeRatio: TypeRatioJson.parse(interview.typeRatioUsed) },
    fixed: {
      categoryMustAsk: parseMustAsk(interview.categoryMustAskUsed),
      mustAsk: content.mustAsk,
      featuredCount: effectiveFeaturedCount(content, version.position.category),
    },
    rules: rulesContent(interview.globalRuleVersion),
    modelCheck: await getSetting('banned_check_with_model'),
  });
  if (outcome.kind === 'system_failed') {
    return (await failGeneration(interviewId)) ? 'system_failed' : 'skipped';
  }

  return db.$transaction(async (tx) => {
    // 出題途中學生被刪除的面試已經匿名化，題目與提示詞不寫回去。
    const won = await transitionInterview(
      tx,
      interviewId,
      'generating',
      'in_progress',
      {
        promptText: outcome.promptText,
        modelName: outcome.modelName,
        usedFallback: outcome.source === 'fallback',
      },
      { studentId: { not: null } },
    );
    if (!won) return 'skipped';
    await tx.interviewQuestion.createMany({
      data: outcome.questions.map((q, i) => ({
        interviewId,
        seq: i + 1,
        questionTypeId: q.questionTypeId,
        content: q.content,
        source: q.source,
      })),
    });
    return 'in_progress';
  });
}
