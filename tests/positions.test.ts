import { beforeEach, describe, expect, it } from 'vitest';
import { PATCH as patchCategory } from '@/app/api/admin/categories/[id]/route';
import { PATCH as patchType } from '@/app/api/admin/question-types/[id]/route';
import { getDb } from '@/server/db';
import { jsonRequest } from './helpers/app';
import { resetDb, seedDepartment } from './helpers/db';
import {
  api,
  createPosition,
  json,
  params,
  positionInput,
  seedCategory,
  seedFallback,
  seedType,
  superCookie,
} from './helpers/library';

beforeEach(resetDb);

async function setup() {
  const cookie = await superCookie();
  const category = await seedCategory();
  const tech = await seedType('技術', 0);
  const behavior = await seedType('行為', 1);
  const base = { categoryId: category.id, typeIds: [tech.id, behavior.id] };
  return { cookie, category, tech, behavior, base };
}

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

describe('職位儲存與驗證', () => {
  it('必填欄位與範圍不對時不能儲存', async () => {
    const { cookie, base, tech, behavior } = await setup();
    const bad: [string, object][] = [
      [
        '比例合計不是 100',
        {
          typeRatio: [
            { typeId: tech.id, percent: 60 },
            { typeId: behavior.id, percent: 30 },
          ],
        },
      ],
      [
        '題型重複',
        {
          typeRatio: [
            { typeId: tech.id, percent: 50 },
            { typeId: tech.id, percent: 50 },
          ],
        },
      ],
      ['題數太少', { questionCount: 2 }],
      ['題數太多', { questionCount: 21 }],
      ['題數不是整數', { questionCount: 6.5 }],
      ['名稱空白', { name: '   ' }],
      ['名稱超過 60 字', { name: '字'.repeat(61) }],
      ['職缺描述空白', { description: '' }],
      ['職缺描述超過 4000 字', { description: '字'.repeat(4001) }],
      ['沒有評分重點', { scoringFocus: [] }],
      ['評分重點超過 10 條', { scoringFocus: Array.from({ length: 11 }, (_, i) => `重點${i}`) }],
      ['評分重點超過 100 字', { scoringFocus: ['字'.repeat(101)] }],
      ['沒選系所也沒選全部', { allDepartments: false, departmentIds: [] }],
      ['難度不在清單內', { difficulty: 'extreme' }],
    ];
    for (const [label, over] of bad) {
      const res = await api.create(cookie, { ...positionInput(base), ...over });
      expect(res.status, label).toBe(400);
    }
    expect(await getDb().position.count()).toBe(0);
    // 範圍邊界本身可以儲存
    for (const over of [
      { questionCount: 3 },
      { questionCount: 20 },
      { name: '字'.repeat(60) },
      { description: '字'.repeat(4000) },
      { scoringFocus: Array.from({ length: 10 }, () => '字'.repeat(100)) },
    ]) {
      expect((await api.create(cookie, { ...positionInput(base), ...over })).status).toBe(201);
    }
  });

  it('比例合計不對時，訊息說出目前的合計', async () => {
    const { cookie, base, tech } = await setup();
    const res = await api.create(cookie, {
      ...positionInput(base),
      typeRatio: [{ typeId: tech.id, percent: 60 }],
    });
    expect((await json<ErrorBody>(res)).error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: '題型比例合計要等於 100%，目前是 60%。' }),
      ]),
    );
  });

  it('已停用的題型、已停用或不存在的類別、不存在的系所都不能用在新版本', async () => {
    const { cookie, base, tech } = await setup();
    const retired = await seedType('舊題型', 5, false);
    const inactiveCat = await seedCategory('停用的類別', false);
    const cases: [object, string][] = [
      [{ typeRatio: [{ typeId: retired.id, percent: 100 }] }, '舊題型'],
      [{ categoryId: inactiveCat.id }, '類別'],
      [{ categoryId: crypto.randomUUID() }, '類別'],
      [{ typeRatio: [{ typeId: crypto.randomUUID(), percent: 100 }] }, '題型'],
      [{ allDepartments: false, departmentIds: [crypto.randomUUID()] }, '系所'],
    ];
    for (const [over, mention] of cases) {
      const res = await api.create(cookie, { ...positionInput(base), ...over });
      expect(res.status, mention).toBe(400);
      expect((await json<ErrorBody>(res)).error.message).toContain(mention);
    }
    expect(tech.isActive).toBe(true);
    expect(await getDb().position.count()).toBe(0);
  });

  it('新增職位預設停用，產生第 1 版，適用系所同步到 position_departments', async () => {
    const { cookie, base } = await setup();
    const [csie, mgmt] = [await seedDepartment('資工系'), await seedDepartment('企管系')];
    const created = await createPosition(cookie, {
      ...positionInput(base),
      allDepartments: false,
      departmentIds: [csie.id, mgmt.id],
    });
    expect(created.versionNo).toBe(1);
    const position = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { departments: true },
    });
    expect(position).toMatchObject({
      status: 'disabled',
      currentVersionId: created.versionId,
      allDepartments: false,
      ownerDepartmentId: null,
    });
    expect(position.departments.map((d) => d.departmentId).sort()).toEqual(
      [csie.id, mgmt.id].sort(),
    );
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'position.create' } });
    expect(log.targetId).toBe(created.id);
    expect(log.after).toMatchObject({ status: 'disabled', versionNo: 1, name: '後端工程師' });
  });

  it('每次儲存產生新版本；適用系所改變時 position_departments 跟著改，適用全部系所不留資料列', async () => {
    const { cookie, base } = await setup();
    const csie = await seedDepartment('資工系');
    const created = await createPosition(cookie, {
      ...positionInput(base),
      allDepartments: false,
      departmentIds: [csie.id],
    });

    const saved = await json<{ versionId: string; versionNo: number }>(
      await api.save(cookie, created.id, {
        ...positionInput(base, { name: '資深後端工程師' }),
        baseVersionId: created.versionId,
      }),
    );
    expect(saved.versionNo).toBe(2);
    expect(saved.versionId).not.toBe(created.versionId);
    let row = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { departments: true },
    });
    expect(row.currentVersionId).toBe(saved.versionId);
    expect(row.allDepartments).toBe(true);
    expect(row.departments).toHaveLength(0);

    const third = await json<{ versionNo: number; versionId: string }>(
      await api.save(cookie, created.id, {
        ...positionInput(base, { allDepartments: false, departmentIds: [csie.id] }),
        baseVersionId: saved.versionId,
      }),
    );
    row = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { departments: true },
    });
    expect(third.versionNo).toBe(3);
    expect(row.allDepartments).toBe(false);
    expect(row.departments.map((d) => d.departmentId)).toEqual([csie.id]);

    // 舊版本原封不動
    const versions = await getDb().positionVersion.findMany({
      where: { positionId: created.id },
      orderBy: { versionNo: 'asc' },
    });
    expect(versions.map((v) => [v.versionNo, v.name])).toEqual([
      [1, '後端工程師'],
      [2, '資深後端工程師'],
      [3, '後端工程師'],
    ]);
    expect(versions[0]!.departmentIds).toEqual({ all: false, ids: [csie.id] });
    const log = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'position.update', targetId: created.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log).toMatchObject({
      before: { versionNo: 1, name: '後端工程師' },
      after: { versionNo: 2, name: '資深後端工程師' },
    });
  });

  it('編輯期間有人先存了新版本，後存的人被要求重新整理，不會互相覆蓋', async () => {
    const { cookie, base } = await setup();
    const created = await createPosition(cookie, positionInput(base));
    const first = await api.save(cookie, created.id, {
      ...positionInput(base, { name: '甲改的' }),
      baseVersionId: created.versionId,
    });
    expect(first.status).toBe(200);
    const second = await api.save(cookie, created.id, {
      ...positionInput(base, { name: '乙改的' }),
      baseVersionId: created.versionId,
    });
    expect(second.status).toBe(409);
    expect((await json<ErrorBody>(second)).error.message).toBe(
      '這個職位剛被其他人修改，請重新整理頁面後再編輯。',
    );
    const current = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { currentVersion: true },
    });
    expect(current.currentVersion?.name).toBe('甲改的');
    expect(await getDb().positionVersion.count({ where: { positionId: created.id } })).toBe(2);
  });

  it('同時儲存只會有一個成功', async () => {
    const { cookie, base } = await setup();
    const created = await createPosition(cookie, positionInput(base));
    const results = await Promise.all(
      ['甲', '乙', '丙'].map((name) =>
        api.save(cookie, created.id, {
          ...positionInput(base, { name }),
          baseVersionId: created.versionId,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await getDb().positionVersion.count({ where: { positionId: created.id } })).toBe(2);
  });

  it('還原是把舊內容複製成新版本，舊版本不變，並寫入操作日誌', async () => {
    const { cookie, base } = await setup();
    const csie = await seedDepartment('資工系');
    const created = await createPosition(cookie, {
      ...positionInput(base, {
        name: '原本的名稱',
        allDepartments: false,
        departmentIds: [csie.id],
      }),
    });
    const v2 = await json<{ versionId: string }>(
      await api.save(cookie, created.id, {
        ...positionInput(base, { name: '改過的名稱', questionCount: 8 }),
        baseVersionId: created.versionId,
      }),
    );

    const res = await api.restore(cookie, created.id, {
      versionId: created.versionId,
      baseVersionId: v2.versionId,
    });
    expect(res.status).toBe(201);
    expect((await json<{ versionNo: number }>(res)).versionNo).toBe(3);
    const row = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { currentVersion: true, departments: true },
    });
    expect(row.currentVersion).toMatchObject({
      versionNo: 3,
      name: '原本的名稱',
      questionCount: 4,
    });
    expect(row.allDepartments).toBe(false);
    expect(row.departments.map((d) => d.departmentId)).toEqual([csie.id]);
    expect(await getDb().positionVersion.count({ where: { positionId: created.id } })).toBe(3);
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'position.restore' } });
    expect(log.after).toMatchObject({ versionNo: 3, restoredFromVersionNo: 1 });
  });

  it('還原要帶編輯前的版本；還原目前版本、別的職位的版本都被擋下', async () => {
    const { cookie, base } = await setup();
    const a = await createPosition(cookie, positionInput(base));
    const b = await createPosition(cookie, positionInput(base, { name: '另一個職位' }));
    const v2 = await json<{ versionId: string }>(
      await api.save(cookie, a.id, {
        ...positionInput(base, { name: '改過' }),
        baseVersionId: a.versionId,
      }),
    );
    expect(
      (await api.restore(cookie, a.id, { versionId: a.versionId, baseVersionId: a.versionId }))
        .status,
    ).toBe(409);
    expect(
      (await api.restore(cookie, a.id, { versionId: v2.versionId, baseVersionId: v2.versionId }))
        .status,
    ).toBe(400);
    expect(
      (await api.restore(cookie, a.id, { versionId: b.versionId, baseVersionId: v2.versionId }))
        .status,
    ).toBe(404);
    expect(
      (
        await api.restore(cookie, a.id, {
          versionId: crypto.randomUUID(),
          baseVersionId: v2.versionId,
        })
      ).status,
    ).toBe(404);
  });

  it('還原的版本用到已停用的題型時被拒絕，並列出題型名稱', async () => {
    const { cookie, base, behavior } = await setup();
    const created = await createPosition(cookie, positionInput(base));
    const only = await json<{ versionId: string }>(
      await api.save(cookie, created.id, {
        ...positionInput(base, { typeRatio: [{ typeId: base.typeIds[0]!, percent: 100 }] }),
        baseVersionId: created.versionId,
      }),
    );
    await getDb().questionType.update({ where: { id: behavior.id }, data: { isActive: false } });
    const res = await api.restore(cookie, created.id, {
      versionId: created.versionId,
      baseVersionId: only.versionId,
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('「行為」');
    expect(await getDb().positionVersion.count({ where: { positionId: created.id } })).toBe(2);
  });

  it('版本紀錄列出全部版本與目前版本，新的在前', async () => {
    const { cookie, base } = await setup();
    const created = await createPosition(cookie, positionInput(base));
    await api.save(cookie, created.id, {
      ...positionInput(base, { name: '第二版' }),
      baseVersionId: created.versionId,
    });
    const { items } = await json<{
      items: { versionNo: number; isCurrent: boolean; content: { name: string } }[];
    }>(await api.versions(cookie, created.id));
    expect(items.map((v) => [v.versionNo, v.isCurrent, v.content.name])).toEqual([
      [2, true, '第二版'],
      [1, false, '後端工程師'],
    ]);
  });
});

