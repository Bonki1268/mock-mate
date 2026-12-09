import { beforeEach, describe, expect, it } from 'vitest';
import {
  GET as listDepartments,
  POST as createDepartment,
} from '@/app/api/admin/departments/route';
import { PATCH as patchDepartment } from '@/app/api/admin/departments/[id]/route';
import { POST as createCohort } from '@/app/api/admin/cohorts/route';
import { PATCH as patchCohort } from '@/app/api/admin/cohorts/[id]/route';
import { getDb } from '@/server/db';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedCohort, seedDepartment, seedUser } from './helpers/db';

beforeEach(resetDb);

async function asSuperAdmin() {
  const sa = await seedUser({ role: 'super_admin' });
  return (await requestAs(sa.id)).headers.get('cookie')!;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe('系所與屆別維護', () => {
  it('系所管理員與學生不能維護系所與屆別', async () => {
    const dept = await seedDepartment('資工系');
    for (const role of ['dept_admin', 'student'] as const) {
      const user = await seedUser({ role, departmentId: dept.id });
      const cookie = (await requestAs(user.id)).headers.get('cookie')!;
      expect(
        (await createDepartment(jsonRequest('/api/admin/departments', { name: 'x' }, { cookie })))
          .status,
      ).toBe(403);
      expect(
        (await createCohort(jsonRequest('/api/admin/cohorts', { label: 'x' }, { cookie }))).status,
      ).toBe(403);
      expect(
        (
          await patchDepartment(
            jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
            params(dept.id),
          )
        ).status,
      ).toBe(403);
    }
    expect((await getDb().department.findUniqueOrThrow({ where: { id: dept.id } })).isActive).toBe(
      true,
    );
  });

  it('新增、改名、停用與重新啟用都寫入操作日誌，並記錄修改前後', async () => {
    const cookie = await asSuperAdmin();
    const created = await (
      await createDepartment(
        jsonRequest('/api/admin/departments', { name: ' 企管系 ' }, { cookie }),
      )
    ).json();
    expect(created.name).toBe('企管系');

    const renamed = await patchDepartment(
      jsonRequest('/x', { name: '企業管理系' }, { cookie, method: 'PATCH' }),
      params(created.id),
    );
    expect(renamed.status).toBe(200);
    await patchDepartment(
      jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
      params(created.id),
    );
    await patchDepartment(
      jsonRequest('/x', { isActive: true }, { cookie, method: 'PATCH' }),
      params(created.id),
    );

    const logs = await getDb().auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual([
      'department.create',
      'department.update',
      'department.update',
      'department.update',
    ]);
    expect(logs[1]).toMatchObject({
      before: { name: '企管系', isActive: true },
      after: { name: '企業管理系', isActive: true },
    });
    expect(logs[2]).toMatchObject({ before: { isActive: true }, after: { isActive: false } });
  });

  it('同名的系所不能重複新增，也不能改成別人的名字', async () => {
    const cookie = await asSuperAdmin();
    await seedDepartment('資工系');
    const other = await seedDepartment('企管系');
    const dup = await createDepartment(
      jsonRequest('/api/admin/departments', { name: '資工系' }, { cookie }),
    );
    expect(dup.status).toBe(409);
    const rename = await patchDepartment(
      jsonRequest('/x', { name: '資工系' }, { cookie, method: 'PATCH' }),
      params(other.id),
    );
    expect(rename.status).toBe(409);
  });

  it('超級管理員可以設定與清除學號代碼，並寫入操作日誌；代碼不能重複', async () => {
    const cookie = await asSuperAdmin();
    const dept = await seedDepartment('資工系');
    const other = await seedDepartment('企管系');
    const cohort = await seedCohort('117 屆');
    const patchDept = (id: string, body: unknown) =>
      patchDepartment(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id));
    const patchCoh = (id: string, body: unknown) =>
      patchCohort(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id));

    expect((await patchDept(dept.id, { studentIdCode: ' 05 ' })).status).toBe(200);
    expect((await patchCoh(cohort.id, { studentIdCode: '113' })).status).toBe(200);
    expect(
      (await getDb().department.findUniqueOrThrow({ where: { id: dept.id } })).studentIdCode,
    ).toBe('05');
    expect(
      (await getDb().cohort.findUniqueOrThrow({ where: { id: cohort.id } })).studentIdCode,
    ).toBe('113');

    const dupDept = await patchDept(other.id, { studentIdCode: '05' });
    expect(dupDept.status).toBe(409);
    expect((await dupDept.json()).error.message).toContain('系所代碼');
    const otherCohort = await seedCohort('118 屆');
    expect((await patchCoh(otherCohort.id, { studentIdCode: '113' })).status).toBe(409);
    // 改自己的其他欄位、重存同一個代碼都不算重複
    expect((await patchDept(dept.id, { studentIdCode: '05', name: '資訊工程系' })).status).toBe(
      200,
    );

    for (const bad of ['abc', '1234567', '0 5']) {
      expect((await patchDept(other.id, { studentIdCode: bad })).status).toBe(400);
    }

    expect((await patchDept(dept.id, { studentIdCode: '' })).status).toBe(200);
    expect(
      (await getDb().department.findUniqueOrThrow({ where: { id: dept.id } })).studentIdCode,
    ).toBeNull();

    const logs = await getDb().auditLog.findMany({
      where: { action: 'department.update', targetId: dept.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs[0]).toMatchObject({
      before: { studentIdCode: null },
      after: { studentIdCode: '05' },
    });
    expect(logs.at(-1)).toMatchObject({
      before: { studentIdCode: '05' },
      after: { studentIdCode: null },
    });
    const cohortLog = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'cohort.update' },
    });
    expect(cohortLog).toMatchObject({ after: { studentIdCode: '113' } });
  });

  it('屆別可以新增並停用；系統不提供刪除', async () => {
    const cookie = await asSuperAdmin();
    const old = await seedCohort('114 屆');
    const created = await (
      await createCohort(jsonRequest('/api/admin/cohorts', { label: '116 屆' }, { cookie }))
    ).json();
    expect(created.label).toBe('116 屆');
    expect(
      (
        await patchCohort(
          jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
          params(old.id),
        )
      ).status,
    ).toBe(200);
    expect((await getDb().cohort.findUniqueOrThrow({ where: { id: old.id } })).isActive).toBe(
      false,
    );
    expect(
      (
        await patchCohort(
          jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
          params('00000000-0000-4000-8000-000000000000'),
        )
      ).status,
    ).toBe(404);
  });

  it('清單包含已停用的項目與學生數', async () => {
    const cookie = await asSuperAdmin();
    const dept = await seedDepartment('資工系');
    await seedUser({ role: 'student', departmentId: dept.id });
    await getDb().department.update({ where: { id: dept.id }, data: { isActive: false } });
    const res = await listDepartments(
      new Request('http://localhost/api/admin/departments', { headers: { cookie } }),
    );
    const { items } = await res.json();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: '資工系', isActive: false, _count: { users: 1 } });
  });

  it('開放與收回系所的職位庫權限預設關閉、只有超級管理員能改，變更寫入操作日誌', async () => {
    const cookie = await asSuperAdmin();
    const dept = await seedDepartment('資工系');
    expect(dept.allowPositionEdit).toBe(false);

    const deptAdmin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const theirs = (await requestAs(deptAdmin.id)).headers.get('cookie')!;
    const denied = await patchDepartment(
      jsonRequest('/x', { allowPositionEdit: true }, { cookie: theirs, method: 'PATCH' }),
      params(dept.id),
    );
    expect(denied.status).toBe(403);
    expect(
      (await getDb().department.findUniqueOrThrow({ where: { id: dept.id } })).allowPositionEdit,
    ).toBe(false);

    for (const allowPositionEdit of [true, false]) {
      const res = await patchDepartment(
        jsonRequest('/x', { allowPositionEdit }, { cookie, method: 'PATCH' }),
        params(dept.id),
      );
      expect(res.status).toBe(200);
    }
    const logs = await getDb().auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      action: 'department.update',
      targetId: dept.id,
      before: { allowPositionEdit: false },
      after: { allowPositionEdit: true },
    });
    expect(logs[1]).toMatchObject({
      before: { allowPositionEdit: true },
      after: { allowPositionEdit: false },
    });
  });
});
