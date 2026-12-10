import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DELETE as deleteRoute } from '@/app/api/admin/students/[id]/route';
import { getDb } from '@/server/db';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';
import { seedRichInterview } from './helpers/retention';

beforeEach(resetDb);

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieOf = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;
const del = (cookie: string, id: string, email: string) =>
  deleteRoute(
    jsonRequest(`/api/admin/students/${id}`, { email }, { method: 'DELETE', cookie }),
    params(id),
  );

async function setup() {
  const [cs, mgmt, cohort] = await Promise.all([
    seedDepartment('資工系'),
    seedDepartment('企管系'),
    seedCohort('115 屆'),
  ]);
  const student = await seedUser({ role: 'student', departmentId: cs.id });
  await getDb().user.update({ where: { id: student.id }, data: { cohortId: cohort.id } });
  const csAdmin = await seedUser({ role: 'dept_admin', departmentId: cs.id });
  const mgmtAdmin = await seedUser({ role: 'dept_admin', departmentId: mgmt.id });
  const root = await seedUser({ role: 'super_admin' });
  return {
    cs,
    cohort,
    student,
    csCookie: await cookieOf(csAdmin.id),
    mgmtCookie: await cookieOf(mgmtAdmin.id),
    rootCookie: await cookieOf(root.id),
    root,
  };
}

describe('刪除學生資料（ACC-12）', () => {
  it('信箱沒輸入對就不刪，什麼都不改', async () => {
    const { student, rootCookie } = await setup();
    await seedRichInterview(student.id);
    const res = await del(rootCookie, student.id, 'someone-else@school.edu.tw');
    expect(res.status).toBe(400);
    expect(await getDb().user.count({ where: { id: student.id } })).toBe(1);
    expect(await getDb().interview.count({ where: { studentId: student.id } })).toBe(1);
    expect(await getDb().auditLog.count()).toBe(0);
  });

  it('輸入正確信箱（不分大小寫）後刪除帳號與登入，面試匿名化、分數留下', async () => {
    const { student, cs, cohort, rootCookie } = await setup();
    const interviewId = await seedRichInterview(student.id);
    const ongoing = await seedRichInterview(student.id, { status: 'in_progress' });

    const res = await del(rootCookie, student.id, ` ${student.email.toUpperCase()} `);
    expect(res.status).toBe(200);

    expect(await getDb().user.count({ where: { id: student.id } })).toBe(0);
    expect(await getDb().session.count({ where: { userId: student.id } })).toBe(0);
    const done = await getDb().interview.findUniqueOrThrow({
      where: { id: interviewId },
      include: { questions: { include: { answer: true } } },
    });
    expect(done).toMatchObject({
      studentId: null,
      archivedDepartmentId: cs.id,
      archivedCohortId: cohort.id,
      status: 'scored',
      promptText: null,
      feedbackSummary: null,
    });
    expect(Number(done.totalScore)).toBe(82.5);
    expect(
      done.questions.every((q) => q.answer?.rawText === '' && q.answer.maskedText === ''),
    ).toBe(true);
    expect(await getDb().interview.findUniqueOrThrow({ where: { id: ongoing } })).toMatchObject({
      studentId: null,
      status: 'abandoned',
    });
  });

  it('操作日誌只記信箱的雜湊，任何欄位都找不到明碼信箱', async () => {
    const { student, rootCookie, root } = await setup();
    await seedRichInterview(student.id);
    await del(rootCookie, student.id, student.email);
    const [audit] = await getDb().auditLog.findMany();
    expect(audit).toMatchObject({
      actorId: root.id,
      action: 'student.delete',
      targetType: 'user',
      targetId: student.id,
      before: {
        emailHash: createHash('sha256').update(student.email.toLowerCase()).digest('hex'),
        interviews: 1,
      },
    });
    expect(JSON.stringify(audit)).not.toContain(student.email);
    expect(JSON.stringify(audit)).not.toContain('@school.edu.tw');
  });

  it('系所管理員只能刪本系的學生，他系的回 404', async () => {
    const { student, csCookie, mgmtCookie } = await setup();
    expect((await del(mgmtCookie, student.id, student.email)).status).toBe(404);
    expect(await getDb().user.count({ where: { id: student.id } })).toBe(1);
    expect((await del(csCookie, student.id, student.email)).status).toBe(200);
    const [audit] = await getDb().auditLog.findMany();
    expect(audit!.departmentId).toBe(student.departmentId);
  });

  it('學生與未登入的人不能刪', async () => {
    const { student } = await setup();
    expect((await del(await cookieOf(student.id), student.id, student.email)).status).toBe(403);
    const anonymous = await deleteRoute(
      jsonRequest(
        `/api/admin/students/${student.id}`,
        { email: student.email },
        { method: 'DELETE' },
      ),
      params(student.id),
    );
    expect(anonymous.status).toBe(401);
  });

  it('還在出題或評分的面試不能刪，沒有任何變更', async () => {
    const { student, rootCookie } = await setup();
    await seedRichInterview(student.id, { status: 'scoring' });
    const res = await del(rootCookie, student.id, student.email);
    expect(res.status).toBe(409);
    expect(await getDb().user.count({ where: { id: student.id } })).toBe(1);
  });

  it('不是學生的帳號與不存在的 id 一律 404', async () => {
    const { root, rootCookie } = await setup();
    expect((await del(rootCookie, root.id, root.email)).status).toBe(404);
    expect((await del(rootCookie, 'nope', 'x@school.edu.tw')).status).toBe(404);
  });
});