describe('上架與備用題是否足夠', () => {
  // 4 題、技術 50% 行為 50% → 各 2 題
  it('備用題不夠時不能上架，並列出缺少的題型與題數', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 1 });
    const created = await createPosition(cookie, positionInput(base));
    const res = await api.status(cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    expect(res.status).toBe(409);
    const body = await json<ErrorBody>(res);
    expect(body.error.message).toContain('行為缺 1 題');
    expect(body.error.details).toEqual({
      kind: 'fallback_shortage',
      shortages: [{ typeId: behavior.id, typeName: '行為', need: 2, have: 1 }],
    });
    expect((await getDb().position.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'disabled',
    );
  });

  it('各題型數量足夠就能上架；不分難度，已停用與別的類別的備用題不算', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    const other = await seedCategory('行銷');
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 1, difficulty: 'easy' });
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 1, difficulty: 'hard' });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 1 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 1, isActive: false });
    await seedFallback({ categoryId: other.id, typeId: behavior.id, count: 5 });
    const created = await createPosition(cookie, positionInput(base));
    const blocked = await api.status(cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    expect(blocked.status).toBe(409);

    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 1 });
    const ok = await api.status(cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    expect(ok.status).toBe(200);
    expect((await getDb().position.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'active',
    );
    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'position.publish' } });
    expect(log).toMatchObject({
      targetId: created.id,
      before: { status: 'disabled' },
      after: { status: 'active' },
    });
  });

  it('需要的題數依最大餘數法換算（7 題、50/30/20 → 4/2/1）', async () => {
    const { cookie, category, tech, behavior } = await setup();
    const scenario = await seedType('情境', 2);
    const input = positionInput(
      { categoryId: category.id, typeIds: [] },
      {
        questionCount: 7,
        typeRatio: [
          { typeId: tech.id, percent: 50 },
          { typeId: behavior.id, percent: 30 },
          { typeId: scenario.id, percent: 20 },
        ],
      },
    );
    const created = await createPosition(cookie, input);
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 3 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: scenario.id, count: 1 });
    const res = await api.status(cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    expect((await json<ErrorBody>(res)).error.details).toMatchObject({
      shortages: [{ typeName: '技術', need: 4, have: 3 }],
    });
  });

  it('把上架中的職位改成會讓備用題不足的內容時，儲存被拒絕，什麼都沒寫入', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    expect(
      (await api.status(cookie, created.id, { status: 'active', baseVersionId: created.versionId }))
        .status,
    ).toBe(200);

    const res = await api.save(cookie, created.id, {
      ...positionInput(base, { questionCount: 10 }),
      baseVersionId: created.versionId,
    });
    expect(res.status).toBe(409);
    expect((await json<ErrorBody>(res)).error.message).toContain('技術缺 3 題');
    expect(await getDb().positionVersion.count({ where: { positionId: created.id } })).toBe(1);

    // 停用中的職位可以先改，等上架時才檢查
    await api.status(cookie, created.id, { status: 'disabled', baseVersionId: created.versionId });
    const draft = await api.save(cookie, created.id, {
      ...positionInput(base, { questionCount: 10 }),
      baseVersionId: created.versionId,
    });
    expect(draft.status).toBe(200);
  });

  it('改到另一個備用題不夠的類別時，上架中的職位不能儲存；還原時也一樣檢查', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    const thin = await seedCategory('行銷');
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 3 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    await api.status(cookie, created.id, { status: 'active', baseVersionId: created.versionId });
    const move = await api.save(cookie, created.id, {
      ...positionInput({ categoryId: thin.id, typeIds: base.typeIds }),
      baseVersionId: created.versionId,
    });
    expect(move.status).toBe(409);

    // 還原：先把題數調小存一版，再讓備用題減少，最後還原到需要較多題的舊版本
    const small = await json<{ versionId: string }>(
      await api.save(cookie, created.id, {
        ...positionInput(base, {
          questionCount: 3,
          typeRatio: [{ typeId: tech.id, percent: 100 }],
        }),
        baseVersionId: created.versionId,
      }),
    );
    await getDb().fallbackQuestion.updateMany({
      where: { questionTypeId: behavior.id },
      data: { isActive: false },
    });
    const restore = await api.restore(cookie, created.id, {
      versionId: created.versionId,
      baseVersionId: small.versionId,
    });
    expect(restore.status).toBe(409);
    expect((await json<ErrorBody>(restore)).error.message).toContain('行為缺 2 題');
  });

  it('上架時，目前版本用到已停用的題型就不能上架', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    await getDb().questionType.update({ where: { id: behavior.id }, data: { isActive: false } });
    const res = await api.status(cookie, created.id, {
      status: 'active',
      baseVersionId: created.versionId,
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('「行為」');
  });

  it('停用與重複上架：已經是該狀態就不再寫入日誌；帶舊版本會被擋下', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    const body = { status: 'active', baseVersionId: created.versionId };
    expect((await api.status(cookie, created.id, body)).status).toBe(200);
    expect((await api.status(cookie, created.id, body)).status).toBe(200);
    expect(await getDb().auditLog.count({ where: { action: 'position.publish' } })).toBe(1);
    expect(
      (
        await api.status(cookie, created.id, {
          status: 'disabled',
          baseVersionId: created.versionId,
        })
      ).status,
    ).toBe(200);
    expect(await getDb().auditLog.count({ where: { action: 'position.disable' } })).toBe(1);
    expect(
      (
        await api.status(cookie, created.id, {
          status: 'active',
          baseVersionId: crypto.randomUUID(),
        })
      ).status,
    ).toBe(409);
  });
});

