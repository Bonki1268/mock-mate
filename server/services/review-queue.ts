import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { interviewScope } from '@/server/repos/scope';
import { requireUuid } from '@/server/services/ids';
import { lockInterview } from '@/server/services/interview-state';
import { parseFlagReasons } from '@/shared/interviews/flags';
import type { ReviewQueueQuery, ReviewUpdate } from '@/shared/schemas/review';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const NOT_FOUND = '找不到這場面試。';
const flagged: Prisma.InterviewWhereInput = { reviewStatus: { in: ['pending', 'reviewed'] } };

/** 待檢視的數量，顯示在選單上；範圍與清單相同（系所管理員只算本系）。 */
export function countPendingReviews(actor: Admin): Promise<number> {
  return getDb().interview.count({
    where: { AND: [interviewScope(actor), { reviewStatus: 'pending' }] },
  });
}

/** SCO-08：待檢視清單。未處理的在前，已檢視的在後，各自新的在前。 */
export async function listReviewQueue(actor: Admin, query: ReviewQueueQuery) {
  const where: Prisma.InterviewWhereInput = { AND: [interviewScope(actor), flagged] };
  const db = getDb();
  const [rows, total, pending] = await Promise.all([
    db.interview.findMany({
      where,
      include: {
        student: { select: { email: true, department: { select: { name: true } } } },
        positionVersion: { select: { name: true } },
      },
      // review_status 的列舉順序是 none、pending、reviewed，遞增就是未處理在前。
      orderBy: [{ reviewStatus: 'asc' }, { finishedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.interview.count({ where }),
    countPendingReviews(actor),
  ]);
  return {
    total,
    pending,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((r) => ({
      id: r.id,
      reviewStatus: r.reviewStatus as 'pending' | 'reviewed',
      excludedFromStats: r.excludedFromStats,
      studentEmail: r.student?.email ?? null,
      departmentName: r.student?.department?.name ?? null,
      positionName: r.positionVersion.name,
      totalScore: r.totalScore === null ? null : Number(r.totalScore),
      finishedAt: r.finishedAt,
      flagReasons: parseFlagReasons(r.flagReasons),
    })),
  };
}

/**
 * SCO-08：標示已檢視、留備註、切換「排除在統計之外」。只有被標記過的面試可以處理，他系的回 404；
 * 不能修改分數。每次修改都寫入操作日誌。
 */
export async function updateReview(
  actor: Admin,
  id: string,
  patch: ReviewUpdate,
  ctx: { ip: string },
) {
  requireUuid(id, NOT_FOUND);
  await getDb().$transaction(async (tx) => {
    const visible = await tx.interview.findFirst({
      where: { AND: [interviewScope(actor), { id }] },
      include: { student: { select: { departmentId: true } } },
    });
    if (!visible) throw new AppError('not_found', NOT_FOUND);
    const before = await lockInterview(tx, id);
    if (!before || before.reviewStatus === 'none') {
      throw new AppError('conflict', '這場面試沒有被標記為待檢視。');
    }
    const after = await tx.interview.update({
      where: { id },
      data: {
        ...(patch.reviewNote !== undefined && { reviewNote: patch.reviewNote || null }),
        ...(patch.excludedFromStats !== undefined && {
          excludedFromStats: patch.excludedFromStats,
        }),
        ...(patch.reviewed && { reviewStatus: 'reviewed', reviewedBy: actor.userId }),
      },
    });
    const view = (r: typeof before) => ({
      reviewStatus: r.reviewStatus,
      reviewNote: r.reviewNote,
      excludedFromStats: r.excludedFromStats,
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'interview.review',
      targetType: 'interview',
      targetId: id,
      departmentId: visible.student?.departmentId ?? visible.archivedDepartmentId ?? undefined,
      before: view(before),
      after: view(after),
      ip: ctx.ip,
    });
  });
}
