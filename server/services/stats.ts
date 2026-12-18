import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { interviewScope } from '@/server/repos/scope';
import { listInterviewPositions } from '@/server/services/admin-interviews';
import { scoringSetOptions, type ScoringSetOption } from '@/server/services/scoring-sets';
import type { ReportQuery } from '@/shared/schemas/report';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const DAY_MS = 86_400_000;

/**
 * 篩選條件。from、to 是台北時間的日期（含當天）。setId 是分數只算哪一套評分設定（任何版本）；
 * 沒選時總分跨套一起算，不算各維度（各套的維度不同，放在一起沒有意義）。
 */
export type StatsFilter = {
  cohortId?: string;
  departmentId?: string;
  positionId?: string;
  from?: string;
  to?: string;
  setId?: string;
};

const REPORTABLE = {
  status: { not: 'system_failed' },
  excludedFromStats: false,
} as const satisfies Prisma.InterviewWhereInput;

function dayStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+08:00`);
}

export function statsWhere(actor: Admin, f: StatsFilter): Prisma.InterviewWhereInput {
  const and: Prisma.InterviewWhereInput[] = [interviewScope(actor), REPORTABLE];
  if (f.from || f.to) {
    and.push({
      startedAt: {
        ...(f.from ? { gte: dayStart(f.from) } : {}),
        ...(f.to ? { lt: new Date(dayStart(f.to).getTime() + DAY_MS) } : {}),
      },
    });
  }
  if (f.cohortId) {
    and.push({
      OR: [
        { student: { cohortId: f.cohortId } },
        { studentId: null, archivedCohortId: f.cohortId },
      ],
    });
  }
  if (f.departmentId) {
    and.push({
      OR: [
        { student: { departmentId: f.departmentId } },
        { studentId: null, archivedDepartmentId: f.departmentId },
      ],
    });
  }
  if (f.positionId) and.push({ positionVersion: { positionId: f.positionId } });
  return { AND: and };
}

export async function resolveStatsFilter(actor: Admin, query: ReportQuery): Promise<StatsFilter> {
  if (
    actor.role === 'dept_admin' &&
    query.departmentId &&
    query.departmentId !== actor.departmentId
  ) {
    throw new AppError('not_found', '找不到這個系所。');
  }
  if (
    actor.role === 'dept_admin' &&
    query.positionId &&
    !(await listInterviewPositions(actor)).some((p) => p.id === query.positionId)
  ) {
    throw new AppError('not_found', '找不到這個職位。');
  }
  if (
    query.setId &&
    !(await getDb().scoringSet.findUnique({ where: { id: query.setId }, select: { id: true } }))
  ) {
    throw new AppError('not_found', '找不到這套評分設定。');
  }
  return {
    cohortId: query.cohortId,
    departmentId: actor.role === 'dept_admin' ? actor.departmentId : query.departmentId,
    positionId: query.positionId,
    from: query.from,
    to: query.to,
    setId: query.setId,
  };
}

export type StatRow = {
  studentId: string | null;
  status: string;
  totalScore: Prisma.Decimal | null;
  rating: number | null;
  scoringSchemeId: string;
  scoringSetId: string;
  departmentId: string | null;
  positionId: string;
};

export const statRowSelect = {
  studentId: true,
  status: true,
  totalScore: true,
  rating: true,
  scoringSchemeId: true,
  scoringScheme: { select: { setId: true } },
  archivedDepartmentId: true,
  student: { select: { departmentId: true } },
  positionVersion: { select: { positionId: true } },
} as const satisfies Prisma.InterviewSelect;

export function toStatRow(
  r: Prisma.InterviewGetPayload<{ select: typeof statRowSelect }>,
): StatRow {
  return {
    studentId: r.studentId,
    status: r.status,
    totalScore: r.totalScore,
    rating: r.rating,
    scoringSchemeId: r.scoringSchemeId,
    scoringSetId: r.scoringScheme.setId,
    departmentId: r.student?.departmentId ?? r.archivedDepartmentId,
    positionId: r.positionVersion.positionId,
  };
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;
const mean = (values: number[]) =>
  values.length === 0 ? null : oneDecimal(values.reduce((a, b) => a + b, 0) / values.length);

export type ReportCards = {
  students: number;
  interviews: number;
  averageScore: number | null;
  averageRating: number | null;
  ratingCount: number;
};

export type BarEntry = { id: string; name: string; average: number; count: number };

/** 算進平均的場次：已評分；選了評分設定時只算用那套（任何版本）評分的。 */
function scoredIn(rows: StatRow[], setId: string | undefined): StatRow[] {
  return rows.filter(
    (r) =>
      r.status === 'scored' &&
      r.totalScore !== null &&
      (setId === undefined || r.scoringSetId === setId),
  );
}

export function summarize(rows: StatRow[], setId: string | undefined): ReportCards {
  const scored = scoredIn(rows, setId);
  const ratings = scored.flatMap((r) => (r.rating === null ? [] : [r.rating]));
  return {
    students: new Set(rows.flatMap((r) => (r.studentId ? [r.studentId] : []))).size,
    interviews: rows.length,
    averageScore: mean(scored.map((r) => Number(r.totalScore))),
    averageRating: mean(ratings),
    ratingCount: ratings.length,
  };
}

function barsBy(
  rows: StatRow[],
  setId: string | undefined,
  key: (r: StatRow) => string | null,
  names: Map<string, string>,
): BarEntry[] {
  const groups = Map.groupBy(
    scoredIn(rows, setId).filter((r) => key(r) !== null),
    (r) => key(r)!,
  );
  return [...groups]
    .map(([id, items]) => ({
      id,
      name: names.get(id) ?? '（已刪除）',
      average: mean(items.map((r) => Number(r.totalScore)))!,
      count: items.length,
    }))
    .sort((a, b) => b.average - a.average || a.name.localeCompare(b.name, 'zh-TW'));
}

async function latestPositionNames(positionIds: string[]): Promise<Map<string, string>> {
  const versions = await getDb().positionVersion.findMany({
    where: { positionId: { in: positionIds } },
    select: { positionId: true, name: true },
    orderBy: { versionNo: 'desc' },
  });
  const names = new Map<string, string>();
  for (const v of versions) if (!names.has(v.positionId)) names.set(v.positionId, v.name);
  return names;
}

export type DimensionAverage = { name: string; average: number; count: number };

type DimensionRef = { name: string; sortOrder: number; versionNo: number };
type DimensionScore = DimensionRef & { score: number };

/**
 * 一套評分設定各版本的維度用名稱對齊後的順序：照最新用到它的版本排，改名或刪掉的舊維度排在後面。
 * 儀表板的維度平均與匯出的維度欄都用這個順序。
 */
export function orderDimensionNames(dims: DimensionRef[]): string[] {
  const newest = new Map<string, DimensionRef>();
  for (const d of dims) {
    const seen = newest.get(d.name);
    if (!seen || d.versionNo > seen.versionNo) newest.set(d.name, d);
  }
  return [...newest.values()]
    .sort(
      (a, b) =>
        b.versionNo - a.versionNo ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name, 'zh-TW'),
    )
    .map((d) => d.name);
}

/** 一套評分設定各維度的平均（任何版本，用維度名稱對齊）。 */
export function dimensionAverages(scores: DimensionScore[]): DimensionAverage[] {
  const groups = Map.groupBy(scores, (s) => s.name);
  return orderDimensionNames(scores).map((name) => {
    const items = groups.get(name)!;
    return { name, average: mean(items.map((i) => i.score))!, count: items.length };
  });
}

/** 範圍內用這套評分的已評分面試的各維度分數。 */
export async function dimensionScores(
  actor: Admin,
  filter: StatsFilter & { setId: string },
): Promise<DimensionScore[]> {
  const rows = await getDb().interviewScore.findMany({
    where: {
      interview: {
        AND: [
          statsWhere(actor, filter),
          { status: 'scored', totalScore: { not: null }, scoringScheme: { setId: filter.setId } },
        ],
      },
    },
    select: {
      score: true,
      dimension: {
        select: { name: true, sortOrder: true, scheme: { select: { versionNo: true } } },
      },
    },
  });
  return rows.map((r) => ({
    score: Number(r.score),
    name: r.dimension.name,
    sortOrder: r.dimension.sortOrder,
    versionNo: r.dimension.scheme.versionNo,
  }));
}

export type Dashboard = {
  filter: StatsFilter;
  cards: ReportCards;
  byDepartment: BarEntry[];
  byPosition: BarEntry[];
  sets: ScoringSetOption[];
  /** 選了評分設定才有；沒選時是 null，畫面只顯示總分。 */
  dimensions: DimensionAverage[] | null;
};

export async function getDashboard(actor: Admin, filter: StatsFilter): Promise<Dashboard> {
  const db = getDb();
  const setId = filter.setId;
  const [found, sets, scores] = await Promise.all([
    db.interview.findMany({ where: statsWhere(actor, filter), select: statRowSelect }),
    scoringSetOptions(),
    setId ? dimensionScores(actor, { ...filter, setId }) : null,
  ]);
  const rows = found.map(toStatRow);

  const departmentIds = new Set(rows.flatMap((r) => (r.departmentId ? [r.departmentId] : [])));
  const [departments, positionNames] = await Promise.all([
    db.department.findMany({
      where: { id: { in: [...departmentIds] } },
      select: { id: true, name: true },
    }),
    latestPositionNames([...new Set(rows.map((r) => r.positionId))]),
  ]);

  return {
    filter,
    cards: summarize(rows, setId),
    byDepartment: barsBy(
      rows,
      setId,
      (r) => r.departmentId,
      new Map(departments.map((d) => [d.id, d.name])),
    ),
    byPosition: barsBy(rows, setId, (r) => r.positionId, positionNames),
    sets,
    dimensions: scores && dimensionAverages(scores),
  };
}

export async function getStatsOptions(actor: Admin) {
  const db = getDb();
  const [cohorts, departments, positions] = await Promise.all([
    db.cohort.findMany({
      select: { id: true, label: true, studentIdCode: true },
      orderBy: { label: 'desc' },
    }),
    actor.role === 'super_admin'
      ? db.department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : [],
    listInterviewPositions(actor),
  ]);
  return { cohorts, departments, positions };
}
