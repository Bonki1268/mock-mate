import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { writeAudit } from '@/server/audit';
import { AppError } from '@/server/errors';
import type { Actor } from '@/server/auth/actor';
import { countedInStats, interviewScope, studentScope } from '@/server/repos/scope';
import {
  addTableSheet,
  cellTime,
  EXPORT_ROW_LIMIT,
  exportFilename,
} from '@/server/services/report-export';
import { orderDimensionNames } from '@/server/services/stats';
import { entryYearLabel } from '@/shared/cohort';
import { QUESTION_SOURCE_LABEL } from '@/shared/interviews/question-plan';
import { INTERVIEW_STATUS_LABEL } from '@/shared/interviews/status';
import type {
  ExportCountQuery,
  ExportDataset,
  ExportFilter,
  ExportQuery,
} from '@/shared/schemas/exports';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;
type Cell = string | number | null;

export const EXPORT_COLUMN_GROUPS = ['面試', '學生', '題目', '回答', '分數', '練習'] as const;
type Group = (typeof EXPORT_COLUMN_GROUPS)[number];

/**
 * 一個可匯出的欄位。value 回傳一格；spread 回傳多格（各維度分數），標題是每格的名稱。
 * 有 spread 的欄位不放在主工作表：每套評分設定各一張工作表，展開成那套的維度。
 * sensitive 是含個資的欄位，頁面勾選時提醒。
 */
type ColumnDef<Row> = {
  key: string;
  label: string;
  group: Group;
  width: number;
  sensitive?: true;
} & (
  | { value: (row: Row) => Cell; spread?: never }
  | { spread: (row: Row) => [string, Cell][]; value?: never }
);

/** 頁面用的欄位資訊（沒有取值函式，可以傳給瀏覽器）。 */
export type ExportColumnMeta = Pick<ColumnDef<unknown>, 'key' | 'label' | 'group' | 'sensitive'>;

/** 一場面試整理後的樣子；學生帳號已刪除時，系所與屆別用封存時記下的。 */
type InterviewRow = {
  startedAt: Date;
  finishedAt: Date | null;
  status: keyof typeof INTERVIEW_STATUS_LABEL;
  position: string;
  category: string;
  usedFallback: boolean;
  flagged: boolean;
  excludedFromStats: boolean;
  email: string | null;
  department: string;
  cohort: string;
  entryYear: string;
  scoringSet: string;
  schemeVersion: number;
  totalScore: number | null;
  dimensions: [string, Cell][];
  rating: number | null;
};

type AnswerRow = {
  interview: InterviewRow;
  seq: number;
  type: string;
  source: keyof typeof QUESTION_SOURCE_LABEL;
  question: string;
  rawText: string;
  maskedText: string;
  feedback: string | null;
  autoSubmitted: boolean;
};

type StudentRow = {
  email: string;
  department: string;
  cohort: string;
  entryYear: string;
  createdAt: Date;
  lastLoginAt: Date | null;
  interviews: number;
  scored: number;
  averageScore: number | null;
  lastInterviewAt: Date | null;
};

const DELETED = '（帳號已刪除）';
const yesNo = (b: boolean) => (b ? '是' : '否');
const time = (d: Date | null) => (d ? cellTime(d) : null);

