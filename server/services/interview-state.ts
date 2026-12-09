import type { Prisma } from '@/server/generated/prisma/client';
import { enqueueScoring } from '@/server/jobs/queue';
import { canTransition, type InterviewStatus } from '@/shared/interviews/status';

type Tx = Prisma.TransactionClient;

/**
 * 面試狀態唯一的寫入口：只在目前狀態仍是 from 時才更新。回傳 false 代表有人先改了，
 * 呼叫端要重新讀取。不在 TRANSITIONS 表上的轉換是程式錯誤，直接丟出例外。
 * guard 是額外的條件（評分用它要求輪次相符）。
 * 所有通往評分中的路徑（送出最後一題、逾時自動送出、重新評分）都經過這裡，所以評分工作也在這裡排入，
 * 與狀態變更在同一個交易內；呼叫端要先 await getBoss()。
 */
export async function transitionInterview(
  tx: Tx,
  id: string,
  from: InterviewStatus,
  to: InterviewStatus,
  data: Omit<Prisma.InterviewUpdateManyMutationInput, 'status' | 'scoringRound'> = {},
  guard: Prisma.InterviewWhereInput = {},
): Promise<boolean> {
  if (!canTransition(from, to)) throw new Error(`面試狀態不能從 ${from} 轉成 ${to}`);
  const { count } = await tx.interview.updateMany({
    where: { ...guard, id, status: from },
    data: { ...data, status: to, ...(to === 'scoring' && { scoringRound: { increment: 1 } }) },
  });
  if (count !== 1) return false;
  if (to === 'scoring') {
    const { scoringRound } = await tx.interview.findUniqueOrThrow({
      where: { id },
      select: { scoringRound: true },
    });
    await enqueueScoring({ interviewId: id, round: scoringRound }, tx);
  }
  return true;
}

/** 鎖住面試列直到交易結束；學生端查詢同時帶上 studentId，不是本人就和不存在一樣。 */
export async function lockInterview(tx: Tx, id: string, studentId?: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM interviews
    WHERE id = ${id}::uuid AND (${studentId ?? null}::uuid IS NULL OR student_id = ${studentId ?? null}::uuid)
    FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.interview.findUniqueOrThrow({ where: { id } });
}
