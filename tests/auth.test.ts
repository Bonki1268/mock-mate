import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { requireRole } from '@/server/auth/actor';
import { studentScope } from '@/server/repos/scope';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

beforeEach(resetDb);

describe('requireRole', () => {
  it('沒有 cookie 回 401', async () => {
    const req = new Request('http://localhost/api/x');
    await expect(requireRole(req, ['student'])).rejects.toMatchObject({ status: 401 });
  });

  it('cookie 編碼錯誤回 401', async () => {
    const req = new Request('http://localhost/api/x', {
      headers: { cookie: 'mm_session=%E0%A4%A' },
    });
    await expect(requireRole(req, ['student'])).rejects.toMatchObject({ status: 401 });
  });

  it('角色不符回 403', async () => {
    const dept = await seedDepartment('資工系');
    const student = await seedUser({ role: 'student', departmentId: dept.id });
    await expect(requireRole(await requestAs(student.id), ['super_admin'])).rejects.toMatchObject({
      status: 403,
    });
  });

  it('被停用的帳號回 401，即使 session 還在', async () => {
    const dept = await seedDepartment('資工系');
    const student = await seedUser({ role: 'student', departmentId: dept.id });
    const req = await requestAs(student.id);
    await getDb().user.update({ where: { id: student.id }, data: { status: 'disabled' } });
    await expect(requireRole(req, ['student'])).rejects.toMatchObject({ status: 401 });
  });

  it('信箱未驗證的帳號回 401', async () => {
    const dept = await seedDepartment('資工系');
    const student = await seedUser({ role: 'student', departmentId: dept.id, verified: false });
    await expect(requireRole(await requestAs(student.id), ['student'])).rejects.toMatchObject({
      status: 401,
    });
  });

  it('角色相符時回傳登入者與系所', async () => {
    const dept = await seedDepartment('資工系');
    const admin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const actor = await requireRole(await requestAs(admin.id), ['dept_admin', 'super_admin']);
    expect(actor).toMatchObject({ role: 'dept_admin', userId: admin.id, departmentId: dept.id });
  });
});

describe('studentScope', () => {
  it('系所管理員查不到他系的學生', async () => {
    const [a, b] = await Promise.all([seedDepartment('資工系'), seedDepartment('企管系')]);
    const mine = await seedUser({ role: 'student', departmentId: a.id });
    const theirs = await seedUser({ role: 'student', departmentId: b.id });
    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: a.id });

    const actor = await requireRole(await requestAs(deptAdmin.id), ['dept_admin']);
    const visible = await getDb().user.findMany({ where: studentScope(actor) });
    expect(visible.map((u) => u.id)).toEqual([mine.id]);

    const byTheirId = await getDb().user.findFirst({
      where: { id: theirs.id, ...studentScope(actor) },
    });
    expect(byTheirId).toBeNull();
  });

  it('超級管理員看得到所有系所的學生，看不到管理員', async () => {
    const [a, b] = await Promise.all([seedDepartment('資工系'), seedDepartment('企管系')]);
    await seedUser({ role: 'student', departmentId: a.id });
    await seedUser({ role: 'student', departmentId: b.id });
    const sa = await seedUser({ role: 'super_admin' });
    const actor = await requireRole(await requestAs(sa.id), ['super_admin']);
    expect(await getDb().user.count({ where: studentScope(actor) })).toBe(2);
  });
});
