import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as listStudents } from '@/app/api/admin/students/route';
import { GET as getStudent, PATCH as patchStudent } from '@/app/api/admin/students/[id]/route';
import { POST as resetStudent } from '@/app/api/admin/students/[id]/reset-password/route';
import { POST as resetPassword } from '@/app/api/auth/reset-password/route';
import { actorFromToken } from '@/server/auth/actor';
import { createSession } from '@/server/auth/session';
import { getDb } from '@/server/db';
import type { UserId } from '@/shared/ids';
import { configureMail, jsonRequest, startMailWorker, stopMailWorker } from './helpers/app';
import { mailCount, waitForMail } from './helpers/mailpit';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  await configureMail();
});

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieOf = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;
const get = (cookie: string, path: string) =>
  new Request(`http://localhost${path}`, { headers: { cookie } });

async function setup() {
  const [cs, mgmt] = await Promise.all([seedDepartment('資工系'), seedDepartment('企管系')]);
  const mine = await seedUser({ role: 'student', departmentId: cs.id });
  const theirs = await seedUser({ role: 'student', departmentId: mgmt.id });
  const csAdmin = await seedUser({ role: 'dept_admin', departmentId: cs.id });
  const root = await seedUser({ role: 'super_admin' });
  return {
    cs,
    mgmt,
    mine,
    theirs,
    csCookie: await cookieOf(csAdmin.id),
    rootCookie: await cookieOf(root.id),
  };
}

describe('學生管理的權限', () => {
  it('學生本人不能呼叫任何管理 API', async () => {
    const { mine } = await setup();
    const cookie = await cookieOf(mine.id);
    expect((await listStudents(get(cookie, '/api/admin/students'))).status).toBe(403);
    expect((await getStudent(get(cookie, '/x'), params(mine.id))).status).toBe(403);
    expect(
      (
        await patchStudent(
          jsonRequest('/x', { status: 'disabled' }, { cookie, method: 'PATCH' }),
          params(mine.id),
        )
      ).status,
    ).toBe(403);
    expect(
      (await resetStudent(jsonRequest('/x', undefined, { cookie }), params(mine.id))).status,
    ).toBe(403);
  });

  it('未登入回 401', async () => {
    expect((await listStudents(new Request('http://localhost/api/admin/students'))).status).toBe(
      401,
    );
  });

  // TRD §4：每支管理 API 都要有一筆「以他系 ID 呼叫」的測試
  it('系所管理員：清單只有本系學生', async () => {
    const { mine, csCookie } = await setup();
    const body = await (await listStudents(get(csCookie, '/api/admin/students'))).json();
    expect(body.items.map((s: { id: string }) => s.id)).toEqual([mine.id]);
    expect(body.total).toBe(1);
  });

  it('系所管理員：GET 他系學生回 404', async () => {
    const { theirs, mine, csCookie } = await setup();
    expect((await getStudent(get(csCookie, '/x'), params(theirs.id))).status).toBe(404);
    expect((await getStudent(get(csCookie, '/x'), params(mine.id))).status).toBe(200);
  });

  it('系所管理員：PATCH 他系學生回 404，資料沒有被改', async () => {
    const { theirs, mgmt, cs, csCookie } = await setup();
    for (const body of [{ status: 'disabled' }, { departmentId: cs.id }]) {
      const res = await patchStudent(
        jsonRequest('/x', body, { cookie: csCookie, method: 'PATCH' }),
        params(theirs.id),
      );
      expect(res.status).toBe(404);
    }
    expect(await getDb().user.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({
      status: 'active',
      departmentId: mgmt.id,
    });
    expect(await getDb().auditLog.count({ where: { action: { startsWith: 'student.' } } })).toBe(0);
  });

  it('系所管理員：替他系學生寄重設連結回 404，也沒有寄信', async () => {
    const { theirs, csCookie } = await setup();
    const res = await resetStudent(
      jsonRequest('/x', undefined, { cookie: csCookie }),
      params(theirs.id),
    );
    expect(res.status).toBe(404);
    expect(await mailCount(theirs.email)).toBe(0);
  });

  it('不是 UUID 的 ID 也是 404，不會變成伺服器錯誤', async () => {
    const { csCookie } = await setup();
    expect((await getStudent(get(csCookie, '/x'), params('not-a-uuid'))).status).toBe(404);
  });

  it('系所管理員不能用 departmentId 篩選看到他系', async () => {
    const { mgmt, csCookie } = await setup();
    const body = await (
      await listStudents(get(csCookie, `/api/admin/students?departmentId=${mgmt.id}`))
    ).json();
    expect(body.items).toEqual([]);
  });

  it('超級管理員看得到全站學生，可以依系所、狀態與信箱篩選', async () => {
    const { mine, theirs, mgmt, rootCookie } = await setup();
    const all = await (await listStudents(get(rootCookie, '/api/admin/students'))).json();
    expect(all.total).toBe(2);
    const one = await (
      await listStudents(get(rootCookie, `/api/admin/students?departmentId=${mgmt.id}`))
    ).json();
    expect(one.items.map((s: { id: string }) => s.id)).toEqual([theirs.id]);
    const byMail = await (
      await listStudents(
        get(rootCookie, `/api/admin/students?q=${mine.email.slice(0, 8).toUpperCase()}`),
      )
    ).json();
    expect(byMail.items.map((s: { id: string }) => s.id)).toEqual([mine.id]);
    await getDb().user.update({ where: { id: mine.id }, data: { status: 'disabled' } });
    const disabled = await (
      await listStudents(get(rootCookie, '/api/admin/students?status=disabled'))
    ).json();
    expect(disabled.items.map((s: { id: string }) => s.id)).toEqual([mine.id]);
  });

  it('清單分頁', async () => {
    const { cs, rootCookie } = await setup();
    for (let i = 0; i < 3; i++) await seedUser({ role: 'student', departmentId: cs.id });
    const page2 = await (
      await listStudents(get(rootCookie, '/api/admin/students?pageSize=2&page=2'))
    ).json();
    expect(page2).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(page2.items).toHaveLength(2);
  });
});

describe('停用與啟用（ACC-06）', () => {
  it('停用後無法登入、現有 session 立刻失效，資料保留，可重新啟用', async () => {
    const { mine, csCookie } = await setup();
    const { token } = await createSession(mine.id as UserId);
    expect(await actorFromToken(token)).not.toBeNull();

    const res = await patchStudent(
      jsonRequest('/x', { status: 'disabled' }, { cookie: csCookie, method: 'PATCH' }),
      params(mine.id),
    );
    expect(res.status).toBe(200);
    expect(await actorFromToken(token)).toBeNull();
    expect(await getDb().session.count({ where: { userId: mine.id } })).toBe(0);
    expect(await getDb().user.findUnique({ where: { id: mine.id } })).not.toBeNull();

    await patchStudent(
      jsonRequest('/x', { status: 'active' }, { cookie: csCookie, method: 'PATCH' }),
      params(mine.id),
    );
    expect((await getDb().user.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe(
      'active',
    );
    const actions = (
      await getDb().auditLog.findMany({
        where: { action: { startsWith: 'student.' } },
        orderBy: { createdAt: 'asc' },
      })
    ).map((l) => [l.action, (l.after as { status: string }).status]);
    expect(actions).toEqual([
      ['student.update', 'disabled'],
      ['student.update', 'active'],
    ]);
  });
});

describe('修正系所（ACC-08）', () => {
  it('操作日誌記錄修改前後的系所；系所管理員改走之後就看不到這位學生了', async () => {
    const { mine, cs, mgmt, csCookie } = await setup();
    const res = await patchStudent(
      jsonRequest('/x', { departmentId: mgmt.id }, { cookie: csCookie, method: 'PATCH' }),
      params(mine.id),
    );
    expect(res.status).toBe(200);

    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'student.update' } });
    expect(log).toMatchObject({
      targetId: mine.id,
      before: { status: 'active', departmentId: cs.id },
      after: { status: 'active', departmentId: mgmt.id },
      departmentId: cs.id,
    });
    expect((await getStudent(get(csCookie, '/x'), params(mine.id))).status).toBe(404);
  });

  it('不能改到已停用或不存在的系所', async () => {
    const { mine, mgmt, rootCookie } = await setup();
    await getDb().department.update({ where: { id: mgmt.id }, data: { isActive: false } });
    const inactive = await patchStudent(
      jsonRequest('/x', { departmentId: mgmt.id }, { cookie: rootCookie, method: 'PATCH' }),
      params(mine.id),
    );
    expect(inactive.status).toBe(400);
    const missing = await patchStudent(
      jsonRequest(
        '/x',
        { departmentId: '00000000-0000-4000-8000-000000000000' },
        { cookie: rootCookie, method: 'PATCH' },
      ),
      params(mine.id),
    );
    expect(missing.status).toBe(400);
  });

  it('沒有要修改的內容時回 400', async () => {
    const { mine, rootCookie } = await setup();
    const res = await patchStudent(
      jsonRequest('/x', {}, { cookie: rootCookie, method: 'PATCH' }),
      params(mine.id),
    );
    expect(res.status).toBe(400);
  });
});

