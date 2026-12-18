import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as listInterviews } from '@/app/api/admin/interviews/route';
import { getDb } from '@/server/db';
import { listAdminInterviews } from '@/server/services/admin-interviews';
import { startMailWorker, stopMailWorker } from './helpers/app';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';
import { finishInterview } from './helpers/scoring';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'score-interview'`);
});

const base = { page: 1, pageSize: 20 };

async function interviewFor(email: string, departmentId: string, cohortId?: string) {
  const { id, student } = await finishInterview(['答'], { departmentId });
  await getDb().user.update({ where: { id: student.id }, data: { email, cohortId } });
  return id;
}

async function setup() {
  const [cs, mgmt] = await Promise.all([seedDepartment('資工系'), seedDepartment('企管系')]);
  const cohort = await seedCohort('116 屆');
  const mine = await interviewFor('b11305012@ctbc.edu.tw', cs.id, cohort.id);
  const other = await interviewFor('b11305099@ctbc.edu.tw', cs.id);
  const theirs = await interviewFor('b11305012x@ctbc.edu.tw', mgmt.id);
  const csAdmin = await seedUser({ role: 'dept_admin', departmentId: cs.id });
  const root = await seedUser({ role: 'super_admin' });
  const as = (u: { id: string }, role: 'dept_admin' | 'super_admin', departmentId?: string) =>
    ({ role, userId: u.id, departmentId }) as never;
  return {
    cs,
    mgmt,
    cohort,
    mine,
    other,
    theirs,
    csAdmin,
    csActor: as(csAdmin, 'dept_admin', cs.id),
    rootActor: as(root, 'super_admin'),
  };
}

const ids = async (actor: never, query: object) =>
  (await listAdminInterviews(actor, { ...base, ...query })).items.map((i) => i.id).sort();

describe('面試紀錄搜尋', () => {
  it('學號或信箱：不分大小寫、部分比對', async () => {
    const { rootActor, mine, theirs, other } = await setup();
    expect(await ids(rootActor, { q: 'B11305012' })).toEqual([mine, theirs].sort());
    expect(await ids(rootActor, { q: 'b11305012@' })).toEqual([mine]);
    expect(await ids(rootActor, { q: '305099' })).toEqual([other]);
    expect(await ids(rootActor, { q: 'zzz' })).toEqual([]);
  });

  it('可再依系所與畢業屆別篩選', async () => {
    const { rootActor, cs, mgmt, cohort, mine, other, theirs } = await setup();
    expect(await ids(rootActor, { departmentId: cs.id })).toEqual([mine, other].sort());
    expect(await ids(rootActor, { departmentId: mgmt.id })).toEqual([theirs]);
    expect(await ids(rootActor, { cohortId: cohort.id })).toEqual([mine]);
    expect(await ids(rootActor, { q: 'b11305', cohortId: cohort.id, departmentId: cs.id })).toEqual(
      [mine],
    );
  });

  it('系所管理員搜不到他系學生，帶他系的系所條件也一樣', async () => {
    const { csActor, mgmt, mine, other, theirs } = await setup();
    expect(await ids(csActor, { q: 'b11305012' })).toEqual([mine]);
    expect(await ids(csActor, { q: 'b11305012x' })).toEqual([]);
    expect(await ids(csActor, { departmentId: mgmt.id })).toEqual([]);
    expect(await ids(csActor, {})).toEqual([mine, other].sort());
    expect(await ids(csActor, {})).not.toContain(theirs);
  });

  it('指定學生：只列這位學生的面試；系所管理員指定他系學生是空清單', async () => {
    const { rootActor, csActor, mine, theirs } = await setup();
    const of = async (id: string) =>
      (await getDb().interview.findUniqueOrThrow({ where: { id } })).studentId!;
    expect(await ids(rootActor, { studentId: await of(mine) })).toEqual([mine]);
    expect(await ids(csActor, { studentId: await of(mine) })).toEqual([mine]);
    expect(await ids(csActor, { studentId: await of(theirs) })).toEqual([]);
  });

  it('API 接受 q，並檢查網址參數', async () => {
    const { csAdmin, mine } = await setup();
    const cookie = (await requestAs(csAdmin.id)).headers.get('cookie')!;
    const res = await listInterviews(
      new Request('http://localhost/api/admin/interviews?q=B11305012%40', { headers: { cookie } }),
    );
    expect((await res.json()).items.map((i: { id: string }) => i.id)).toEqual([mine]);
    const bad = await listInterviews(
      new Request('http://localhost/api/admin/interviews?cohortId=nope', { headers: { cookie } }),
    );
    expect(bad.status).toBe(400);
  });
});