const interviewColumns: ColumnDef<InterviewRow>[] = [
  {
    key: 'startedAt',
    label: '開始時間',
    group: '面試',
    width: 18,
    value: (r) => time(r.startedAt),
  },
  {
    key: 'finishedAt',
    label: '結束時間',
    group: '面試',
    width: 18,
    value: (r) => time(r.finishedAt),
  },
  {
    key: 'status',
    label: '狀態',
    group: '面試',
    width: 14,
    value: (r) => INTERVIEW_STATUS_LABEL[r.status],
  },
  { key: 'position', label: '職位', group: '面試', width: 24, value: (r) => r.position },
  { key: 'category', label: '職位類別', group: '面試', width: 16, value: (r) => r.category },
  {
    key: 'usedFallback',
    label: '是否用了備用題',
    group: '面試',
    width: 14,
    value: (r) => yesNo(r.usedFallback),
  },
  {
    key: 'flagged',
    label: '是否標記待檢視',
    group: '面試',
    width: 16,
    value: (r) => yesNo(r.flagged),
  },
  {
    key: 'excludedFromStats',
    label: '是否排除統計',
    group: '面試',
    width: 14,
    value: (r) => yesNo(r.excludedFromStats),
  },
  {
    key: 'email',
    label: '學生信箱',
    group: '學生',
    width: 32,
    sensitive: true,
    value: (r) => r.email ?? DELETED,
  },
  { key: 'department', label: '系所', group: '學生', width: 16, value: (r) => r.department },
  { key: 'cohort', label: '畢業屆別', group: '學生', width: 10, value: (r) => r.cohort },
  { key: 'entryYear', label: '入學屆別', group: '學生', width: 16, value: (r) => r.entryYear },
  { key: 'scoringSet', label: '評分設定', group: '分數', width: 16, value: (r) => r.scoringSet },
  {
    key: 'schemeVersion',
    label: '評分設定版本',
    group: '分數',
    width: 12,
    value: (r) => r.schemeVersion,
  },
  { key: 'totalScore', label: '總分', group: '分數', width: 8, value: (r) => r.totalScore },
  {
    key: 'dimensions',
    label: '各維度分數',
    group: '分數',
    width: 12,
    spread: (r) => r.dimensions,
  },
  { key: 'rating', label: '學生評價', group: '分數', width: 8, value: (r) => r.rating },
];

/** 回答資料集沿用面試欄位：同一場的每一題都帶著那場的資料。 */
const fromInterview = (key: string): ColumnDef<AnswerRow> => {
  const col = interviewColumns.find((c) => c.key === key)!;
  return col.spread
    ? { ...col, spread: (r) => col.spread(r.interview) }
    : { ...col, value: (r) => col.value(r.interview) };
};

const answerColumns: ColumnDef<AnswerRow>[] = [
  ...['startedAt', 'status', 'position', 'category'].map(fromInterview),
  ...['email', 'department', 'cohort', 'entryYear'].map(fromInterview),
  { key: 'seq', label: '題號', group: '題目', width: 6, value: (r) => r.seq },
  { key: 'questionType', label: '題型', group: '題目', width: 12, value: (r) => r.type },
  {
    key: 'source',
    label: '題目來源',
    group: '題目',
    width: 10,
    value: (r) => QUESTION_SOURCE_LABEL[r.source],
  },
  { key: 'question', label: '題目', group: '題目', width: 48, value: (r) => r.question },
  {
    key: 'rawText',
    label: '回答全文',
    group: '回答',
    width: 60,
    sensitive: true,
    value: (r) => r.rawText,
  },
  {
    key: 'maskedText',
    label: '回答（已遮蔽個資）',
    group: '回答',
    width: 60,
    value: (r) => r.maskedText,
  },
  { key: 'feedback', label: '這題的回饋', group: '回答', width: 48, value: (r) => r.feedback },
  {
    key: 'autoSubmitted',
    label: '是否時間到自動送出',
    group: '回答',
    width: 16,
    value: (r) => yesNo(r.autoSubmitted),
  },
  ...['scoringSet', 'schemeVersion', 'totalScore', 'dimensions'].map(fromInterview),
];