describe('重設學生密碼（ACC-07）', () => {
  it('寄出重設連結，管理員看不到新密碼，學生用連結設定後所有裝置登出', async () => {
    const { mine, csCookie } = await setup();
    const { token } = await createSession(mine.id as UserId);
    const res = await resetStudent(
      jsonRequest('/x', undefined, { cookie: csCookie }),
      params(mine.id),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const mail = await waitForMail(mine.email);
    expect(mail.subject).toContain('重設');
    const done = await resetPassword(
      jsonRequest('/api/auth/reset-password', {
        token: new URL(mail.link!).searchParams.get('token'),
        password: 'student chosen password',
      }),
    );
    expect(done.status).toBe(200);
    expect(await actorFromToken(token)).toBeNull();
    expect(await getDb().auditLog.count({ where: { action: 'student.send_reset_link' } })).toBe(1);
  });

  it('尚未驗證信箱的學生收到的是驗證信；已停用的帳號不寄', async () => {
    const { cs, csCookie } = await setup();
    const fresh = await seedUser({ role: 'student', departmentId: cs.id, verified: false });
    await resetStudent(jsonRequest('/x', undefined, { cookie: csCookie }), params(fresh.id));
    expect((await waitForMail(fresh.email)).subject).toContain('驗證');

    const off = await seedUser({ role: 'student', departmentId: cs.id, status: 'disabled' });
    const res = await resetStudent(
      jsonRequest('/x', undefined, { cookie: csCookie }),
      params(off.id),
    );
    expect(res.status).toBe(400);
    expect(await mailCount(off.email)).toBe(0);
  });

  it('studentScope 以外的 cohort 篩選也可用', async () => {
    const { cs, rootCookie } = await setup();
    const cohort = await seedCohort('115 屆');
    const withCohort = await seedUser({ role: 'student', departmentId: cs.id });
    await getDb().user.update({ where: { id: withCohort.id }, data: { cohortId: cohort.id } });
    const body = await (
      await listStudents(get(rootCookie, `/api/admin/students?cohortId=${cohort.id}`))
    ).json();
    expect(body.items.map((s: { id: string }) => s.id)).toEqual([withCohort.id]);
  });
});
