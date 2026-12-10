import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { interviewScope } from '@/server/repos/scope';
import { listInterviewPositions } from '@/server/services/admin-interviews';
import type { ReportQuery } from '@/shared/schemas/report';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const DAY_MS = 86_400_000;

/**
 * 篩選條件。from、to 是台北時間的日期（含當天）；schemeId 是分數只算哪一版評分方式，
 * 系統裡還沒有任何評分方式時是 null（也就沒有任何分數）。
 */
export type StatsFilter = {
  cohortId?: string;
  departmentId?: string;
  positionId?: string;
  from?: string;
  to?: string;
  schemeId: string | null;
};

/**
 * 列入統計的面試（RPT-01）：不是系統故障、管理員也沒排除在統計之外。
 * 場次與使用人數算這些；分數與平均另外只看已評分的。
 */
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
  if (f.cohortId) and.push({ student: { cohortId: f.cohortId } });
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

/**
 * 網址上的條件轉成實際使用的篩選：系所管理員一律是本系，指定他系的系所就和別處一樣回 404；
 * 沒指定評分方式版本時用目前版本，指定了不存在的版本回 404。
 */
export async function resolveStatsFilter(actor: Admin, query: ReportQuery): Promise<StatsFilter> {
  if (
    actor.role === 'dept_admin' &&
    query.departmentId &&
    query.departmentId !== actor.departmentId
  ) {
    throw new AppError('not_found', '找不到這個系所。');
  }
  const db = getDb();
  let schemeId: string | null;
  if (query.schemeId) {
    const hit = await db.scoringScheme.findUnique({
      where: { id: query.schemeId },
      select: { id: true },
    });
    if (!hit) throw new AppError('not_found', '找不到這個評分方式版本。');
    schemeId = hit.id;
  } else {
    schemeId = (await db.scoringScheme.findFirst({ where: { isCurrent: true } }))?.id ?? null;
  }
  return {
    cohortId: query.cohortId,
    departmentId: actor.role === 'dept_admin' ? actor.departmentId : query.departmentId,
    positionId: query.positionId,
    from: query.from,
    to: query.to,
    schemeId,
  };
}

/** 統計一場面試需要的欄位；匯出的完整資料列也符合這個形狀。 */
export type StatRow = {
  studentId: string | null;
  status: string;
  totalScore: Prisma.Decimal | null;
  rating: number | null;
  scoringSchemeId: string;
  /** 學生目前的系所；帳號已刪除的看封存時記下的系所。 */
  departmentId: string | null;
  positionId: string;
};

export const statRowSelect = {
  studentId: true,
  status: true,
  totalScore: true,
  rating: true,
  scoringSchemeId: true,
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

/** 分數與評價只看已評分、而且是所選評分方式版本的面試；場次與人數不受版本影響。 */
function scoredIn(rows: StatRow[], schemeId: string | null): StatRow[] {
  return rows.filter(
    (r) => r.status === 'scored' && r.totalScore !== null && r.scoringSchemeId === schemeId,
  );
}

export function summarize(rows: StatRow[], schemeId: string | null): ReportCards {
  const scored = scoredIn(rows, schemeId);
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
  schemeId: string | null,
  key: (r: StatRow) => string | null,
  names: Map<string, string>,
): BarEntry[] {
  const groups = Map.groupBy(
    scoredIn(rows, schemeId).filter((r) => key(r) !== null),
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

/** 職位改版後名稱可能不同，圖上用最新版本的名稱。 */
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

export type SchemeOption = { id: string; versionNo: number; createdAt: Date; isCurrent: boolean };

export type Dashboard = {
  filter: StatsFilter;
  cards: ReportCards;
  byDepartment: BarEntry[];
  byPosition: BarEntry[];
  schemes: SchemeOption[];
  /** 範圍內有不只一版評分方式的已評分面試時，記下最後一次修改的日期與目前顯示的版本。 */
  schemeNotice: { changedAt: Date; versionNo: number } | null;
};

export async function getDashboard(actor: Admin, filter: StatsFilter): Promise<Dashboard> {
  const db = getDb();
  const [found, schemes] = await Promise.all([
    db.interview.findMany({ where: statsWhere(actor, filter), select: statRowSelect }),
    db.scoringScheme.findMany({
      select: { id: true, versionNo: true, createdAt: true, isCurrent: true },
      orderBy: { versionNo: 'desc' },
    }),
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

  const usedSchemes = new Set(
    rows.filter((r) => r.status === 'scored').map((r) => r.scoringSchemeId),
  );
  const selected = schemes.find((s) => s.id === filter.schemeId);
  const changed = schemes.find((s) => usedSchemes.has(s.id));
  return {
    filter,
    cards: summarize(rows, filter.schemeId),
    byDepartment: barsBy(
      rows,
      filter.schemeId,
      (r) => r.departmentId,
      new Map(departments.map((d) => [d.id, d.name])),
    ),
    byPosition: barsBy(rows, filter.schemeId, (r) => r.positionId, positionNames),
    schemes,
    schemeNotice:
      usedSchemes.size > 1 && selected && changed
        ? { changedAt: changed.createdAt, versionNo: selected.versionNo }
        : null,
  };
}

/** 篩選列的選項：系所只有超級管理員能選，系所管理員固定是本系。 */
export async function getStatsOptions(actor: Admin) {
  const db = getDb();
  const [cohorts, departments, positions] = await Promise.all([
    db.cohort.findMany({ select: { id: true, label: true }, orderBy: { label: 'desc' } }),
    actor.role === 'super_admin'
      ? db.department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : [],
    listInterviewPositions(actor),
  ]);
  return { cohorts, departments, positions };
}
