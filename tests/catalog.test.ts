import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listTypes, POST as createType } from '@/app/api/admin/question-types/route';
import { PATCH as patchType } from '@/app/api/admin/question-types/[id]/route';
import { PUT as putOrder } from '@/app/api/admin/question-types/order/route';
import { GET as listCats, POST as createCat } from '@/app/api/admin/categories/route';
import { PATCH as patchCat } from '@/app/api/admin/categories/[id]/route';
import { getDb } from '@/server/db';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

beforeEach(resetDb);

async function cookieFor(role: 'super_admin' | 'dept_admin' | 'student') {
  const dept = role === 'super_admin' ? undefined : await seedDepartment('資工系');
  const user = await seedUser({ role, departmentId: dept?.id });
  return (await requestAs(user.id)).headers.get('cookie')!;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (cookie: string, body: unknown) =>
  jsonRequest('/x', body, { cookie, method: 'PATCH' });

describe('題型清單', () => {
  it('只有超級管理員能維護，系所管理員與學生都被擋下', async () => {
    for (const role of ['dept_admin', 'student'] as const) {
      const cookie = await cookieFor(role);
      expect((await createType(jsonRequest('/x', { name: '技術' }, { cookie }))).status).toBe(403);
      expect(
        (await putOrder(jsonRequest('/x', { ids: [] }, { cookie, method: 'PUT' }))).status,
      ).toBe(403);
      expect(
        (await listTypes(new Request('http://localhost/x', { headers: { cookie } }))).status,
      ).toBe(403);
    }
    expect(await getDb().questionType.count()).toBe(0);
  });

  it('新增時排在最後，名稱不能與現有的重複（不分大小寫）', async () => {
    const cookie = await cookieFor('super_admin');
    for (const name of ['技術', '行為']) {
      const res = await createType(
        jsonRequest('/x', { name, description: ` ${name}題 ` }, { cookie }),
      );
      expect(res.status).toBe(201);
    }
    const dup = await createType(jsonRequest('/x', { name: '技術' }, { cookie }));
    expect(dup.status).toBe(409);
    const { items } = await (
      await listTypes(new Request('http://localhost/x', { headers: { cookie } }))
    ).json();
    expect(items.map((t: { name: string }) => t.name)).toEqual(['技術', '行為']);
    expect(items[0].description).toBe('技術題');
  });

  it('可以改名、改說明、停用再啟用，每次都寫入操作日誌', async () => {
    const cookie = await cookieFor('super_admin');
    const created = await (
      await createType(jsonRequest('/x', { name: '技術' }, { cookie }))
    ).json();
    expect(
      (
        await patchType(
          patch(cookie, { name: '專業技術', description: '專業知識' }),
          params(created.id),
        )
      ).status,
    ).toBe(200);
    await patchType(patch(cookie, { isActive: false }), params(created.id));
    await patchType(patch(cookie, { isActive: true }), params(created.id));
    const logs = await getDb().auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual([
      'question_type.create',
      'question_type.update',
      'question_type.update',
      'question_type.update',
    ]);
    expect(logs[1]).toMatchObject({
      before: { name: '技術', isActive: true },
      after: { name: '專業技術', description: '專業知識' },
    });
    expect(logs[2]).toMatchObject({ before: { isActive: true }, after: { isActive: false } });
  });

  it('依傳入的順序重排；清單已經不同時要求重新整理', async () => {
    const cookie = await cookieFor('super_admin');
    const ids: string[] = [];
    for (const name of ['技術', '行為', '情境']) {
      ids.push((await (await createType(jsonRequest('/x', { name }, { cookie }))).json()).id);
    }
    const reversed = [...ids].reverse();
    const ok = await putOrder(jsonRequest('/x', { ids: reversed }, { cookie, method: 'PUT' }));
    expect(ok.status).toBe(200);
    const sorted = await getDb().questionType.findMany({ orderBy: { sortOrder: 'asc' } });
    expect(sorted.map((t) => t.id)).toEqual(reversed);

    const stale = await putOrder(
      jsonRequest('/x', { ids: ids.slice(1) }, { cookie, method: 'PUT' }),
    );
    expect(stale.status).toBe(409);
    expect(
      (await getDb().auditLog.findMany({ where: { action: 'question_type.reorder' } })).length,
    ).toBe(1);
  });

  it('找不到的題型回 404，網址不是 UUID 也一樣', async () => {
    const cookie = await cookieFor('super_admin');
    expect(
      (
        await patchType(
          patch(cookie, { isActive: false }),
          params('00000000-0000-4000-8000-000000000000'),
        )
      ).status,
    ).toBe(404);
    expect((await patchType(patch(cookie, { isActive: false }), params('nope'))).status).toBe(404);
  });
});

describe('職位類別', () => {
  it('只有超級管理員能維護', async () => {
    const cookie = await cookieFor('dept_admin');
    expect((await createCat(jsonRequest('/x', { name: '軟體' }, { cookie }))).status).toBe(403);
    expect(
      (await listCats(new Request('http://localhost/x', { headers: { cookie } }))).status,
    ).toBe(403);
    const cat = await getDb().positionCategory.create({ data: { name: '軟體' } });
    expect((await patchCat(patch(cookie, { isActive: false }), params(cat.id))).status).toBe(403);
  });

  it('新增、改名、停用、啟用；同名不能重複；清單附職位數', async () => {
    const cookie = await cookieFor('super_admin');
    const cat = await (
      await createCat(jsonRequest('/x', { name: ' 軟體工程 ' }, { cookie }))
    ).json();
    expect(cat.name).toBe('軟體工程');
    expect((await createCat(jsonRequest('/x', { name: '軟體工程' }, { cookie }))).status).toBe(409);
    const other = await (await createCat(jsonRequest('/x', { name: '行銷' }, { cookie }))).json();
    expect((await patchCat(patch(cookie, { name: '軟體工程' }), params(other.id))).status).toBe(
      409,
    );
    expect((await patchCat(patch(cookie, { name: '數位行銷' }), params(other.id))).status).toBe(
      200,
    );
    await patchCat(patch(cookie, { isActive: false }), params(other.id));
    await patchCat(patch(cookie, { isActive: true }), params(other.id));

    const { items } = await (
      await listCats(new Request('http://localhost/x', { headers: { cookie } }))
    ).json();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ positionCount: 0, activePositionCount: 0 });
    const logs = await getDb().auditLog.findMany({ where: { targetType: 'position_category' } });
    expect(logs.map((l) => l.action).sort()).toEqual([
      'category.create',
      'category.create',
      'category.update',
      'category.update',
      'category.update',
    ]);
  });

  it('找不到的類別回 404', async () => {
    const cookie = await cookieFor('super_admin');
    expect(
      (
        await patchCat(
          patch(cookie, { isActive: false }),
          params('00000000-0000-4000-8000-000000000000'),
        )
      ).status,
    ).toBe(404);
  });
});
