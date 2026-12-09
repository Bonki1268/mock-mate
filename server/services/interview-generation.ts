import { getDb } from '@/server/db';
import { loadRouterDeps } from '@/server/ai/deps';
import { generateQuestionSet } from '@/server/ai/generate';
import type { RouterDeps } from '@/server/ai/router';
import { enqueueEmail } from '@/server/jobs/queue';
import { rulesContent } from '@/server/services/global-rules';
import { transitionInterview } from '@/server/services/interview-state';
import { getSetting } from '@/server/settings/service';
import { contentFromRow } from '@/shared/positions/content';

export type GenerationResult = 'in_progress' | 'system_failed' | 'skipped';

/**
 * INT-09：出題失敗的場次退回佔用的次數，並通知每一位啟用中的超級管理員。
 * 信件工作和狀態變更在同一個交易裡寫入，不會只改狀態卻漏寄；只有真的把狀態從 generating 改掉的那一方才寄信，
 * 所以出題工作與掃描工作搶著處理也只會寄一次。
 */
export async function failGeneration(interviewId: string): Promise<boolean> {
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
    include: { positionVersion: { include: { position: true } }, globalRuleVersion: true },
  });
  if (interview?.status !== 'generating') return 'skipped';
  await db.interview.updateMany({
    where: { id: interviewId, status: 'generating' },
    data: { generationStartedAt: new Date() },
  });

  const version = interview.positionVersion;
  const outcome = await generateQuestionSet(deps ?? (await loadRouterDeps({ interviewId })), {
    purpose: 'question',
    interviewId,
    categoryId: version.position.categoryId,
    position: contentFromRow(version),
    rules: rulesContent(interview.globalRuleVersion),
    modelCheck: await getSetting('banned_check_with_model'),
  });
  if (outcome.kind === 'system_failed') {
    return (await failGeneration(interviewId)) ? 'system_failed' : 'skipped';
  }

  return db.$transaction(async (tx) => {
    const won = await transitionInterview(tx, interviewId, 'generating', 'in_progress', {
      promptText: outcome.promptText,
      modelName: outcome.modelName,
      usedFallback: outcome.source === 'fallback',
    });
    if (!won) return 'skipped';
    await tx.interviewQuestion.createMany({
      data: outcome.questions.map((q, i) => ({
        interviewId,
        seq: i + 1,
        questionTypeId: q.questionTypeId,
        content: q.content,
        source: outcome.source,
      })),
    });
    return 'in_progress';
  });
}
