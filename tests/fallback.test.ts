import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRoute, POST as createRoute } from '@/app/api/admin/fallback/route';
import { PATCH as patchRoute } from '@/app/api/admin/fallback/[id]/route';
import { GET as impactRoute } from '@/app/api/admin/fallback/[id]/impact/route';
import { getDb } from '@/server/db';
import { listShortageReports } from '@/server/services/fallback';
import type { LibraryActor } from '@/server/services/library-access';
import type { DepartmentId, UserId } from '@/shared/ids';
import { jsonRequest } from './helpers/app';
import { resetDb } from './helpers/db';
import {
  api,
  createPosition,
  deptAdmin,
  json,
  params,
  positionInput,
  seedCategory,
  seedFallback,
  seedType,
  superCookie,
} from './helpers/library';

beforeEach(resetDb);

type ErrorBody = {
  error: {
    code: string;
    message: string;
    details?: { affected?: { id: string; name: string }[]; hiddenCount?: number };
  };
};

const superActor = (): LibraryActor => ({
  role: 'super_admin',
  userId: crypto.randomUUID() as UserId,
});
const create = (cookie: string, body: object) => createRoute(jsonRequest('/x', body, { cookie }));
const patch = (cookie: string, id: string, body: object) =>
  patchRoute(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id));
const impact = (cookie: string, id: string) =>
  impactRoute(new Request('http://localhost/x', { headers: { cookie } }), params(id));
const list = (cookie: string, query = '') =>
  listRoute(new Request(`http://localhost/api/admin/fallback${query}`, { headers: { cookie } }));

async function world() {
  const root = await superCookie();
  const category = await seedCategory();
  const tech = await seedType('技術', 0);
  const behavior = await seedType('行為', 1);
  const base = { categoryId: category.id, typeIds: [tech.id, behavior.id] };
  const question = (over: object = {}) => ({
    categoryId: category.id,
    questionTypeId: tech.id,
    difficulty: 'medium',
    content: '請說明你如何除錯。',
    ...over,
  });
  return { root, category, tech, behavior, base, question };
}

describe('備用題新增與編輯', () => {
  it('超級管理員可在任何啟用中的類別新增；題型與類別必須啟用，內容有長度限制', async () => {
    const { root, question, category } = await world();
    const res = await create(root, question());
    expect(res.status).toBe(201);
    const row = await getDb().fallbackQuestion.findFirstOrThrow();
    expect(row).toMatchObject({ ownerDepartmentId: null, isActive: true, difficulty: 'medium' });
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'fallback.create' } });
    expect(log.after).toMatchObject({ content: '請說明你如何除錯。' });

    const retired = await seedType('舊題型', 9, false);
    const closed = await seedCategory('停用的類別', false);
    for (const over of [
      { questionTypeId: retired.id },
      { categoryId: closed.id },
      { categoryId: crypto.randomUUID() },
      { content: '   ' },
      { content: '字'.repeat(501) },
      { difficulty: 'extreme' },
    ]) {
      expect((await create(root, question(over))).status).toBe(400);
    }
    expect((await create(root, question({ content: '字'.repeat(500) }))).status).toBe(201);
    expect(await getDb().fallbackQuestion.count({ where: { categoryId: category.id } })).toBe(2);
  });

  it('編輯內容與難度、改類別或題型都寫入操作日誌，並記錄修改前後', async () => {
    const { root, question, behavior } = await world();
    await create(root, question());
    const { id } = await getDb().fallbackQuestion.findFirstOrThrow();
    expect(
      (
        await patch(root, id, {
          content: '新的題目',
          difficulty: 'hard',
          questionTypeId: behavior.id,
        })
      ).status,
    ).toBe(200);
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'fallback.update' } });
    expect(log.before).toMatchObject({ content: '請說明你如何除錯。', difficulty: 'medium' });
    expect(log.after).toMatchObject({
      content: '新的題目',
      difficulty: 'hard',
      questionTypeId: behavior.id,
    });
    expect((await patch(root, id, {})).status).toBe(400);
    expect((await patch(root, crypto.randomUUID(), { content: 'x' })).status).toBe(404);
  });

  it('清單可依類別、題型、難度、狀態篩選', async () => {
    const { root, category, tech, behavior } = await world();
    const other = await seedCategory('行銷');
    await seedFallback({ categoryId: category.id, typeId: tech.id, difficulty: 'easy' });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, difficulty: 'hard' });
    await seedFallback({ categoryId: other.id, typeId: tech.id, isActive: false });
    const count = async (q: string) => (await json<{ total: number }>(await list(root, q))).total;
    expect(await count('')).toBe(3);
    expect(await count(`?categoryId=${category.id}`)).toBe(2);
    expect(await count(`?questionTypeId=${tech.id}`)).toBe(2);
    expect(await count('?difficulty=hard')).toBe(1);
    expect(await count('?status=disabled')).toBe(1);
    expect(await count('?status=active&difficulty=easy')).toBe(1);
  });

  it('停用的備用題要重新啟用時，題型與類別得是啟用中', async () => {
    const { root, category, behavior } = await world();
    await seedFallback({ categoryId: category.id, typeId: behavior.id, isActive: false });
    const { id } = await getDb().fallbackQuestion.findFirstOrThrow();
    await getDb().questionType.update({ where: { id: behavior.id }, data: { isActive: false } });
    expect((await patch(root, id, { isActive: true })).status).toBe(400);
    await getDb().questionType.update({ where: { id: behavior.id }, data: { isActive: true } });
    expect((await patch(root, id, { isActive: true })).status).toBe(200);
  });
});