describe('停用題型與類別', () => {
  it('題型被上架中的職位使用時不能停用，並列出職位；職位停用後就可以', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    await api.status(cookie, created.id, { status: 'active', baseVersionId: created.versionId });

    const attempt = () =>
      patchType(
        jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
        params(behavior.id),
      );
    const blocked = await attempt();
    expect(blocked.status).toBe(409);
    const body = await json<ErrorBody>(blocked);
    expect(body.error.message).toContain('「後端工程師」');
    expect(body.error.details).toMatchObject({
      kind: 'in_use',
      positions: [{ id: created.id, name: '後端工程師' }],
    });
    expect(
      (await getDb().questionType.findUniqueOrThrow({ where: { id: behavior.id } })).isActive,
    ).toBe(true);

    await api.status(cookie, created.id, { status: 'disabled', baseVersionId: created.versionId });
    expect((await attempt()).status).toBe(200);
  });

  it('類別底下還有上架中的職位時不能停用，並列出職位', async () => {
    const { cookie, base, category, tech, behavior } = await setup();
    await seedFallback({ categoryId: category.id, typeId: tech.id, count: 2 });
    await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
    const created = await createPosition(cookie, positionInput(base));
    await api.status(cookie, created.id, { status: 'active', baseVersionId: created.versionId });

    const attempt = () =>
      patchCategory(
        jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
        params(category.id),
      );
    const blocked = await attempt();
    expect(blocked.status).toBe(409);
    expect((await json<ErrorBody>(blocked)).error.message).toContain('「後端工程師」');
    expect(
      (await getDb().positionCategory.findUniqueOrThrow({ where: { id: category.id } })).isActive,
    ).toBe(true);
    await api.status(cookie, created.id, { status: 'disabled', baseVersionId: created.versionId });
    expect((await attempt()).status).toBe(200);
  });
});