const studentColumns: ColumnDef<StudentRow>[] = [
  {
    key: 'email',
    label: '學生信箱',
    group: '學生',
    width: 32,
    sensitive: true,
    value: (r) => r.email,
  },
  { key: 'department', label: '系所', group: '學生', width: 16, value: (r) => r.department },
  { key: 'cohort', label: '畢業屆別', group: '學生', width: 10, value: (r) => r.cohort },
  { key: 'entryYear', label: '入學屆別', group: '學生', width: 16, value: (r) => r.entryYear },
  {
    key: 'createdAt',
    label: '註冊時間',
    group: '學生',
    width: 18,
    value: (r) => time(r.createdAt),
  },
  {
    key: 'lastLoginAt',
    label: '最後登入',
    group: '學生',
    width: 18,
    value: (r) => time(r.lastLoginAt),
  },
  { key: 'interviews', label: '面試場次', group: '練習', width: 10, value: (r) => r.interviews },
  { key: 'scored', label: '已完成場次', group: '練習', width: 10, value: (r) => r.scored },
  {
    key: 'averageScore',
    label: '平均分數',
    group: '練習',
    width: 10,
    value: (r) => r.averageScore,
  },
  {
    key: 'lastInterviewAt',
    label: '最近一次面試',
    group: '練習',
    width: 18,
    value: (r) => time(r.lastInterviewAt),
  },
];

/** 欄位的唯一來源：頁面的勾選清單、API 的欄位檢查、Excel 的標題都從這裡來。 */
export const EXPORT_COLUMNS = {
  interviews: interviewColumns,
  answers: answerColumns,
  students: studentColumns,
} as const;

export const EXPORT_DATASET_LABEL: Record<ExportDataset, string> = {
  interviews: '面試',
  answers: '回答',
  students: '學生',
};

/**
 * 一次最多匯出幾列。面試、學生沿用儀表板匯出的上限；回答一場約 8 題，上限是它的兩倍，
 * 5,000 場（約 40,000 題）全欄匯出量過在 10 秒內（docs/02「自訂匯出」）。
 */
export const EXPORT_LIMITS: Record<ExportDataset, number> = {
  interviews: EXPORT_ROW_LIMIT,
  answers: EXPORT_ROW_LIMIT * 2,
  students: EXPORT_ROW_LIMIT,
};

export function exportColumnMeta(dataset: ExportDataset): ExportColumnMeta[] {
  return EXPORT_COLUMNS[dataset].map(({ key, label, group, sensitive }) => ({
    key,
    label,
    group,
    ...(sensitive ? { sensitive } : {}),
  }));
}

const DAY_MS = 86_400_000;
const dayStart = (ymd: string) => new Date(`${ymd}T00:00:00+08:00`);

/** 系所管理員只能匯出本系；網址帶他系的系所當成找不到，不回空檔案讓人以為他系沒資料。 */
function assertScope(actor: Admin, filter: ExportFilter) {
  if (
    actor.role === 'dept_admin' &&
    filter.departmentId &&
    filter.departmentId !== actor.departmentId
  )
    throw new AppError('not_found', '找不到這個系所。');
}

function studentWhere(actor: Admin, f: ExportFilter): Prisma.UserWhereInput {
  return {
    AND: [
      studentScope(actor),
      f.q ? { email: { contains: f.q, mode: 'insensitive' } } : {},
      f.departmentId ? { departmentId: f.departmentId } : {},
      f.cohortId ? { cohortId: f.cohortId } : {},
    ],
  };
}

/**
 * 面試的條件。範圍（interviewScope）一律先套用；系所與屆別也比對帳號已刪除的面試封存時記下的值，
 * 搜尋學號或信箱只比對還在的帳號（與面試紀錄頁相同）。
 */
