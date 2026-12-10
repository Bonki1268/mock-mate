import { writeAudit } from '@/server/audit';
import { getDb } from '@/server/db';
import type { Prisma } from '@/server/generated/prisma/client';
import { getSetting } from '@/server/settings/service';

const DAY_MS = 86_400_000;
const DEFAULT_BATCH = 500;

/** 進行中的面試還會寫入回答與分數，不能在中途匿名化。 */
const SETTLED_STATUSES = ['scored', 'score_failed', 'abandoned', 'system_failed'] as const;

const ANONYMIZED_NOTE = JSON.stringify('[已匿名化]');

/**
 * 匿名化這些面試（OPS-01、ACC-12）：記下學生當時的系所與屆別、解除與學生的關聯，
 * 清掉回答文字、回饋、評語、備註與提示詞，操作日誌裡的檢視備註換成 [已匿名化]；分數、總分、狀態、職位版本留著供統計。
 * 已經匿名化的面試（沒有學生）不會被選中，重跑不會改變結果。
 */
export async function anonymizeInterviews(
  tx: Prisma.TransactionClient,
  interviewIds: string[],
): Promise<number> {
  if (interviewIds.length === 0) return 0;
  await tx.$executeRaw`
    UPDATE answers SET raw_text = '', masked_text = '', feedback = NULL, updated_at = now()
    WHERE question_id IN (
      SELECT q.id FROM interview_questions q
      JOIN interviews i ON i.id = q.interview_id
      WHERE i.id = ANY(${interviewIds}::uuid[]))`;
  await tx.$executeRaw`
    UPDATE interview_scores SET comment = NULL, updated_at = now()
    WHERE interview_id IN (
      SELECT id FROM interviews WHERE id = ANY(${interviewIds}::uuid[]))`;
  await tx.$executeRaw`
    UPDATE audit_logs SET
      before = CASE WHEN jsonb_typeof(before -> 'reviewNote') = 'string'
        THEN jsonb_set(before, '{reviewNote}', ${ANONYMIZED_NOTE}::jsonb) ELSE before END,
      after = CASE WHEN jsonb_typeof(after -> 'reviewNote') = 'string'
        THEN jsonb_set(after, '{reviewNote}', ${ANONYMIZED_NOTE}::jsonb) ELSE after END,
      updated_at = now()
    WHERE action = 'interview.review' AND target_id = ANY(${interviewIds}::uuid[])`;
  return tx.$executeRaw`
    UPDATE interviews i SET
      archived_department_id = u.department_id,
      archived_cohort_id = u.cohort_id,
      student_id = NULL,
      prompt_text = NULL,
      scoring_prompt_text = NULL,
      feedback_summary = NULL,
      rating_comment = NULL,
      review_note = NULL,
      updated_at = now()
    FROM users u
    WHERE i.student_id = u.id AND i.id = ANY(${interviewIds}::uuid[])`;
}

export type RetentionResult = { anonymizedInterviews: number; deletedStudents: number };

/**
 * 每日的保存期限工作（OPS-01）：超過 retention_days 的面試匿名化；沒有任何面試、
 * 而且 retention_days 內沒有登入過的學生帳號刪除。分批處理、重跑安全，整次只寫一筆摘要的操作日誌。
 */
export async function runRetention(
  now = new Date(),
  batchSize = DEFAULT_BATCH,
): Promise<RetentionResult> {
  const db = getDb();
  const retentionDays = await getSetting('retention_days');
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);

  let anonymizedInterviews = 0;
  for (;;) {
    const batch = await db.interview.findMany({
      where: {
        studentId: { not: null },
        startedAt: { lt: cutoff },
        status: { in: [...SETTLED_STATUSES] },
      },
      select: { id: true },
      orderBy: { startedAt: 'asc' },
      take: batchSize,
    });
    if (batch.length === 0) break;
    anonymizedInterviews += await db.$transaction((tx) =>
      anonymizeInterviews(
        tx,
        batch.map((b) => b.id),
      ),
    );
  }

  let deletedStudents = 0;
  for (;;) {
    const batch = await db.user.findMany({
      where: {
        role: 'student',
        createdAt: { lt: cutoff },
        OR: [{ lastLoginAt: null }, { lastLoginAt: { lt: cutoff } }],
        interviews: { none: {} },
        sessions: { none: { lastSeenAt: { gte: cutoff } } },
      },
      select: { id: true },
      take: batchSize,
    });
    if (batch.length === 0) break;
    const { count } = await db.user.deleteMany({
      where: { id: { in: batch.map((b) => b.id) }, interviews: { none: {} } },
    });
    deletedStudents += count;
    if (count === 0) break;
  }

  await db.$transaction((tx) =>
    writeAudit(tx, {
      actorId: null,
      action: 'retention.run',
      targetType: 'retention',
      after: { retentionDays, cutoff: cutoff.toISOString(), anonymizedInterviews, deletedStudents },
      ip: 'system',
    }),
  );
  return { anonymizedInterviews, deletedStudents };
}
