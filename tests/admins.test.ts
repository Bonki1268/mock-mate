import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as listAdmins, POST as createAdmin } from '@/app/api/admin/admins/route';
import { PATCH as patchAdmin } from '@/app/api/admin/admins/[id]/route';
import { POST as sendReset } from '@/app/api/admin/admins/[id]/reset-password/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as resetPassword } from '@/app/api/auth/reset-password/route';
import { actorFromToken } from '@/server/auth/actor';
import { hashPassword } from '@/server/auth/password';
import { createSession } from '@/server/auth/session';
import { createFirstSuperAdmin } from '@/server/cli/create-admin';
import { getDb } from '@/server/db';
import { resetRateLimits } from '@/server/http/rate-limit';
import { countActiveSuperAdmins } from '@/server/services/admins';
import type { UserId } from '@/shared/ids';
import { configureMail, jsonRequest, startMailWorker, stopMailWorker } from './helpers/app';
import { mailCount, waitForMail } from './helpers/mailpit';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  await configureMail();
});

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieOf = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;

/** 一位真的能登入（有密碼）的超級管理員。 */
async function usableSuperAdmin() {
  const user = await seedUser({ role: 'super_admin' });
  await getDb().user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword('a good password') },
  });
  return user;
}

const patch = (cookie: string, id: string, body: unknown) =>
  patchAdmin(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id));

describe('新增管理員', () => {
  it('只有超級管理員能新增、查看管理員', async () => {
    const dept = await seedDepartment('資工系');
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const cookie = await cookieOf(deptAdmin.id);
    const body = { email: 'x@school.edu.tw', role: 'super_admin' };
    expect((await createAdmin(jsonRequest('/api/admin/admins', body, { cookie }))).status).toBe(
      403,
    );
    expect(
      (await listAdmins(new Request('http://localhost/api/admin/admins', { headers: { cookie } })))
        .status,
    ).toBe(403);
    expect(await getDb().user.count({ where: { email: 'x@school.edu.tw' } })).toBe(0);
  });

  it('系所管理員一定要選系所，也不能選已停用的系所', async () => {
    const cookie = await cookieOf((await usableSuperAdmin()).id);
    const dept = await seedDepartment('資工系');
    const none = await createAdmin(
      jsonRequest('/api/admin/admins', { email: 'a@x.edu', role: 'dept_admin' }, { cookie }),
    );
    expect(none.status).toBe(400);

    await getDb().department.update({ where: { id: dept.id }, data: { isActive: false } });
    const inactive = await createAdmin(
      jsonRequest(
        '/api/admin/admins',
        { email: 'a@x.edu', role: 'dept_admin', departmentId: dept.id },
        { cookie },
      ),
    );
    expect(inactive.status).toBe(400);
    expect(await getDb().user.count({ where: { email: 'a@x.edu' } })).toBe(0);
  });

  it('建立後寄出設定密碼信，對方設好密碼就能登入，過程中沒有人經手密碼', async () => {
    const root = await usableSuperAdmin();
    const dept = await seedDepartment('資工系');
    const res = await createAdmin(
      jsonRequest(
        '/api/admin/admins',
        { email: 'Chen@School.edu.tw', role: 'dept_admin', departmentId: dept.id },
        { cookie: await cookieOf(root.id) },
      ),
    );
    expect(res.status).toBe(201);

    const created = await getDb().user.findUniqueOrThrow({
      where: { email: 'chen@school.edu.tw' },
    });
    expect(created).toMatchObject({ role: 'dept_admin', departmentId: dept.id, passwordHash: '' });
    expect(created.emailVerifiedAt).not.toBeNull();

    // 還沒設定密碼之前，任何密碼都登不進去
    const before = await login(
      jsonRequest('/api/auth/login', { email: created.email, password: 'x'.repeat(8) }),
    );
    expect(before.status).toBe(401);

    const mail = await waitForMail(created.email);
    const link = new URL(mail.link!);
    expect(link.searchParams.get('welcome')).toBe('1');
    const set = await resetPassword(
      jsonRequest('/api/auth/reset-password', {
        token: link.searchParams.get('token'),
        password: 'my own password',
      }),
    );
    expect(set.status).toBe(200);
    const after = await login(
      jsonRequest('/api/auth/login', { email: created.email, password: 'my own password' }),
    );
    expect(await after.json()).toEqual({ role: 'dept_admin', home: '/admin' });

    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'admin.create' } });
    expect(log).toMatchObject({ actorId: root.id, targetId: created.id, departmentId: dept.id });
    expect(JSON.stringify(log.after)).not.toContain('passwordHash');
  });

  it('信箱已經有帳號時不能再建立', async () => {
    const root = await usableSuperAdmin();
    const student = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('資工系')).id,
    });
    const res = await createAdmin(
      jsonRequest(
        '/api/admin/admins',
        { email: student.email, role: 'super_admin' },
        { cookie: await cookieOf(root.id) },
      ),
    );
    expect(res.status).toBe(409);
  });

  it('超級管理員可以替管理員寄重設連結，沒設定過密碼的收到設定密碼信', async () => {
    const root = await usableSuperAdmin();
    const cookie = await cookieOf(root.id);
    const dept = await seedDepartment('資工系');
    const withPassword = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    expect(
      (await sendReset(jsonRequest('/x', undefined, { cookie }), params(withPassword.id))).status,
    ).toBe(200);
    expect((await waitForMail(withPassword.email)).subject).toContain('重設');

    const pending = await getDb().user.create({
      data: {
        email: 'new@school.edu.tw',
        passwordHash: '',
        role: 'dept_admin',
        departmentId: dept.id,
        emailVerifiedAt: new Date(),
      },
    });
    await sendReset(jsonRequest('/x', undefined, { cookie }), params(pending.id));
    expect((await waitForMail(pending.email)).subject).toContain('設定密碼');

    const log = await getDb().auditLog.count({ where: { action: 'admin.send_reset_link' } });
    expect(log).toBe(2);
  });

  it('學生的 ID 不能當成管理員操作', async () => {
    const root = await usableSuperAdmin();
    const student = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('資工系')).id,
    });
    const cookie = await cookieOf(root.id);
    expect((await patch(cookie, student.id, { status: 'disabled' })).status).toBe(404);
    expect(
      (await sendReset(jsonRequest('/x', undefined, { cookie }), params(student.id))).status,
    ).toBe(404);
  });
});

