import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { stopQueue } from '@/server/jobs/queue';
import {
  buildTodos,
  getAdminTodos,
  statusWarnings,
  type TodoFacts,
} from '@/server/services/admin-todos';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

afterAll(stopQueue);
const NOW = new Date('2026-12-18T12:00:00+08:00');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const quiet: TodoFacts = {
  pendingReviews: 0,
  scoringFailed: 0,
  lastBackupAt: NOW,
  idCodesMissing: 0,
  untestedInjectionCases: 0,
  budgetRatio: 0,
};
const kinds = (f: Partial<TodoFacts>, role: 'super_admin' | 'dept_admin' = 'super_admin') =>
  buildTodos(role, { ...quiet, ...f }, NOW).map((t) => t.kind);

describe('待處理清單：門檻', () => {
  it('什麼事都沒有就是空的', () => {
    expect(kinds({})).toEqual([]);
  });

  it('從未備份、剛好 2 天不算過期、超過 2 天才算', () => {
    expect(kinds({ lastBackupAt: null })).toEqual(['no_backup']);
    expect(kinds({ lastBackupAt: daysAgo(2) })).toEqual([]);
    expect(kinds({ lastBackupAt: new Date(daysAgo(2).getTime() - 1) })).toEqual(['backup_stale']);
  });

  it('費用 80% 才提醒，79% 不提醒；沒有預算時不提醒', () => {
    expect(kinds({ budgetRatio: 0.79 })).toEqual([]);
    expect(kinds({ budgetRatio: 0.8 })).toEqual(['budget_high']);
    expect(kinds({ budgetRatio: null })).toEqual([]);
  });

  it('數量項目帶數量，連結指向對應頁面', () => {
    const todos = buildTodos(
      'super_admin',
      {
        ...quiet,
        scoringFailed: 2,
        pendingReviews: 3,
        idCodesMissing: 1,
        untestedInjectionCases: 4,
      },
      NOW,
    );
    expect(todos.map((t) => [t.kind, t.count, t.href])).toEqual([
      ['scoring_failed', 2, '/admin/interviews?status=score_failed'],
      ['pending_review', 3, '/admin/review-queue'],
      ['student_id_codes_missing', 1, '/admin/options'],
      ['ai_route_untested', 4, '/admin/injection-rules'],
    ]);
    expect(todos[0]!.text).toBe('2 場評分失敗');
  });

  it('系所管理員不會看到全站項目', () => {
    const all: Partial<TodoFacts> = {
      pendingReviews: 1,
      scoringFailed: 1,
      lastBackupAt: null,
      idCodesMissing: 1,
      untestedInjectionCases: 1,
      budgetRatio: 1,
    };
    expect(kinds(all, 'dept_admin')).toEqual(['scoring_failed', 'pending_review']);
  });
});

describe('系統狀態警示門檻', () => {
  it('成功率 90% 剛好不警示，低於才警示', () => {
    expect(statusWarnings.aiRateLow(0.9)).toBe(false);
    expect(statusWarnings.aiRateLow(0.899)).toBe(true);
    expect(statusWarnings.aiRateLow(null)).toBe(false);
  });
  it('磁碟剩 20% 剛好不警示，低於才警示', () => {
    expect(statusWarnings.diskLow(20, 100)).toBe(false);
    expect(statusWarnings.diskLow(19, 100)).toBe(true);
  });
  it('備份逾期：沒有成功過或超過 2 天', () => {
    expect(statusWarnings.backupOverdue(null, NOW)).toBe(true);
    expect(statusWarnings.backupOverdue(daysAgo(2), NOW)).toBe(false);
    expect(statusWarnings.backupOverdue(daysAgo(3), NOW)).toBe(true);
  });
});

describe('getAdminTodos', () => {
  beforeEach(async () => {
    await resetDb();
    await getDb().backup.deleteMany();
  });

  it('系所管理員只算本系的評分失敗，超級管理員算全站', async () => {
    const mine = await seedDepartment('資工系');
    const other = await seedDepartment('企管系');
    const dept = await seedUser({ role: 'dept_admin', departmentId: mine.id });
    const root = await seedUser({ role: 'super_admin' });
    const a = await seedUser({ role: 'student', departmentId: mine.id });
    const b = await seedUser({ role: 'student', departmentId: other.id });
    await createFullInterview(a.id, 'score_failed', 0);
    await createFullInterview(b.id, 'score_failed', 0);
    await createFullInterview(b.id, 'scored', 0);

    const asDept = await getAdminTodos(
      { role: 'dept_admin', userId: dept.id, departmentId: mine.id } as never,
      NOW,
    );
    expect(asDept.map((t) => [t.kind, t.count])).toEqual([['scoring_failed', 1]]);

    const asRoot = await getAdminTodos({ role: 'super_admin', userId: root.id } as never, NOW);
    expect(asRoot.find((t) => t.kind === 'scoring_failed')?.count).toBe(2);
    expect(asRoot.map((t) => t.kind)).toContain('no_backup');
    expect(asRoot.map((t) => t.kind)).toContain('student_id_codes_missing');
  });
});
