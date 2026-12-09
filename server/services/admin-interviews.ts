import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { interviewScope } from '@/server/repos/scope';
import { requireUuid } from '@/server/services/ids';
import type { InterviewListQuery } from '@/shared/schemas/admin';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const NOT_FOUND = '找不到這場面試。';

/** 所有面試紀錄的查詢都從這裡開始：範圍條件一律套上 interviewScope，他系的面試查不到就是 404。 */
const scoped = (actor: Admin, extra: Prisma.InterviewWhereInput): Prisma.InterviewWhereInput => ({
  AND: [interviewScope(actor), extra],
});

const include = {
  student: { select: { email: true, department: { select: { name: true } } } },
  positionVersion: { select: { name: true, versionNo: true, positionId: true } },
} as const;

/** INT-06：面試紀錄清單，可依狀態與職位篩選，新的在前。 */
export async function listAdminInterviews(actor: Admin, query: InterviewListQuery) {
  const where = scoped(actor, {
    ...(query.status ? { status: query.status } : {}),
    ...(query.positionId ? { positionVersion: { positionId: query.positionId } } : {}),
  });
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.interview.findMany({
      where,
      include,
      orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.interview.count({ where }),
  ]);
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((r) => ({
      id: r.id,
      status: r.status,
      studentEmail: r.student?.email ?? null,
      departmentName: r.student?.department?.name ?? null,
      positionName: r.positionVersion.name,
      startedAt: r.startedAt,
      totalScore: r.totalScore === null ? null : Number(r.totalScore),
    })),
  };
}

/** 篩選用的職位清單：範圍內有面試紀錄的職位，名稱取最新的版本。 */
export async function listInterviewPositions(actor: Admin) {
  const versions = await getDb().positionVersion.findMany({
    where: { interviews: { some: interviewScope(actor) } },
    select: { positionId: true, name: true },
    orderBy: { versionNo: 'desc' },
  });
  const latest = new Map<string, string>();
  for (const v of versions) if (!latest.has(v.positionId)) latest.set(v.positionId, v.name);
  return [...latest]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW'));
}

/** 面試詳情：題目、原始與遮蔽後的回答、各維度分數、回饋、總評、兩份提示詞與模型名稱。 */
export async function getAdminInterview(actor: Admin, id: string) {
  requireUuid(id, NOT_FOUND);
  const row = await getDb().interview.findFirst({
    where: scoped(actor, { id }),
    include: {
      ...include,
      scoringScheme: { include: { dimensions: true } },
      scores: true,
      questions: { orderBy: { seq: 'asc' }, include: { answer: true } },
    },
  });
  if (!row) throw new AppError('not_found', NOT_FOUND);

  const scoreOf = new Map(row.scores.map((s) => [s.dimensionId, s]));
  return {
    id: row.id,
    status: row.status,
    studentEmail: row.student?.email ?? null,
    departmentName: row.student?.department?.name ?? null,
    positionName: row.positionVersion.name,
    positionVersionNo: row.positionVersion.versionNo,
    schemeVersionNo: row.scoringScheme.versionNo,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    usedFallback: row.usedFallback,
    totalScore: row.totalScore === null ? null : Number(row.totalScore),
    summary: row.feedbackSummary,
    rating: row.rating,
    ratingComment: row.ratingComment,
    generationPrompt: row.promptText,
    generationModel: row.modelName,
    scoringPrompt: row.scoringPromptText,
    scoringModel: row.scoringModelName,
    dimensions: row.scoringScheme.dimensions
      .toSorted((a, b) => a.sortOrder - b.sortOrder)
      .map((d) => ({
        name: d.name,
        weight: Number(d.weight),
        score: scoreOf.has(d.id) ? Number(scoreOf.get(d.id)!.score) : null,
        comment: scoreOf.get(d.id)?.comment ?? null,
      })),
    questions: row.questions.map((q) => ({
      seq: q.seq,
      content: q.content,
      source: q.source,
      rawAnswer: q.answer?.rawText ?? '',
      maskedAnswer: q.answer?.maskedText ?? '',
      autoSubmitted: q.answer?.autoSubmitted ?? false,
      feedback: q.answer?.feedback ?? null,
    })),
  };
}