describe('停用備用題對上架中職位的影響', () => {
  // 4 題、技術 50% 行為 50% → 各需 2 題
  async function activePosition(w: Awaited<ReturnType<typeof world>>, techCount: number) {
    await seedFallback({ categoryId: w.category.id, typeId: w.tech.id, count: techCount });
    await seedFallback({ categoryId: w.category.id, typeId: w.behavior.id, count: 2 });
    const created = await createPosition(w.root, positionInput(w.base));
    expect(
      (await api.status(w.root, created.id, { status: 'active', baseVersionId: created.versionId }))
        .status,
    ).toBe(200);
    return created;
  }
  const techQuestions = (w: Awaited<ReturnType<typeof world>>) =>
    getDb().fallbackQuestion.findMany({
      where: { questionTypeId: w.tech.id },
      orderBy: { createdAt: 'asc' },
    });

  it('超級管理員停用會讓上架職位不足的題目：先列出受影響的職位，確認後才停用', async () => {
    const w = await world();
    await activePosition(w, 2);
    const [target] = await techQuestions(w);

    const preview = await json<{
      affected: { id: string; name: string; need: number; have: number }[];
    }>(await impact(w.root, target!.id));
    expect(preview.affected).toMatchObject([{ name: '後端工程師', need: 2, have: 2 }]);

    const blocked = await patch(w.root, target!.id, { isActive: false });
    expect(blocked.status).toBe(409);
    expect((await json<ErrorBody>(blocked)).error.message).toContain('「後端工程師」');
    expect(
      (await getDb().fallbackQuestion.findUniqueOrThrow({ where: { id: target!.id } })).isActive,
    ).toBe(true);

    const ok = await patch(w.root, target!.id, { isActive: false, confirmShortage: true });
    expect(ok.status).toBe(200);
    expect(
      (await getDb().fallbackQuestion.findUniqueOrThrow({ where: { id: target!.id } })).isActive,
    ).toBe(false);

    // 停用後這個職位就在缺題提醒裡
    const reports = await listShortageReports(superActor());
    expect(reports).toMatchObject([
      {
        categoryName: '軟體工程',
        positions: [{ name: '後端工程師', shortages: [{ typeName: '技術', need: 2, have: 1 }] }],
      },
    ]);
  });

  it('不會讓職位不足的停用不需要確認；停用中的職位不受影響', async () => {
    const w = await world();
    const created = await activePosition(w, 3);
    const [target] = await techQuestions(w);
    expect(
      (await json<{ affected: unknown[] }>(await impact(w.root, target!.id))).affected,
    ).toEqual([]);
    expect((await patch(w.root, target!.id, { isActive: false })).status).toBe(200);

    // 職位停用後，剩下的備用題要停用也不需要確認
    await api.status(w.root, created.id, { status: 'disabled', baseVersionId: created.versionId });
    const [, second] = await techQuestions(w);
    expect((await patch(w.root, second!.id, { isActive: false })).status).toBe(200);
  });

  it('把備用題搬到別的類別或題型，和停用一樣會檢查', async () => {
    const w = await world();
    await activePosition(w, 2);
    const [target] = await techQuestions(w);
    const other = await seedCategory('行銷');
    expect((await patch(w.root, target!.id, { categoryId: other.id })).status).toBe(409);
    expect((await patch(w.root, target!.id, { questionTypeId: w.behavior.id })).status).toBe(409);
    expect(
      (await patch(w.root, target!.id, { categoryId: other.id, confirmShortage: true })).status,
    ).toBe(200);
  });

  it('系所管理員停用會讓上架職位不足的題目時被拒絕，什麼都沒改', async () => {
    const w = await world();
    const csie = await deptAdmin('資工系', true);
    await activePosition(w, 2);
    const mine = await create(csie.cookie, w.question());
    expect(mine.status).toBe(201);
    // 系所管理員自己的題目也算在數量裡：現在技術題有 3 題，停用自己的那題剛好還夠
    const { id } = await json<{ id: string }>(mine);
    expect((await patch(csie.cookie, id, { isActive: false })).status).toBe(200);
    expect((await patch(csie.cookie, id, { isActive: true })).status).toBe(200);

    // 超級管理員停用其中一題後，數量剛好夠；這時系所管理員停用自己的題目會讓職位不足
    const [first] = await techQuestions(w);
    expect((await patch(w.root, first!.id, { isActive: false })).status).toBe(200);
    const blocked = await patch(csie.cookie, id, { isActive: false });
    expect(blocked.status).toBe(409);
    const body = await json<ErrorBody>(blocked);
    // 這個職位適用全部系所，不是本系的職位，名稱不透露，只說還有幾個
    expect(body.error.message).toContain('其他 1 個職位');
    expect(body.error.message).not.toContain('後端工程師');
    expect(body.error.details?.hiddenCount).toBe(1);
    expect((await getDb().fallbackQuestion.findUniqueOrThrow({ where: { id } })).isActive).toBe(
      true,
    );
    // 帶 confirmShortage 也不行
    expect((await patch(csie.cookie, id, { isActive: false, confirmShortage: true })).status).toBe(
      409,
    );
  });

  it('受影響的是本系職位時，系所管理員看得到職位名稱', async () => {
    const w = await world();
    const csie = await deptAdmin('資工系', true);
    await seedFallback({ categoryId: w.category.id, typeId: w.tech.id, count: 1 });
    await seedFallback({ categoryId: w.category.id, typeId: w.behavior.id, count: 2 });
    const mine = await create(csie.cookie, w.question());
    const { id } = await json<{ id: string }>(mine);
    const created = await createPosition(
      csie.cookie,
      positionInput(w.base, { allDepartments: false, departmentIds: [csie.dept.id] }),
    );
    await api.status(csie.cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    const blocked = await patch(csie.cookie, id, { isActive: false });
    expect(blocked.status).toBe(409);
    expect((await json<ErrorBody>(blocked)).error.message).toContain('「後端工程師」');
    const preview = await json<{ affected: { name: string }[]; hiddenCount: number }>(
      await impact(csie.cookie, id),
    );
    expect(preview).toMatchObject({ affected: [{ name: '後端工程師' }], hiddenCount: 0 });
  });
});

describe('系所管理員的備用題權限（JOB-07）', () => {
  it('沒有開放時所有備用題 API 都回 404', async () => {
    const w = await world();
    const closed = await deptAdmin('機械系', false);
    await seedFallback({ categoryId: w.category.id, typeId: w.tech.id });
    const row = await getDb().fallbackQuestion.findFirstOrThrow();
    expect((await list(closed.cookie)).status).toBe(404);
    expect((await create(closed.cookie, w.question())).status).toBe(404);
    expect((await patch(closed.cookie, row.id, { content: 'x' })).status).toBe(404);
    expect((await impact(closed.cookie, row.id)).status).toBe(404);
    expect(await getDb().fallbackQuestion.count()).toBe(1);
  });

  it('可在任何啟用中的類別新增，但只能編輯與停用自己系所建立的備用題；別人的 id 回 404', async () => {
    const w = await world();
    const csie = await deptAdmin('資工系', true);
    const mgmt = await deptAdmin('企管系', true);
    const other = await seedCategory('行銷');
    const mineRes = await create(csie.cookie, w.question({ categoryId: other.id }));
    expect(mineRes.status).toBe(201);
    const mine = await json<{ id: string }>(mineRes);
    expect(
      (await getDb().fallbackQuestion.findUniqueOrThrow({ where: { id: mine.id } }))
        .ownerDepartmentId,
    ).toBe(csie.dept.id);

    await seedFallback({ categoryId: w.category.id, typeId: w.tech.id });
    await seedFallback({
      categoryId: w.category.id,
      typeId: w.tech.id,
      ownerDepartmentId: mgmt.dept.id,
    });
    const [bySuper, byMgmt] = await getDb().fallbackQuestion.findMany({
      where: { categoryId: w.category.id },
      orderBy: { createdAt: 'asc' },
    });
    for (const foreign of [bySuper!, byMgmt!]) {
      expect((await patch(csie.cookie, foreign.id, { content: '偷改' })).status).toBe(404);
      expect((await patch(csie.cookie, foreign.id, { isActive: false })).status).toBe(404);
      expect((await impact(csie.cookie, foreign.id)).status).toBe(404);
    }
    expect((await patch(csie.cookie, mine.id, { content: '自己改' })).status).toBe(200);
    expect((await patch(csie.cookie, mine.id, { isActive: false })).status).toBe(200);
    expect(
      (await getDb().fallbackQuestion.findUniqueOrThrow({ where: { id: bySuper!.id } })).content,
    ).not.toBe('偷改');

    // 清單看得到全部，但只有自己的標示為可編輯
    const { items } = await json<{ items: { id: string; editable: boolean }[] }>(
      await list(csie.cookie),
    );
    expect(items).toHaveLength(3);
    expect(items.filter((i) => i.editable).map((i) => i.id)).toEqual([mine.id]);
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'fallback.create' } });
    expect(log.departmentId).toBe(csie.dept.id);
  });

  it('缺題提醒只列系所管理員看得到的（本系）職位', async () => {
    const w = await world();
    const csie = await deptAdmin('資工系', true);
    // 備用題一題都沒有：兩個職位都缺，但系所管理員只看得到本系那個
    const mine = await createPosition(
      w.root,
      positionInput(w.base, {
        name: '資工專用',
        allDepartments: false,
        departmentIds: [csie.dept.id],
      }),
    );
    const all = await createPosition(w.root, positionInput(w.base, { name: '全系適用' }));
    await getDb().position.updateMany({ data: { status: 'active' } });
    expect(mine.id).not.toBe(all.id);
    const actor: LibraryActor = {
      role: 'dept_admin',
      userId: csie.user.id as UserId,
      departmentId: csie.dept.id as DepartmentId,
    };
    const reports = await listShortageReports(actor);
    expect(reports.flatMap((r) => r.positions.map((p) => p.name))).toEqual(['資工專用']);
    const root = await listShortageReports(superActor());
    expect(root.flatMap((r) => r.positions.map((p) => p.name)).sort()).toEqual([
      '全系適用',
      '資工專用',
    ]);
  });
});
