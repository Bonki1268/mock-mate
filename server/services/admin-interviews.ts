import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { interviewScope } from '@/server/repos/scope';
import { requireUuid } from '@/server/services/ids';
import { parseFlagReasons } from '@/shared/interviews/flags';
import type { InterviewListQuery } from '@/shared/schemas/admin';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const NOT_FOUND = '找不到這場面試。';

const scoped = (actor: Admin, extra: Prisma.InterviewWhereInput): Prisma.InterviewWhereInput => ({
  AND: [interviewScope(actor), extra],
});

const include = {
  student: { select: { email: true, department: { select: { name: true } } } },
  positionVersion: { select: { name: true, versionNo: true, positionId: true } },
} as const;

/**
 * INT-06：面試紀錄清單，可依狀態、職位、某位學生、學生信箱（含學號）、系所與畢業屆別篩選，新的在前。
 * 學生條件只比對還在的帳號；已刪除帳號沒有信箱，搜不到。範圍限制（interviewScope）一律先套用，
 * 系所管理員即使在網址帶他系的 departmentId 也只會得到空清單。
 */
export async function listAdminInterviews(actor: Admin, query: InterviewListQuery) {
  const student: Prisma.UserWhereInput = {
    ...(query.q ? { email: { contains: query.q, mode: 'insensitive' } } : {}),
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(query.cohortId ? { cohortId: query.cohortId } : {}),
  };
  const where = scoped(actor, {
    ...(query.studentId ? { studentId: query.studentId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.positionId ? { positionVersion: { positionId: query.positionId } } : {}),
    ...(Object.keys(student).length ? { student } : {}),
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

export async function getAdminInterview(actor: Admin, id: string) {
  requireUuid(id, NOT_FOUND);
  const row = await getDb().interview.findFirst({
    where: scoped(actor, { id }),
    include: {
      ...include,
      scoringScheme: { include: { dimensions: true, set: { select: { name: true } } } },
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
    schemeName: row.scoringScheme.set.name,
    schemeVersionNo: row.scoringScheme.versionNo,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    usedFallback: row.usedFallback,
    totalScore: row.totalScore === null ? null : Number(row.totalScore),
    summary: row.feedbackSummary,
    rating: row.rating,
    ratingComment: row.ratingComment,
    flagReasons: parseFlagReasons(row.flagReasons),
    reviewStatus: row.reviewStatus,
    reviewNote: row.reviewNote,
    excludedFromStats: row.excludedFromStats,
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
      injectionRisk: q.answer?.injectionRisk == null ? null : Number(q.answer.injectionRisk),
    })),
  };
}
