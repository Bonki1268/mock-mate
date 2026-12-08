import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { resetDb, seedUser } from './helpers/db';
import {
  api,
  cookieFor,
  createPosition,
  deptAdmin,
  json,
  positionInput,
  seedCategory,
  seedFallback,
  seedType,
  superCookie,
  type Input,
} from './helpers/library';

beforeEach(resetDb);

async function world() {
  const root = await superCookie();
  const category = await seedCategory();
  const tech = await seedType('技術', 0);
  const behavior = await seedType('行為', 1);
  const base = { categoryId: category.id, typeIds: [tech.id, behavior.id] };
  await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
  await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
  const csie = await deptAdmin('資工系', true);
  const mgmt = await deptAdmin('企管系', true);
  const make = (over: Partial<Input>) => createPosition(root, positionInput(base, over));
  return { root, category, base, csie, mgmt, make };
}

type ErrorBody = { error: { code: string; message: string } };

describe('職位庫權限（JOB-07）', () => {
  it('sAdmin 沒有開放時，系所管理員的所有職位 API 都回 404，也不會寫入任何資料', async () => {
    const { base, make } = await world();
    const closed = await deptAdmin('機械系', false);
    const mine = await make({ allDepartments: false, departmentIds: [closed.dept.id] });
    const payload = positionInput(base, { allDepartments: false, departmentIds: [closed.dept.id] });

    expect((await api.list(closed.cookie)).status).toBe(404);
    expect((await api.create(closed.cookie, payload)).status).toBe(404);
    expect((await api.get(closed.cookie, mine.id)).status).toBe(404);
    expect(
      (await api.save(closed.cookie, mine.id, { ...payload, baseVersionId: mine.versionId }))
        .status,
    ).toBe(404);
    expect(
      (
        await api.status(closed.cookie, mine.id, {
          status: 'active',
          baseVersionId: mine.versionId,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api.restore(closed.cookie, mine.id, {
          versionId: mine.versionId,
          baseVersionId: mine.versionId,
        })
      ).status,
    ).toBe(404);
    expect((await api.versions(closed.cookie, mine.id)).status).toBe(404);
    expect(await getDb().position.count()).toBe(1);
    expect(await getDb().positionVersion.count()).toBe(1);
  });

  it('開放後只看得到適用系所剛好只有本系的職位', async () => {
    const { root, csie, mgmt, make } = await world();
    await make({ name: '全系適用', allDepartments: true });
    await make({ name: '資工專用', allDepartments: false, departmentIds: [csie.dept.id] });
    await make({ name: '企管專用', allDepartments: false, departmentIds: [mgmt.dept.id] });
    await make({
      name: '兩系共用',
      allDepartments: false,
      departmentIds: [csie.dept.id, mgmt.dept.id],
    });
    const names = async (cookie: string) =>
      (await json<{ items: { name: string }[] }>(await api.list(cookie))).items
        .map((i) => i.name)
        .sort();
    expect(await names(csie.cookie)).toEqual(['資工專用']);
    expect(await names(mgmt.cookie)).toEqual(['企管專用']);
    expect(await names(root)).toHaveLength(4);
  });

  it('別系的、全部系所適用的、兩系共用的職位 id 一律 404（每支 API 各一次）', async () => {
    const { csie, mgmt, make, base } = await world();
    const foreign = [
      await make({ name: '企管專用', allDepartments: false, departmentIds: [mgmt.dept.id] }),
      await make({ name: '全系適用', allDepartments: true }),
      await make({
        name: '兩系共用',
        allDepartments: false,
        departmentIds: [csie.dept.id, mgmt.dept.id],
      }),
    ];
    const payload = positionInput(base, { allDepartments: false, departmentIds: [csie.dept.id] });
    for (const target of foreign) {
      const cookie = csie.cookie;
      expect((await api.get(cookie, target.id)).status).toBe(404);
      expect((await api.versions(cookie, target.id)).status).toBe(404);
      expect(
        (await api.save(cookie, target.id, { ...payload, baseVersionId: target.versionId })).status,
      ).toBe(404);
      expect(
        (await api.status(cookie, target.id, { status: 'active', baseVersionId: target.versionId }))
          .status,
      ).toBe(404);
      expect(
        (
          await api.restore(cookie, target.id, {
            versionId: target.versionId,
            baseVersionId: target.versionId,
          })
        ).status,
      ).toBe(404);
    }
    expect(await getDb().positionVersion.count()).toBe(3);
    expect(await getDb().position.count({ where: { status: 'active' } })).toBe(0);
  });

  it('新增的職位固定是本系：記下建立系所，不能選別的系所或全部系所', async () => {
    const { csie, mgmt, base } = await world();
    const ok = await api.create(
      csie.cookie,
      positionInput(base, { allDepartments: false, departmentIds: [csie.dept.id] }),
    );
    expect(ok.status).toBe(201);
    const { id } = await json<{ id: string }>(ok);
    const row = await getDb().position.findUniqueOrThrow({
      where: { id },
      include: { departments: true },
    });
    expect(row).toMatchObject({
      ownerDepartmentId: csie.dept.id,
      createdBy: csie.user.id,
      allDepartments: false,
    });
    expect(row.departments.map((d) => d.departmentId)).toEqual([csie.dept.id]);

    const widened: Partial<Input>[] = [
      { allDepartments: true, departmentIds: [] },
      { allDepartments: false, departmentIds: [mgmt.dept.id] },
      { allDepartments: false, departmentIds: [csie.dept.id, mgmt.dept.id] },
    ];
    for (const over of widened) {
      const res = await api.create(csie.cookie, positionInput(base, over));
      expect(res.status).toBe(400);
      expect((await json<ErrorBody>(res)).error.message).toContain('本系');
    }
    expect(await getDb().position.count()).toBe(1);
  });

  it('編輯與還原時也不能把適用系所擴大', async () => {
    const { csie, mgmt, base } = await world();
    const mine = await createPosition(
      csie.cookie,
      positionInput(base, { allDepartments: false, departmentIds: [csie.dept.id] }),
    );
    for (const over of [
      { allDepartments: true, departmentIds: [] },
      { allDepartments: false, departmentIds: [csie.dept.id, mgmt.dept.id] },
    ]) {
      const res = await api.save(csie.cookie, mine.id, {
        ...positionInput(base, over),
        baseVersionId: mine.versionId,
      });
      expect(res.status).toBe(400);
    }
    expect(await getDb().positionVersion.count({ where: { positionId: mine.id } })).toBe(1);

    // sAdmin 把它擴大成兩系共用後，系所管理員就看不到也改不到了
    const root = await superCookie();
    const widened = await json<{ versionId: string }>(
      await api.save(root, mine.id, {
        ...positionInput(base, {
          allDepartments: false,
          departmentIds: [csie.dept.id, mgmt.dept.id],
        }),
        baseVersionId: mine.versionId,
      }),
    );
    expect((await api.get(csie.cookie, mine.id)).status).toBe(404);
    // 超級管理員還原回只有本系的舊版本後，系所管理員又看得到
    const restored = await api.restore(root, mine.id, {
      versionId: mine.versionId,
      baseVersionId: widened.versionId,
    });
    expect(restored.status).toBe(201);
    expect((await api.get(csie.cookie, mine.id)).status).toBe(200);
  });

  it('系所管理員可以編輯、上架、停用、還原本系的職位，並寫入操作日誌與系所', async () => {
    const { csie, base } = await world();
    const input = positionInput(base, { allDepartments: false, departmentIds: [csie.dept.id] });
    const mine = await createPosition(csie.cookie, input);
    const saved = await json<{ versionId: string }>(
      await api.save(csie.cookie, mine.id, {
        ...input,
        name: '改名後',
        baseVersionId: mine.versionId,
      }),
    );
    expect(
      (await api.status(csie.cookie, mine.id, { status: 'active', baseVersionId: saved.versionId }))
        .status,
    ).toBe(200);
    expect(
      (
        await api.status(csie.cookie, mine.id, {
          status: 'disabled',
          baseVersionId: saved.versionId,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api.restore(csie.cookie, mine.id, {
          versionId: mine.versionId,
          baseVersionId: saved.versionId,
        })
      ).status,
    ).toBe(201);
    const logs = await getDb().auditLog.findMany({
      where: { targetId: mine.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.action)).toEqual([
      'position.create',
      'position.update',
      'position.publish',
      'position.disable',
      'position.restore',
    ]);
    expect(logs.every((l) => l.departmentId === csie.dept.id && l.actorId === csie.user.id)).toBe(
      true,
    );
  });

  it('收回權限後職位保留，改由 sAdmin 維護', async () => {
    const { csie, root, base } = await world();
    const mine = await createPosition(
      csie.cookie,
      positionInput(base, { allDepartments: false, departmentIds: [csie.dept.id] }),
    );
    await getDb().department.update({
      where: { id: csie.dept.id },
      data: { allowPositionEdit: false },
    });
    expect((await api.get(csie.cookie, mine.id)).status).toBe(404);
    const asRoot = await api.get(root, mine.id);
    expect(asRoot.status).toBe(200);
    expect(
      (
        await api.save(root, mine.id, {
          ...positionInput(base, {
            allDepartments: false,
            departmentIds: [csie.dept.id],
            name: '由 sAdmin 改',
          }),
          baseVersionId: mine.versionId,
        })
      ).status,
    ).toBe(200);
  });

  it('學生沒有任何職位庫權限', async () => {
    const { csie } = await world();
    const student = await seedUser({ role: 'student', departmentId: csie.dept.id });
    expect((await api.list(await cookieFor(student.id))).status).toBe(403);
    expect((await api.list('')).status).toBe(401);
  });
});