function interviewWhere(actor: Admin, f: ExportFilter): Prisma.InterviewWhereInput {
  const and: Prisma.InterviewWhereInput[] = [interviewScope(actor)];
  if (f.q) and.push({ student: { email: { contains: f.q, mode: 'insensitive' } } });
  if (f.departmentId)
    and.push({
      OR: [
        { student: { departmentId: f.departmentId } },
        { studentId: null, archivedDepartmentId: f.departmentId },
      ],
    });
  if (f.cohortId)
    and.push({
      OR: [
        { student: { cohortId: f.cohortId } },
        { studentId: null, archivedCohortId: f.cohortId },
      ],
    });
  if (f.status) and.push({ status: f.status });
  if (f.positionId) and.push({ positionVersion: { positionId: f.positionId } });
  if (f.categoryId) and.push({ positionVersion: { position: { categoryId: f.categoryId } } });
  if (f.from || f.to)
    and.push({
      startedAt: {
        ...(f.from ? { gte: dayStart(f.from) } : {}),
        ...(f.to ? { lt: new Date(dayStart(f.to).getTime() + DAY_MS) } : {}),
      },
    });
  if (f.source) and.push({ questions: { some: { source: f.source } } });
  return { AND: and };
}

const questionWhere = (actor: Admin, f: ExportFilter): Prisma.InterviewQuestionWhereInput => ({
  interview: interviewWhere(actor, f),
  ...(f.source ? { source: f.source } : {}),
});

/** 「符合 N 筆」：回答資料集算題數，其他算場次或人數。 */
async function countRows(actor: Admin, dataset: ExportDataset, f: ExportFilter): Promise<number> {
  const db = getDb();
  switch (dataset) {
    case 'interviews':
      return db.interview.count({ where: interviewWhere(actor, f) });
    case 'answers':
      return db.interviewQuestion.count({ where: questionWhere(actor, f) });
    case 'students':
      return db.user.count({ where: studentWhere(actor, f) });
  }
}

export async function countExport(actor: Admin, query: ExportCountQuery) {
  const { dataset, ...filter } = query;
  assertScope(actor, filter);
  return { count: await countRows(actor, dataset, filter), limit: EXPORT_LIMITS[dataset] };
}

const interviewSelect = {
  startedAt: true,
  finishedAt: true,
  status: true,
  usedFallback: true,
  reviewStatus: true,
  excludedFromStats: true,
  totalScore: true,
  rating: true,
  archivedDepartmentId: true,
  archivedCohortId: true,
  student: {
    select: {
      email: true,
      department: { select: { name: true } },
      cohort: { select: { label: true, studentIdCode: true } },
    },
  },
  positionVersion: {
    select: { name: true, position: { select: { category: { select: { name: true } } } } },
  },
  scoringScheme: { select: { versionNo: true, set: { select: { name: true } } } },
  scores: { select: { score: true, dimension: { select: { name: true, sortOrder: true } } } },
} as const satisfies Prisma.InterviewSelect;

type Lookups = {
  departments: Map<string, string>;
  cohorts: Map<string, { label: string; studentIdCode: string | null }>;
};

async function lookups(): Promise<Lookups> {
  const db = getDb();
  const [departments, cohorts] = await Promise.all([
    db.department.findMany({ select: { id: true, name: true } }),
    db.cohort.findMany({ select: { id: true, label: true, studentIdCode: true } }),
  ]);
  return {
    departments: new Map(departments.map((d) => [d.id, d.name])),
    cohorts: new Map(cohorts.map((c) => [c.id, c])),
  };
}

function toInterviewRow(
  r: Prisma.InterviewGetPayload<{ select: typeof interviewSelect }>,
  l: Lookups,
): InterviewRow {
  const cohort = r.student ? r.student.cohort : l.cohorts.get(r.archivedCohortId ?? '');
  return {
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    status: r.status,
    position: r.positionVersion.name,
    category: r.positionVersion.position.category.name,
    usedFallback: r.usedFallback,
    flagged: r.reviewStatus !== 'none',
    excludedFromStats: r.excludedFromStats,
    email: r.student?.email ?? null,
    department: r.student
      ? (r.student.department?.name ?? '')
      : (l.departments.get(r.archivedDepartmentId ?? '') ?? ''),
    cohort: cohort?.label ?? '',
    entryYear: entryYearLabel(cohort?.studentIdCode),
    scoringSet: r.scoringScheme.set.name,
    schemeVersion: r.scoringScheme.versionNo,
    totalScore: r.totalScore === null ? null : Number(r.totalScore),
    dimensions: r.scores
      .toSorted((a, b) => a.dimension.sortOrder - b.dimension.sortOrder)
      .map((s) => [s.dimension.name, Number(s.score)]),
    rating: r.rating,
  };
}

