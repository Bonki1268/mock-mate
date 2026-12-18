import ExcelJS from 'exceljs';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import {
  orderDimensionNames,
  resolveStatsFilter,
  statRowSelect,
  statsWhere,
  summarize,
  toStatRow,
  type StatsFilter,
} from '@/server/services/stats';
import { INTERVIEW_STATUS_LABEL } from '@/shared/interviews/status';
import type { ReportQuery } from '@/shared/schemas/report';
import { entryYearLabel } from '@/shared/cohort';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

export const EXPORT_ROW_LIMIT = 20_000;

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const detailSelect = {
  ...statRowSelect,
  startedAt: true,
  archivedCohortId: true,
  reviewStatus: true,
  student: {
    select: {
      departmentId: true,
      email: true,
      department: { select: { name: true } },
      cohort: { select: { label: true, studentIdCode: true } },
    },
  },
  positionVersion: { select: { positionId: true, name: true } },
  scores: { select: { score: true, dimension: { select: { name: true } } } },
} as const;

const taipeiIso = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString();

/** 匯出檔名：mockmate-<種類>-<台北日期>.xlsx；儀表板的匯出是 export。 */
export function exportFilename(now: Date, kind = 'export'): string {
  return `mockmate-${kind}-${taipeiIso(now).slice(0, 10).replaceAll('-', '')}.xlsx`;
}

/** 台北時間的 YYYY/MM/DD HH:mm；Intl 的輸出夾著特殊空白字元，貼到別的程式會出問題。 */
export const cellTime = (d: Date) => {
  const iso = taipeiIso(d);
  return `${iso.slice(0, 10).replaceAll('-', '/')} ${iso.slice(11, 16)}`;
};

/** 資料表：標題列粗體、捲動時固定在上方。自訂匯出（data-export）也用這個。 */
export function addTableSheet(
  book: ExcelJS.Workbook,
  name: string,
  columns: { header: string; width: number }[],
): ExcelJS.Worksheet {
  // 固定標題列要在建立時給：分批寫入的工作表（data-export）事後不能改 views。
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns;
  sheet.getRow(1).font = { bold: true };
  return sheet;
}

async function describeFilter(filter: StatsFilter) {
  const db = getDb();
  const [cohort, department, position, scoringSet] = await Promise.all([
    filter.cohortId ? db.cohort.findUnique({ where: { id: filter.cohortId } }) : null,
    filter.departmentId ? db.department.findUnique({ where: { id: filter.departmentId } }) : null,
    filter.positionId
      ? db.positionVersion.findFirst({
          where: { positionId: filter.positionId },
          orderBy: { versionNo: 'desc' },
        })
      : null,
    filter.setId ? db.scoringSet.findUnique({ where: { id: filter.setId } }) : null,
  ]);
  return [
    ['畢業屆別', cohort?.label ?? '全部'],
    ['系所', department?.name ?? '全部'],
    ['職位', position?.name ?? '全部'],
    ['開始日期', filter.from ?? '不限'],
    ['結束日期', filter.to ?? '不限'],
    ['評分設定', scoringSet?.name ?? '全部（只看總分）'],
  ] as const;
}

