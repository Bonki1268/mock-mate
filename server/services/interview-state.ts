import type { Prisma } from '@/server/generated/prisma/client';
import { canTransition, type InterviewStatus } from '@/shared/interviews/status';

type Tx = Prisma.TransactionClient;

/**
 * 面試狀態唯一的寫入口：只在目前狀態仍是 from 時才更新。回傳 false 代表有人先改了，
 * 呼叫端要重新讀取。不在 TRANSITIONS 表上的轉換是程式錯誤，直接丟出例外。
 */
export async function transitionInterview(
  tx: Tx,
  id: string,
  from: InterviewStatus,
  to: InterviewStatus,
  data: Omit<Prisma.InterviewUpdateManyMutationInput, 'status'> = {},
): Promise<boolean> {
  if (!canTransition(from, to)) throw new Error(`面試狀態不能從 ${from} 轉成 ${to}`);
  const { count } = await tx.interview.updateMany({
    where: { id, status: from },
    data: { ...data, status: to },
  });
  return count === 1;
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