const byTime = [
  { startedAt: 'asc' },
  { id: 'asc' },
] as const satisfies Prisma.InterviewOrderByWithRelationInput[];

/**
 * 面試與回答都依時間分批讀（一批 BATCH 場），讀一批寫一批：
 * 回答全文可能很長，整份資料一次讀進記憶體，數萬題時會吃掉數百 MB。
 */
const BATCH = 500;

async function* inBatches<Row extends { id: string }>(
  size: number,
  page: (after: string | undefined) => Promise<Row[]>,
): AsyncGenerator<Row[]> {
  let after: string | undefined;
  for (;;) {
    const rows = await page(after);
    if (rows.length > 0) yield rows;
    if (rows.length < size) return;
    after = rows.at(-1)!.id;
  }
}

const pageArgs = (size: number, after: string | undefined) => ({
  orderBy: byTime,
  take: size,
  ...(after ? { cursor: { id: after }, skip: 1 } : {}),
});

/** 某套評分設定那張工作表的面試：用這套（任何版本）評分、有維度分數的。 */
const scoredWith = (setId: string): Prisma.InterviewWhereInput => ({
  scoringScheme: { setId },
  scores: { some: {} },
});

async function* loadInterviews(
  actor: Admin,
  f: ExportFilter,
  size: number,
  setId?: string,
): AsyncGenerator<InterviewRow[]> {
  const l = await lookups();
  const where = { AND: [interviewWhere(actor, f), setId ? scoredWith(setId) : {}] };
  for await (const rows of inBatches(size, (after) =>
    getDb().interview.findMany({
      where,
      select: { id: true, ...interviewSelect },
      ...pageArgs(size, after),
    }),
  )) {
    yield rows.map((r) => toInterviewRow(r, l));
  }
}

/** 一場面試查一次、再展開成每題一列，不必每題重複查同一場的學生與職位。 */
async function* loadAnswers(
  actor: Admin,
  f: ExportFilter,
  size: number,
  setId?: string,
): AsyncGenerator<AnswerRow[]> {
  const l = await lookups();
  const where = { AND: [interviewWhere(actor, f), setId ? scoredWith(setId) : {}] };
  for await (const rows of inBatches(size, (after) =>
    getDb().interview.findMany({
      where,
      select: {
        id: true,
        ...interviewSelect,
        questions: {
          where: f.source ? { source: f.source } : {},
          orderBy: { seq: 'asc' },
          select: {
            seq: true,
            content: true,
            source: true,
            questionType: { select: { name: true } },
            answer: {
              select: { rawText: true, maskedText: true, feedback: true, autoSubmitted: true },
            },
          },
        },
      },
      ...pageArgs(size, after),
    }),
  )) {
    yield rows.flatMap((r) => answerRows(r, l));
  }
}

function answerRows(
  r: Prisma.InterviewGetPayload<{
    select: typeof interviewSelect & {
      questions: {
        select: {
          seq: true;
          content: true;
          source: true;
          questionType: { select: { name: true } };
          answer: {
            select: { rawText: true; maskedText: true; feedback: true; autoSubmitted: true };
          };
        };
      };
    };
  }>,
  l: Lookups,
): AnswerRow[] {
  const interview = toInterviewRow(r, l);
  return r.questions.map((q) => ({
    interview,
    seq: q.seq,
    type: q.questionType.name,
    source: q.source,
    question: q.content,
    rawText: q.answer?.rawText ?? '',
    maskedText: q.answer?.maskedText ?? '',
    feedback: q.answer?.feedback ?? null,
    autoSubmitted: q.answer?.autoSubmitted ?? false,
  }));
}