describe('最後一位超級管理員', () => {
  it('不能停用或降級最後一位可登入的超級管理員', async () => {
    const only = await usableSuperAdmin();
    const dept = await seedDepartment('資工系');
    const cookie = await cookieOf(only.id);
    const disable = await patch(cookie, only.id, { status: 'disabled' });
    expect(disable.status).toBe(409);
    expect((await disable.json()).error.message).toContain('最後一位');
    expect(
      (await patch(cookie, only.id, { role: 'dept_admin', departmentId: dept.id })).status,
    ).toBe(409);
    expect((await getDb().user.findUniqueOrThrow({ where: { id: only.id } })).status).toBe(
      'active',
    );
  });

  it('還沒設定密碼的超級管理員不算備援', async () => {
    const only = await usableSuperAdmin();
    await seedUser({ role: 'super_admin' }); // passwordHash 'x'：下面改成未設定
    await getDb().user.updateMany({
      where: { id: { not: only.id }, role: 'super_admin' },
      data: { passwordHash: '' },
    });
    expect(await countActiveSuperAdmins()).toBe(1);
    expect((await patch(await cookieOf(only.id), only.id, { status: 'disabled' })).status).toBe(
      409,
    );
  });

  it('有第二位時可以停用，被停用者的 session 立刻失效', async () => {
    const a = await usableSuperAdmin();
    const b = await usableSuperAdmin();
    const { token } = await createSession(b.id as UserId);
    expect(await actorFromToken(token)).not.toBeNull();
    expect((await patch(await cookieOf(a.id), b.id, { status: 'disabled' })).status).toBe(200);
    expect(await actorFromToken(token)).toBeNull();
    expect(await countActiveSuperAdmins()).toBe(1);
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'admin.update' } });
    expect(log).toMatchObject({ before: { status: 'active' }, after: { status: 'disabled' } });
  });

  it('兩位同時互相停用，只有一個成功', async () => {
    const a = await usableSuperAdmin();
    const b = await usableSuperAdmin();
    const [ra, rb] = await Promise.all([
      patch(await cookieOf(a.id), b.id, { status: 'disabled' }),
      patch(await cookieOf(b.id), a.id, { status: 'disabled' }),
    ]);
    // 後到的請求不是被最後一位的規則擋下（409），就是它的操作者已經被停用（401）。
    expect([ra.status, rb.status].filter((s) => s === 200)).toHaveLength(1);
    expect([ra.status, rb.status].find((s) => s !== 200)).toBeGreaterThanOrEqual(400);
    expect(await countActiveSuperAdmins()).toBe(1);
  });

  it('提醒條件：少於兩位可登入的超級管理員時為真', async () => {
    await usableSuperAdmin();
    expect(await countActiveSuperAdmins()).toBeLessThan(2);
    await usableSuperAdmin();
    expect(await countActiveSuperAdmins()).toBe(2);
    await seedUser({ role: 'super_admin', status: 'disabled' });
    expect(await countActiveSuperAdmins()).toBe(2);
  });
});

describe('create-admin 指令', () => {
  it('建立第一位超級管理員並給出可用的設定密碼網址，不需要寄信設定', async () => {
    await getDb().setting.deleteMany();
    const { url } = await createFirstSuperAdmin('Admin@Example.edu');
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/reset-password');
    const set = await resetPassword(
      jsonRequest('/api/auth/reset-password', {
        token: parsed.searchParams.get('token'),
        password: 'first admin password',
      }),
    );
    expect(set.status).toBe(200);
    const res = await login(
      jsonRequest('/api/auth/login', {
        email: 'admin@example.edu',
        password: 'first admin password',
      }),
    );
    expect(await res.json()).toEqual({ role: 'super_admin', home: '/admin' });
    expect(await getDb().auditLog.count({ where: { action: 'admin.create_cli' } })).toBe(1);
    expect(await mailCount('admin@example.edu')).toBe(0);
  });

  it('連結 24 小時內有效；重跑換新連結並讓舊連結失效', async () => {
    const first = await createFirstSuperAdmin('admin@example.edu');
    const row = await getDb().emailToken.findFirstOrThrow();
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(23.9 * 3_600_000);

    const second = await createFirstSuperAdmin('admin@example.edu');
    expect(second.url).not.toBe(first.url);
    expect(await getDb().user.count()).toBe(1);
    const old = await resetPassword(
      jsonRequest('/api/auth/reset-password', {
        token: new URL(first.url).searchParams.get('token'),
        password: 'first admin password',
      }),
    );
    expect(old.status).toBe(400);
  });

  it('信箱已經有帳號或設定過密碼時拒絕', async () => {
    const student = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('資工系')).id,
    });
    await expect(createFirstSuperAdmin(student.email)).rejects.toMatchObject({ code: 'conflict' });
    const root = await usableSuperAdmin();
    await expect(createFirstSuperAdmin(root.email)).rejects.toMatchObject({ code: 'conflict' });
    await expect(createFirstSuperAdmin('not-an-email')).rejects.toMatchObject({
      code: 'validation_error',
    });
  });
});
