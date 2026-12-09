import type { Prisma } from '@/server/generated/prisma/client';
import { lockInterview, transitionInterview } from '@/server/services/interview-state';
import { getSetting } from '@/server/settings/service';

type Tx = Prisma.TransactionClient;

/** 截止時間 = 第一次顯示的時間 + 每題回答時間；還沒顯示過的題目沒有截止時間（INT-08）。 */
export function answerDeadline(shownAt: Date | null, limitSeconds: number): Date | null {
  return shownAt ? new Date(shownAt.getTime() + limitSeconds * 1000) : null;
}

/**
 * 面試狀態唯一的推進點（TRD §6「續答與中途放棄」），重複執行結果相同：
 * 鎖住面試列後，把已過截止的目前題目以截止前最後的暫存自動送出，一直處理到沒有逾時的題目；
 * 最後一題送出就進入評分；否則超過續答期限就標為中途放棄。
 * 截止時間只算到續答期限為止，期限內做不完的一律放棄，結果不看這次同步是學生的請求還是掃描先到。
 * 下一題的 shown_at 不在這裡寫，等學生的畫面真的顯示它。
 */
export async function syncInterview(tx: Tx, id: string, now: Date) {
  const locked = await lockInterview(tx, id);
  if (!locked) throw new Error(`找不到面試 ${id}`);
  if (locked.status !== 'in_progress') return locked;

  const [limitSeconds, resumeHours] = await Promise.all([
    getSetting('answer_time_limit_seconds', tx),
    getSetting('interview_resume_hours', tx),
  ]);
  const resumeCutoff = new Date(locked.startedAt.getTime() + resumeHours * 3_600_000);
  const upTo = now < resumeCutoff ? now : resumeCutoff;
  const questions = await tx.interviewQuestion.findMany({
    where: { interviewId: id },
    orderBy: { seq: 'asc' },
    include: { answer: true },
  });
  const pending = questions.filter((q) => !q.answer?.submittedAt);

  let lastDeadline: Date | null = null;
  for (let q = pending[0]; q; q = pending[0]) {
    const deadline = answerDeadline(q.shownAt, limitSeconds);
    if (!deadline || deadline > upTo) break;
    const draft =
      q.answer?.draftSavedAt && q.answer.draftSavedAt <= deadline ? q.answer.rawText : '';
    const data = { rawText: draft, autoSubmitted: true, submittedAt: deadline };
    await tx.answer.upsert({
      where: { questionId: q.id },
      create: { questionId: q.id, ...data },
      update: data,
    });
    lastDeadline = deadline;
    pending.shift();
  }

  if (pending.length === 0) {
    await transitionInterview(tx, id, 'in_progress', 'scoring', {
      finishedAt: lastDeadline ?? upTo,
    });
  } else if (now >= resumeCutoff) {
    await transitionInterview(tx, id, 'in_progress', 'abandoned');
  }
  return tx.interview.findUniqueOrThrow({ where: { id } });
}