/**
 * 學生名單看搜尋、系所、屆別；其他條件（日期、職位、狀態…）只決定哪些面試算進場次與平均，
 * 所以沒練習的學生也會列出來，場次是 0。平均分數只算列入統計的已完成面試。
 */
async function loadStudents(actor: Admin, f: ExportFilter): Promise<StudentRow[]> {
  const db = getDb();
  const interviews = { AND: [interviewWhere(actor, f), { student: studentWhere(actor, f) }] };
  const [users, all, counted] = await Promise.all([
    db.user.findMany({
      where: studentWhere(actor, f),
      select: {
        id: true,
        email: true,
        createdAt: true,
        lastLoginAt: true,
        department: { select: { name: true } },
        cohort: { select: { label: true, studentIdCode: true } },
      },
      orderBy: { email: 'asc' },
    }),
    db.interview.groupBy({
      by: ['studentId'],
      where: interviews,
      _count: { _all: true },
      _max: { startedAt: true },
    }),
    db.interview.groupBy({
      by: ['studentId'],
      where: { AND: [interviews, countedInStats] },
      _count: { _all: true },
      _avg: { totalScore: true },
    }),
  ]);
  const allOf = new Map(all.map((g) => [g.studentId, g]));
  const countedOf = new Map(counted.map((g) => [g.studentId, g]));
  return users.map((u) => {
    const a = allOf.get(u.id);
    const c = countedOf.get(u.id);
    const avg = c?._avg.totalScore;
    return {
      email: u.email,
      department: u.department?.name ?? '',
      cohort: u.cohort?.label ?? '',
      entryYear: entryYearLabel(u.cohort?.studentIdCode),
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      interviews: a?._count._all ?? 0,
      scored: c?._count._all ?? 0,
      averageScore: avg == null ? null : Math.round(Number(avg) * 10) / 10,
      lastInterviewAt: a?._max.startedAt ?? null,
    };
  });
}

/** 不認得的欄位名稱直接拒絕，避免默默少一欄。 */
function assertColumns(dataset: ExportDataset, keys: string[]) {
  const unknown = keys.filter((k) => !EXPORT_COLUMNS[dataset].some((c) => c.key === k));
  if (unknown.length > 0)
    throw new AppError('validation_error', `沒有這些欄位：${unknown.join('、')}。`);
}

/** 依勾選順序排好欄位。 */
const pickColumns = <Row>(all: ColumnDef<Row>[], keys: string[]) =>
  [...new Set(keys)].map((k) => all.find((c) => c.key === k)!);

type ScoringSetSheet = { setId: string; name: string; dimensions: string[] };

/**
 * 符合條件的面試用到的評分設定，每套一張工作表：欄名是那套各版本的維度，用名稱對齊。
 * 分批寫入時標題列要先寫，所以先查一次，不能等看完資料。依評分設定名稱排序。
 */
