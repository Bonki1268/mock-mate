import { beforeEach, describe, expect, it } from 'vitest';
import { POST as logout } from '@/app/api/auth/logout/route';
import { hashPassword } from '@/server/auth/password';
import { sessionCookie } from '@/server/auth/session';
import { getDb } from '@/server/db';
import { login as logIn } from '@/server/services/auth';
import { getDashboard, type StatsFilter } from '@/server/services/stats';
import { runRetention } from '@/server/services/retention';
import { updateReview } from '@/server/services/review-queue';
import { updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { jsonRequest } from './helpers/app';
import { resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';
import { seedRichInterview } from './helpers/retention';

const NOW = new Date('2026-12-18T03:30:00+08:00');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeEach(resetDb);

async function seedStudent(over: { createdDaysAgo?: number } = {}) {
  const dept = await seedDepartment(`資工系 ${Math.random()}`);
  const cohort = await seedCohort(`115 屆 ${Math.random()}`);
  const user = await seedUser({ role: 'student', departmentId: dept.id });
  await getDb().user.update({
    where: { id: user.id },
    data: { cohortId: cohort.id, createdAt: daysAgo(over.createdDaysAgo ?? 800) },
  });
  return { user, dept, cohort };
}

async function login(userId: string, lastSeenDaysAgo: number) {
  await getDb().session.create({
    data: {
      userId,
      tokenHash: `t-${userId}-${lastSeenDaysAgo}`,
      expiresAt: daysAgo(lastSeenDaysAgo - 7),
      lastSeenAt: daysAgo(lastSeenDaysAgo),
    },
  });
}

describe('保存期限的匿名化（OPS-01）', () => {
  it('超過 retention_days 的面試清掉文字與學生關聯，分數與統計用的欄位保留', async () => {
    const { user, dept, cohort } = await seedStudent();
    const old = await seedRichInterview(user.id, { startedAt: daysAgo(400) });
    const recent = await seedRichInterview(user.id, { startedAt: daysAgo(30) });

    const result = await runRetention(NOW);
    expect(result.anonymizedInterviews).toBe(1);

    const after = await getDb().interview.findUniqueOrThrow({
      where: { id: old },
      include: { questions: { include: { answer: true } }, scores: true },
    });
    expect(after).toMatchObject({
      studentId: null,
      archivedDepartmentId: dept.id,
      archivedCohortId: cohort.id,
      promptText: null,
      scoringPromptText: null,
      feedbackSummary: null,
      ratingComment: null,
      reviewNote: null,
      status: 'scored',
      rating: 4,
    });
    expect(Number(after.totalScore)).toBe(82.5);
    expect(after.scores.map((s) => [Number(s.score), s.comment])).toEqual([[80, null]]);
    for (const q of after.questions) {
      expect(q.answer).toMatchObject({ rawText: '', maskedText: '', feedback: null });
    }

    const untouched = await getDb().interview.findUniqueOrThrow({
      where: { id: recent },
      include: { questions: { include: { answer: true } } },
    });
    expect(untouched.studentId).toBe(user.id);
    expect(untouched.promptText).toBe('出題提示詞');
    expect(untouched.questions[0]!.answer!.rawText).toContain('王小明');
  });

  it('還在出題、作答或評分的面試不動，即使很舊', async () => {
    const { user } = await seedStudent();
    const ids: string[] = [];
    for (const status of ['generating', 'in_progress', 'scoring'] as const) {
      ids.push(await seedRichInterview(user.id, { startedAt: daysAgo(500), status }));
    }
    expect((await runRetention(NOW)).anonymizedInterviews).toBe(0);
    const rows = await getDb().interview.findMany({ where: { id: { in: ids } } });
    expect(rows.every((r) => r.studentId === user.id)).toBe(true);
  });

  it('retention_days 取自設定', async () => {
    const { user } = await seedStudent();
    await seedRichInterview(user.id, { startedAt: daysAgo(40) });
    expect((await runRetention(NOW)).anonymizedInterviews).toBe(0);
    await updateSettings(
      { role: 'super_admin', userId: user.id } as Extract<Actor, { role: 'super_admin' }>,
      { retention_days: 30 },
      { ip: '127.0.0.1' },
    );
    expect((await runRetention(NOW)).anonymizedInterviews).toBe(1);
  });

  it('重跑不會再改變結果；分批處理也一樣', async () => {
    const { user } = await seedStudent();
    await login(user.id, 3);
    for (let i = 0; i < 5; i += 1)
      await seedRichInterview(user.id, { startedAt: daysAgo(400 + i) });
    expect(await runRetention(NOW, 2)).toEqual({ anonymizedInterviews: 5, deletedStudents: 0 });
    expect(await runRetention(NOW, 2)).toEqual({ anonymizedInterviews: 0, deletedStudents: 0 });
    expect(await getDb().interview.count({ where: { studentId: null } })).toBe(5);
  });

  it('沒有面試、也沒在期限內登入過的學生帳號一併刪除；有面試或近期登入過的保留', async () => {
    await seedStudent();
    const idleWithOldLogin = await seedStudent();
    await login(idleWithOldLogin.user.id, 500);
    const active = await seedStudent();
    await login(active.user.id, 10);
    const hasRecentInterview = await seedStudent();
    await seedRichInterview(hasRecentInterview.user.id, { startedAt: daysAgo(5) });
    const newcomer = await seedStudent({ createdDaysAgo: 3 });
    const admin = await seedUser({ role: 'super_admin' });
    await getDb().user.update({ where: { id: admin.id }, data: { createdAt: daysAgo(900) } });
    const expiredStudent = await seedStudent();
    await seedRichInterview(expiredStudent.user.id, { startedAt: daysAgo(450) });

    const result = await runRetention(NOW);
    expect(result).toEqual({ anonymizedInterviews: 1, deletedStudents: 3 });
    const left = await getDb().user.findMany({ select: { id: true } });
    expect(left.map((u) => u.id).sort()).toEqual(
      [active.user.id, hasRecentInterview.user.id, newcomer.user.id, admin.id].sort(),
    );
    expect(await getDb().session.count({ where: { userId: idleWithOldLogin.user.id } })).toBe(0);
  });

  it('昨天登入後登出的學生不會被刪：登出會刪掉 session，所以要看最後登入時間', async () => {
    const { user } = await seedStudent();
    await getDb().user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword('correct horse battery') },
    });
    const { token } = await logIn({ email: user.email, password: 'correct horse battery' });
    const cookie = sessionCookie(token).split(';')[0]!;
    const res = await logout(jsonRequest('/api/auth/logout', {}, { cookie }));
    expect(res.status).toBe(200);
    expect(await getDb().session.count({ where: { userId: user.id } })).toBe(0);

    const tomorrow = new Date(Date.now() + 86_400_000);
    expect(await runRetention(tomorrow)).toEqual({ anonymizedInterviews: 0, deletedStudents: 0 });
    expect(await getDb().user.count({ where: { id: user.id } })).toBe(1);
  });

  it('匿名化時操作日誌裡的檢視備註也換掉，其他日誌不動', async () => {
    const { user } = await seedStudent();
    const old = await seedRichInterview(user.id, { startedAt: daysAgo(400) });
    const recent = await seedRichInterview(user.id, { startedAt: daysAgo(30) });
    await getDb().interview.updateMany({ data: { reviewStatus: 'pending', reviewNote: null } });
    const root = {
      role: 'super_admin',
      userId: (await seedUser({ role: 'super_admin' })).id as UserId,
    } as const;
    for (const id of [old, recent]) {
      await updateReview(root, id, { reviewNote: '學生說家人住院' }, { ip: '127.0.0.1' });
      await updateReview(
        root,
        id,
        { reviewNote: '已聯絡導師', reviewed: true },
        { ip: '127.0.0.1' },
      );
    }

    await runRetention(NOW);

    const notes = async (id: string) =>
      (
        await getDb().auditLog.findMany({
          where: { action: 'interview.review', targetId: id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => [
        (a.before as { reviewNote: string | null }).reviewNote,
        (a.after as { reviewNote: string | null }).reviewNote,
      ]);
    expect(await notes(old)).toEqual([
      [null, '[已匿名化]'],
      ['[已匿名化]', '[已匿名化]'],
    ]);
    expect(await notes(recent)).toEqual([
      [null, '學生說家人住院'],
      ['學生說家人住院', '已聯絡導師'],
    ]);
    const [review] = await getDb().auditLog.findMany({
      where: { action: 'interview.review', targetId: old },
      orderBy: { createdAt: 'desc' },
    });
    expect(review!.after).toMatchObject({ reviewStatus: 'reviewed' });
  });

  it('每次執行寫一筆摘要的操作日誌，沒有操作者', async () => {
    const { user } = await seedStudent();
    await seedRichInterview(user.id, { startedAt: daysAgo(400) });
    await runRetention(NOW);
    await runRetention(NOW);
    const audits = await getDb().auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      actorId: null,
      action: 'retention.run',
      targetType: 'retention',
      ip: 'system',
      after: { retentionDays: 365, anonymizedInterviews: 1, deletedStudents: 1 },
    });
    expect(audits[1]!.after).toMatchObject({ anonymizedInterviews: 0, deletedStudents: 0 });
  });

  it('統計仍包含匿名化的面試：依系所與屆別篩選、平均分數都不變', async () => {
    const { user, dept, cohort } = await seedStudent();
    const id = await seedRichInterview(user.id, { startedAt: daysAgo(400) });
    const { scoringScheme } = await getDb().interview.findUniqueOrThrow({
      where: { id },
      select: { scoringScheme: { select: { setId: true } } },
    });
    const root = { role: 'super_admin', userId: user.id as UserId } as const;
    const filter = { setId: scoringScheme.setId } satisfies Partial<StatsFilter>;

    const before = await getDashboard(root, {
      ...filter,
      cohortId: cohort.id,
      departmentId: dept.id,
    });
    await runRetention(NOW);
    const after = await getDashboard(root, {
      ...filter,
      cohortId: cohort.id,
      departmentId: dept.id,
    });

    expect(before.cards).toMatchObject({ interviews: 1, students: 1, averageScore: 82.5 });
    expect(after.cards).toMatchObject({ interviews: 1, students: 0, averageScore: 82.5 });
    expect(after.byDepartment.map((d) => [d.id, d.average])).toEqual([[dept.id, 82.5]]);
    const other = await getDashboard(root, { ...filter, cohortId: (await seedCohort('別屆')).id });
    expect(other.cards.interviews).toBe(0);
  });
});
