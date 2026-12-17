import { getDb } from '@/server/db';
import type { Actor } from '@/server/auth/actor';
import { monthlySpend } from '@/server/ai/budget';
import { interviewScope } from '@/server/repos/scope';
import { countPendingReviews } from '@/server/services/review-queue';
import { getSetting } from '@/server/settings/service';

type Admin = Extract<Actor, { role: 'dept_admin' | 'super_admin' }>;

const DAY_MS = 86_400_000;

/** 儀表板「待處理」與系統狀態頁標警示用的門檻，只在這裡改。 */
export const THRESHOLDS = {
  aiSuccessRateMin: 0.9,
  diskFreeRatioMin: 0.2,
  backupMaxAgeDays: 2,
  budgetRatioMax: 0.8,
} as const;

export const TODO_KINDS = [
  'pending_review',
  'scoring_failed',
  'no_backup',
  'backup_stale',
  'student_id_codes_missing',
  'ai_route_untested',
  'budget_high',
] as const;

export type AdminTodo = {
  kind: (typeof TODO_KINDS)[number];
  count?: number;
  href: string;
};

/** 算待處理要用的數字；系所管理員只會有前兩項（本系），其他是 null。 */
export type TodoFacts = {
  pendingReviews: number;
  scoringFailed: number;
  lastBackupAt: Date | null;
  idCodesMissing: number;
  untestedInjectionCases: number;
  budgetRatio: number | null;
};

type Rule = {
  kind: AdminTodo['kind'];
  /** 只有超級管理員看得到的是全站項目。 */
  superOnly: boolean;
  severity: 'warn' | 'bad';
  href: string;
  /** 沒有事就回 false（不出現）。 */
  active: (f: TodoFacts, now: Date) => boolean;
  count?: (f: TodoFacts) => number;
  text: (count: number) => string;
  hint: string;
};

export const TODO_RULES: readonly Rule[] = [
  {
    kind: 'scoring_failed',
    superOnly: false,
    severity: 'bad',
    href: '/admin/interviews?status=score_failed',
    active: (f) => f.scoringFailed > 0,
    count: (f) => f.scoringFailed,
    text: (n) => `${n} 場評分失敗`,
    hint: '打開該場面試，按「重新評分」。',
  },
  {
    kind: 'pending_review',
    superOnly: false,
    severity: 'warn',
    href: '/admin/review-queue',
    active: (f) => f.pendingReviews > 0,
    count: (f) => f.pendingReviews,
    text: (n) => `${n} 場面試待檢視`,
    hint: '分數或回答有異常，確認後標示已檢視。',
  },
  {
    kind: 'no_backup',
    superOnly: true,
    severity: 'bad',
    href: '/admin/status',
    active: (f) => f.lastBackupAt === null,
    text: () => '還沒有備份過',
    hint: '到系統狀態按「立即備份」。',
  },
  {
    kind: 'backup_stale',
    superOnly: true,
    severity: 'bad',
    href: '/admin/status',
    active: (f, now) =>
      f.lastBackupAt !== null &&
      now.getTime() - f.lastBackupAt.getTime() > THRESHOLDS.backupMaxAgeDays * DAY_MS,
    text: () => `超過 ${THRESHOLDS.backupMaxAgeDays} 天沒有成功備份`,
    hint: '到系統狀態看失敗原因，或先手動備份。',
  },
  {
    kind: 'student_id_codes_missing',
    superOnly: true,
    severity: 'warn',
    href: '/admin/options',
    active: (f) => f.idCodesMissing > 0,
    count: (f) => f.idCodesMissing,
    text: (n) => `${n} 個系所或屆別還沒設定學號代碼`,
    hint: '沒有代碼，學號對不到系所與屆別，學生註冊時要自己選。',
  },
  {
    kind: 'ai_route_untested',
    superOnly: true,
    severity: 'warn',
    href: '/admin/injection-rules',
    active: (f) => f.untestedInjectionCases > 0,
    count: (f) => f.untestedInjectionCases,
    text: (n) => `${n} 則注入測試還沒跑過`,
    hint: '到注入攻擊規則頁按「執行測試」。',
  },
  {
    kind: 'budget_high',
    superOnly: true,
    severity: 'warn',
    href: '/admin/status',
    active: (f) => f.budgetRatio !== null && f.budgetRatio >= THRESHOLDS.budgetRatioMax,
    text: () => `本月費用已達預算的 ${THRESHOLDS.budgetRatioMax * 100}% 以上`,
    hint: '快用完時，新面試會暫停；必要時到系統設定調高預算。',
  },
];

export type TodoView = AdminTodo & {
  severity: Rule['severity'];
  text: string;
  hint: string;
};

/** 依規則表產生待處理清單；不是超級管理員的就看不到全站項目。 */
export function buildTodos(role: Admin['role'], facts: TodoFacts, now = new Date()): TodoView[] {
  return TODO_RULES.filter((r) => (role === 'super_admin' || !r.superOnly) && r.active(facts, now))
    .map((r) => {
      const count = r.count?.(facts);
      return {
        kind: r.kind,
        href: r.href,
        ...(count === undefined ? {} : { count }),
        severity: r.severity,
        text: r.text(count ?? 0),
        hint: r.hint,
      };
    })
    .sort((a, b) => Number(b.severity === 'bad') - Number(a.severity === 'bad'));
}

export async function getAdminTodos(actor: Admin, now = new Date()): Promise<TodoView[]> {
  const db = getDb();
  const isSuper = actor.role === 'super_admin';
  const [pendingReviews, scoringFailed] = await Promise.all([
    countPendingReviews(actor),
    db.interview.count({ where: { AND: [interviewScope(actor), { status: 'score_failed' }] } }),
  ]);
  const facts: TodoFacts = {
    pendingReviews,
    scoringFailed,
    lastBackupAt: null,
    idCodesMissing: 0,
    untestedInjectionCases: 0,
    budgetRatio: null,
  };
  if (isSuper) {
    const [backup, depts, cohorts, untested, spent, budget] = await Promise.all([
      db.backup.findFirst({
        where: { status: 'ok' },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      }),
      db.department.count({ where: { isActive: true, studentIdCode: null } }),
      db.cohort.count({ where: { isActive: true, studentIdCode: null } }),
      db.injectionTestCase.count({ where: { lastRunAt: null } }),
      monthlySpend(db, now),
      getSetting('monthly_budget'),
    ]);
    facts.lastBackupAt = backup?.startedAt ?? null;
    facts.idCodesMissing = depts + cohorts;
    facts.untestedInjectionCases = untested;
    facts.budgetRatio = budget > 0 ? spent / budget : null;
  }
  return buildTodos(actor.role, facts, now);
}

/** 系統狀態頁用：每個判斷都回「要不要警示」，文字由頁面寫。 */
export const statusWarnings = {
  aiRateLow: (rate: number | null) => rate !== null && rate < THRESHOLDS.aiSuccessRateMin,
  diskLow: (freeBytes: number, totalBytes: number) =>
    totalBytes > 0 && freeBytes / totalBytes < THRESHOLDS.diskFreeRatioMin,
  budgetHigh: (ratio: number | null) => ratio !== null && ratio >= THRESHOLDS.budgetRatioMax,
  backupOverdue: (lastOkAt: Date | null, now = new Date()) =>
    lastOkAt === null || now.getTime() - lastOkAt.getTime() > THRESHOLDS.backupMaxAgeDays * DAY_MS,
};