async function scoringSetSheets(actor: Admin, f: ExportFilter): Promise<ScoringSetSheet[]> {
  const rows = await getDb().interviewScore.findMany({
    where: { interview: interviewWhere(actor, f) },
    distinct: ['dimensionId'],
    select: {
      dimension: {
        select: {
          name: true,
          sortOrder: true,
          scheme: { select: { versionNo: true, set: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  const bySet = Map.groupBy(rows, (r) => r.dimension.scheme.set.id);
  return [...bySet]
    .map(([setId, dims]) => ({
      setId,
      name: dims[0]!.dimension.scheme.set.name,
      dimensions: orderDimensionNames(
        dims.map(({ dimension: d }) => ({
          name: d.name,
          sortOrder: d.sortOrder,
          versionNo: d.scheme.versionNo,
        })),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW'));
}

const SHEET_NAME_MAX = 31;

/**
 * Excel 工作表名稱：最多 31 個字元，不能有 \ / ? * [ ] :，不能以單引號開頭或結尾，
 * 不能叫 History，同一個檔案裡不分大小寫不能重複。名稱太長就截斷，重複時在後面加（2）、（3）。
 */
export function excelSheetName(name: string, taken: ReadonlySet<string>): string {
  const cleaned =
    name
      .replace(/[\\/?*[\]:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '')
      .trim() || '評分設定';
  const fit = (base: string, suffix: string) => {
    let out = '';
    for (const ch of base) {
      if ((out + ch).length + suffix.length > SHEET_NAME_MAX) break;
      out += ch;
    }
    return `${out.replace(/'+$/, '').trimEnd()}${suffix}`;
  };
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  const free = (n: string) => !used.has(n.toLowerCase()) && n.toLowerCase() !== 'history';
  let candidate = fit(cleaned, '');
  for (let i = 2; !free(candidate); i++) candidate = fit(cleaned, `（${i}）`);
  return candidate;
}

type SheetSpec<Row> = {
  name: string;
  columns: ColumnDef<Row>[];
  batches: AsyncIterable<Row[]>;
  spreadNames: readonly string[];
};

/**
 * 把幾張工作表依序寫成 path 的 Excel 檔，一批一批寫，寫完的列不留在記憶體；回傳每張的列數。
 * 標題是空的工作表略過（例如只勾各維度分數時，主工作表沒有欄位）。
 */
async function writeBook<Row>(path: string, sheets: SheetSpec<Row>[]): Promise<number[]> {
  const headersOf = (spec: SheetSpec<Row>) =>
    spec.columns.flatMap((c) =>
      c.spread
        ? spec.spreadNames.map((n) => ({ header: n, width: c.width }))
        : [{ header: c.label, width: c.width }],
    );
  const kept = sheets.filter((spec) => headersOf(spec).length > 0);
  if (kept.length === 0) {
    throw new AppError(
      'validation_error',
      '符合條件的面試都還沒有分數，只勾「各維度分數」會匯出一份空白的檔案。請多勾其他欄位，或改選已完成評分的面試。',
    );
  }
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: path,
    useStyles: true,
    useSharedStrings: false,
  });
  const counts = sheets.map(() => 0);
  try {
    for (const spec of kept) {
      const sheet = addTableSheet(book, spec.name, headersOf(spec));
      try {
        for await (const rows of spec.batches) {
          for (const r of rows) {
            sheet
              .addRow(
                spec.columns.flatMap((c) => {
                  if (!c.spread) return [c.value(r)];
                  const cells = new Map(c.spread(r));
                  return spec.spreadNames.map((n) => cells.get(n) ?? null);
                }),
              )
              .commit();
          }
          counts[sheets.indexOf(spec)]! += rows.length;
        }
      } finally {
        sheet.commit();
      }
    }
  } finally {
    // 中途出錯也要把檔案關掉，暫存資料夾才刪得乾淨。
    await book.commit();
  }
  return counts;
}

/**
 * 面試與回答資料集：主工作表放勾選的欄位（不含各維度分數）；勾了各維度分數時，
 * 每套評分設定再各一張工作表，放同樣的欄位加上那套的維度，只列用那套評分的面試。
 */
async function interviewBook<Row>(
  path: string,
  actor: Admin,
  filter: ExportFilter,
  main: { name: string; columns: ColumnDef<Row>[] },
  load: (setId?: string) => AsyncIterable<Row[]>,
): Promise<number> {
  const plain = main.columns.filter((c) => !c.spread);
  const withScores = plain.length < main.columns.length;
  const sets = withScores ? await scoringSetSheets(actor, filter) : [];
  const taken = new Set([main.name]);
  const sheets: SheetSpec<Row>[] = [
    { name: main.name, columns: plain, batches: load(), spreadNames: [] },
    ...sets.map((set) => {
      const name = excelSheetName(set.name, taken);
      taken.add(name);
      return { name, columns: main.columns, batches: load(set.setId), spreadNames: set.dimensions };
    }),
  ];
  const [mainRows, ...setRows] = await writeBook(path, sheets);
  return plain.length > 0 ? mainRows! : setRows.reduce((a, b) => a + b, 0);
}

async function* once<Row>(rows: Promise<Row[]>): AsyncGenerator<Row[]> {
  yield await rows;
}

/**
 * 同時進行的匯出數上限：每一份都要查資料庫、寫暫存檔，管理員連按或多人同時匯出時，
 * 不讓它們一起吃掉伺服器的記憶體與資料庫連線。
 */
const MAX_CONCURRENT_EXPORTS = 2;
let runningExports = 0;

/** 寫進操作日誌的條件：搜尋文字可能是學號或信箱，只記有沒有填。 */
function auditFilter(f: ExportFilter) {
  const { q, ...rest } = f;
  return { ...rest, ...(q ? { q: '（有填，內容不記錄）' } : {}) };
}

/**
 * 自訂匯出（RPT-07）：選資料集、條件與欄位，產生 Excel；勾了各維度分數時每套評分設定另有一張工作表。
 * 先算筆數，超過上限就請管理員縮小條件；每次匯出都寫操作日誌。
 */
export async function exportData(
  actor: Admin,
  query: ExportQuery,
  ctx: { ip: string },
  {
    now = new Date(),
    limits = EXPORT_LIMITS,
    batchSize = BATCH,
  }: { now?: Date; limits?: typeof EXPORT_LIMITS; batchSize?: number } = {},
): Promise<{ filename: string; buffer: Buffer; rows: number }> {
  const { dataset, columns: keys, ...filter } = query;
  assertScope(actor, filter);
  assertColumns(dataset, keys);
  const limit = limits[dataset];
  const total = await countRows(actor, dataset, filter);
  if (total > limit) {
    throw new AppError(
      'validation_error',
      `符合條件的資料有 ${total.toLocaleString('en-US')} 筆，超過一次最多可匯出的 ${limit.toLocaleString('en-US')} 筆。請縮小日期區間，或加上系所、屆別、職位的條件再匯出。`,
    );
  }

  if (runningExports >= MAX_CONCURRENT_EXPORTS) {
    throw new AppError('rate_limited', '目前已經有其他匯出在進行，請等一下再試。');
  }
  runningExports += 1;
  const dir = await mkdtemp(join(tmpdir(), 'mockmate-export-'));
  try {
    const path = join(dir, 'export.xlsx');
    const name = EXPORT_DATASET_LABEL[dataset];
    let rows: number;
    switch (dataset) {
      case 'interviews': {
        const columns = pickColumns(EXPORT_COLUMNS.interviews, keys);
        rows = await interviewBook(path, actor, filter, { name, columns }, (setId) =>
          loadInterviews(actor, filter, batchSize, setId),
        );
        break;
      }
      case 'answers': {
        const columns = pickColumns(EXPORT_COLUMNS.answers, keys);
        rows = await interviewBook(path, actor, filter, { name, columns }, (setId) =>
          loadAnswers(actor, filter, batchSize, setId),
        );
        break;
      }
      case 'students': {
        const columns = pickColumns(EXPORT_COLUMNS.students, keys);
        [rows] = (await writeBook(path, [
          { name, columns, batches: once(loadStudents(actor, filter)), spreadNames: [] },
        ])) as [number];
        break;
      }
    }

    await getDb().$transaction((tx) =>
      writeAudit(tx, {
        actorId: actor.userId,
        action: 'data.export',
        targetType: 'export',
        departmentId: actor.role === 'dept_admin' ? actor.departmentId : filter.departmentId,
        after: { dataset, filter: auditFilter(filter), columns: keys, rows },
        ip: ctx.ip,
      }),
    );

    return {
      filename: exportFilename(now, dataset),
      buffer: await readFile(path),
      rows,
    };
  } finally {
    runningExports -= 1;
    await rm(dir, { recursive: true, force: true });
  }
}