describe('職位清單', () => {
  it('依類別、狀態、名稱與系所篩選', async () => {
    const { cookie, base, category } = await setup();
    const other = await seedCategory('行銷');
    const csie = await seedDepartment('資工系');
    const mgmt = await seedDepartment('企管系');
    await createPosition(cookie, positionInput(base, { name: '後端工程師' }));
    await createPosition(
      cookie,
      positionInput(
        { ...base, categoryId: other.id },
        { name: '行銷企劃', allDepartments: false, departmentIds: [mgmt.id] },
      ),
    );
    await createPosition(
      cookie,
      positionInput(base, { name: '前端工程師', allDepartments: false, departmentIds: [csie.id] }),
    );
    const names = async (query: string) =>
      (await json<{ items: { name: string }[] }>(await api.list(cookie, query))).items
        .map((i) => i.name)
        .sort();
    expect(await names('')).toEqual(['前端工程師', '後端工程師', '行銷企劃']);
    expect(await names(`?categoryId=${category.id}`)).toEqual(['前端工程師', '後端工程師']);
    expect(await names('?status=active')).toEqual([]);
    expect(await names('?q=工程')).toEqual(['前端工程師', '後端工程師']);
    expect(await names(`?departmentId=${csie.id}`)).toEqual(['前端工程師', '後端工程師']);
    expect(await names(`?departmentId=${mgmt.id}`)).toEqual(['後端工程師', '行銷企劃']);
  });
});