export async function exportReport(
  actor: Admin,
  query: ReportQuery,
  ctx: { ip: string },
  { now = new Date(), limit = EXPORT_ROW_LIMIT }: { now?: Date; limit?: number } = {},
): Promise<{ filename: string; buffer: Buffer; rows: number }> {
  const filter = await resolveStatsFilter(actor, query);
  const db = getDb();
  const where = statsWhere(actor, filter);

  const total = await db.interview.count({ where });
  if (total > limit) {
    throw new AppError(
      'validation_error',
      `符合條件的面試有 ${total} 場，超過一次最多可匯出的 ${limit.toLocaleString('en-US')} 場。請縮小日期區間，或加上屆別、系所、職位的條件再匯出。`,
    );
  }

  const [rows, dimensions, filterRows] = await Promise.all([
    db.interview.findMany({
      where,
      select: detailSelect,
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    }),
    filter.setId
      ? db.scoringDimension.findMany({
          where: { scheme: { setId: filter.setId } },
          select: { name: true, sortOrder: true, scheme: { select: { versionNo: true } } },
        })
      : [],
    describeFilter(filter),
  ]);
  const archivedIds = [
    ...new Set(rows.flatMap((r) => (r.archivedDepartmentId ? [r.archivedDepartmentId] : []))),
  ];
  const archived = new Map(
    (await db.department.findMany({ where: { id: { in: archivedIds } } })).map((d) => [
      d.id,
      d.name,
    ]),
  );
  const archivedCohortIds = [
    ...new Set(rows.flatMap((r) => (r.archivedCohortId ? [r.archivedCohortId] : []))),
  ];
  const archivedCohorts = new Map(
    (await db.cohort.findMany({ where: { id: { in: archivedCohortIds } } })).map((c) => [c.id, c]),
  );

  // 選了評分設定才有維度欄：這套所有版本的維度，用名稱對齊。
  const dimensionNames = orderDimensionNames(
    dimensions.map((d) => ({
      name: d.name,
      sortOrder: d.sortOrder,
      versionNo: d.scheme.versionNo,
    })),
  );

  const book = new ExcelJS.Workbook();
  const sheet = addTableSheet(book, '面試明細', [
    { header: '開始時間', width: 18 },
    { header: '學號信箱', width: 32 },
    { header: '系所', width: 16 },
    { header: '畢業屆別', width: 10 },
    { header: '入學屆別', width: 16 },
    { header: '職位', width: 24 },
    { header: '狀態', width: 14 },
    { header: '總分', width: 8 },
    ...dimensionNames.map((name) => ({ header: name, width: 12 })),
    { header: '評價', width: 8 },
    { header: '是否標記待檢視', width: 16 },
  ]);

  const stats = rows.map(toStatRow);
  for (const [i, r] of rows.entries()) {
    const counted =
      r.status === 'scored' && (!filter.setId || stats[i]!.scoringSetId === filter.setId);
    const cohort = r.student?.cohort ?? archivedCohorts.get(r.archivedCohortId ?? '');
    const scoreOf = new Map(r.scores.map((s) => [s.dimension.name, Number(s.score)]));
    sheet.addRow([
      cellTime(r.startedAt),
      r.student?.email ?? '（帳號已刪除）',
      r.student?.department?.name ?? archived.get(r.archivedDepartmentId ?? '') ?? '',
      cohort?.label ?? '',
      entryYearLabel(cohort?.studentIdCode),
      r.positionVersion.name,
      INTERVIEW_STATUS_LABEL[r.status],
      counted && stats[i]!.totalScore !== null ? Number(stats[i]!.totalScore) : null,
      ...dimensionNames.map((name) => (counted ? (scoreOf.get(name) ?? null) : null)),
      counted ? r.rating : null,
      r.reviewStatus === 'none' ? '否' : '是',
    ]);
  }

  const cards = summarize(stats, filter.setId);
  const summary = book.addWorksheet('摘要');
  summary.columns = [{ width: 18 }, { width: 40 }];
  const lines: (readonly [string, string | number])[] = [
    ['使用人數', cards.students],
    ['面試場次', cards.interviews],
    ['平均分數', cards.averageScore ?? '—'],
    ['報告平均評價', cards.averageRating ?? '—'],
    ['評價則數', cards.ratingCount],
    ['', ''],
    ...filterRows,
    ['匯出時間', cellTime(now)],
    [
      '說明',
      filter.setId
        ? '總分與各維度只填用所選評分設定（任何版本）評分的已評分面試；各版本的維度用名稱對齊。'
        : '總分包含所有評分設定的已評分面試；選一套評分設定才會匯出各維度分數。',
    ],
  ];
  for (const line of lines) summary.addRow([...line]);
  summary.getColumn(1).font = { bold: true };

  await db.$transaction((tx) =>
    writeAudit(tx, {
      actorId: actor.userId,
      action: 'report.export',
      targetType: 'report',
      departmentId: filter.departmentId,
      after: { filter: { ...filter }, rows: rows.length },
      ip: ctx.ip,
    }),
  );

  return {
    filename: exportFilename(now),
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
    rows: rows.length,
  };
}
