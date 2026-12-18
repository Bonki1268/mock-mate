import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRoute, POST as createRoute } from '@/app/api/admin/scoring/route';
import { GET as getRoute, PATCH as patchRoute } from '@/app/api/admin/scoring/[id]/route';
import { POST as saveRoute } from '@/app/api/admin/scoring/[id]/versions/route';
import { POST as restoreRoute } from '@/app/api/admin/scoring/[id]/restore/route';
import { PUT as categoryScoringRoute } from '@/app/api/admin/categories/[id]/scoring/route';
import { getDb } from '@/server/db';
import { startInterview } from '@/server/services/interview-start';
import { ensureDefaultScoringVersion } from '@/server/services/scoring-sets';
import { jsonRequest } from './helpers/app';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview, seedOpenPosition } from './helpers/interview';
import {
  api as positionApi,
  cookieFor,
  deptAdmin,
  json,
  params,
  positionInput,
} from './helpers/library';

beforeEach(resetDb);

async function superAdmin() {
  const user = await seedUser({ role: 'super_admin' });
  return { cookie: await cookieFor(user.id), userId: user.id };
}

const dim = (name: string, weight: number) => ({ name, description: `${name}的說明`, weight });
const get = (cookie: string) => new Request('http://localhost/x', { headers: { cookie } });
const create = (cookie: string, body: object) => createRoute(jsonRequest('/x', body, { cookie }));
const save = (cookie: string, setId: string, body: object) =>
  saveRoute(jsonRequest('/x', body, { cookie }), params(setId));
const restore = (cookie: string, setId: string, body: object) =>
  restoreRoute(jsonRequest('/x', body, { cookie }), params(setId));
const patch = (cookie: string, setId: string, body: object) =>
  patchRoute(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(setId));
const detail = async (cookie: string, setId: string) =>
  (await getRoute(get(cookie), params(setId))).json();
const setCategory = (cookie: string, categoryId: string, scoringSetId: string | null) =>
  categoryScoringRoute(
    jsonRequest('/x', { scoringSetId }, { cookie, method: 'PUT' }),
    params(categoryId),
  );

/** 全站預設「通用」（第 1 版是內建維度）的 id。 */
async function defaultSetId() {
  const { version } = await getDb().$transaction((tx) => ensureDefaultScoringVersion(tx));
  return version.setId;
}

async function newSet(cookie: string, name: string, dims = [dim(`${name}維度`, 100)]) {
  const res = await create(cookie, { name, dimensions: dims });
  expect(res.status).toBe(201);
  return json<{ id: string; versionId: string; versionNo: number }>(res);
}

describe('權限', () => {
  it('系所管理員不能讀寫、還原、設定評分設定，也不能改類別的評分設定', async () => {
    const root = await superAdmin();
    const set = await newSet(root.cookie, '技術職');
    const dept = await seedDepartment('資工系');
    const user = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const cookie = await cookieFor(user.id);
    const category = await getDb().positionCategory.create({ data: { name: '軟體' } });
    const statuses = [
      (await listRoute(get(cookie))).status,
      (await create(cookie, { name: '偷建', dimensions: [dim('a', 100)] })).status,
      (await getRoute(get(cookie), params(set.id))).status,
      (await save(cookie, set.id, { dimensions: [dim('a', 100)], baseVersionId: set.versionId }))
        .status,
      (await restore(cookie, set.id, { versionId: set.versionId, baseVersionId: set.versionId }))
        .status,
      (await patch(cookie, set.id, { isDefault: true })).status,
      (await setCategory(cookie, category.id, set.id)).status,
    ];
    expect(statuses).toEqual([403, 403, 403, 403, 403, 403, 403]);
  });

  it('有職位庫權限的系所管理員可以在職位表單選評分設定，版本記下選擇', async () => {
    const root = await superAdmin();
    const set = await newSet(root.cookie, '技術職');
    const { dept, cookie } = await deptAdmin('資工系', true);
    const category = await getDb().positionCategory.create({ data: { name: '軟體' } });
    const type = await getDb().questionType.create({ data: { name: '技術' } });
    const input = positionInput(
      { categoryId: category.id, typeIds: [type.id] },
      { allDepartments: false, departmentIds: [dept.id] },
    );
    const created = await json<{ id: string; versionId: string }>(
      await positionApi.create(cookie, { ...input, scoringSetId: set.id }),
    );
    expect(
      (await getDb().positionVersion.findUniqueOrThrow({ where: { id: created.versionId } }))
        .scoringSetId,
    ).toBe(set.id);
    const saved = await positionApi.save(cookie, created.id, {
      ...input,
      scoringSetId: null,
      baseVersionId: created.versionId,
    });
    expect(saved.status).toBe(200);
    const current = await getDb().position.findUniqueOrThrow({
      where: { id: created.id },
      include: { currentVersion: true },
    });
    expect(current.currentVersion!.scoringSetId).toBeNull();
  });
});

describe('每套各自的版本', () => {
  it('新增一套就是它的第 1 版；每套的版本序號與目前版本各自計算', async () => {
    const { cookie } = await superAdmin();
    const general = await defaultSetId();
    const tech = await newSet(cookie, '技術職', [dim('程式', 60), dim('表達', 40)]);
    expect(tech.versionNo).toBe(1);
    const g1 = (await detail(cookie, general)).current;
    const g2 = await json<{ versionNo: number }>(
      await save(cookie, general, { dimensions: [dim('新通用', 100)], baseVersionId: g1.id }),
    );
    expect(g2.versionNo).toBe(2);
    const t2 = await json<{ id: string; versionNo: number }>(
      await save(cookie, tech.id, {
        dimensions: [dim('程式', 100)],
        baseVersionId: tech.versionId,
      }),
    );
    expect(t2.versionNo).toBe(2);

    const t = await detail(cookie, tech.id);
    expect(t.current.id).toBe(t2.id);
    expect(
      t.versions.map((v: { versionNo: number; isCurrent: boolean }) => [v.versionNo, v.isCurrent]),
    ).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(t.versions[1].dimensions.map((d: { name: string }) => d.name)).toEqual(['程式', '表達']);
    expect(await getDb().scoringScheme.count({ where: { isCurrent: true } })).toBe(2);

    const list = await (await listRoute(get(cookie))).json();
    expect(
      list.map((s: { name: string; currentVersionNo: number; isDefault: boolean }) => [
        s.name,
        s.currentVersionNo,
        s.isDefault,
      ]),
    ).toEqual([
      ['通用', 2, true],
      ['技術職', 2, false],
    ]);
  });

  it('還原只在同一套裡：把舊維度複製成這套的新版本；拿別套的版本還原是 404', async () => {
    const { cookie, userId } = await superAdmin();
    const tech = await newSet(cookie, '技術職', [dim('甲', 70), dim('乙', 30)]);
    const sales = await newSet(cookie, '業務職');
    const v2 = await json<{ id: string }>(
      await save(cookie, tech.id, { dimensions: [dim('丙', 100)], baseVersionId: tech.versionId }),
    );
    const restored = await restore(cookie, tech.id, {
      versionId: tech.versionId,
      baseVersionId: v2.id,
    });
    expect(restored.status).toBe(201);
    const { current, versions } = await detail(cookie, tech.id);
    expect(current.versionNo).toBe(3);
    expect(current.dimensions.map((d: { name: string }) => d.name)).toEqual(['甲', '乙']);
    expect(versions).toHaveLength(3);
    const audit = await getDb().auditLog.findFirstOrThrow({
      where: { action: 'scoring_scheme.restore' },
    });
    expect(audit).toMatchObject({ actorId: userId, targetId: tech.id });
    expect(audit.after).toMatchObject({ versionNo: 3, restoredFromVersionNo: 1 });

    expect(
      (await restore(cookie, tech.id, { versionId: sales.versionId, baseVersionId: current.id }))
        .status,
    ).toBe(404);
    expect(
      (await restore(cookie, tech.id, { versionId: current.id, baseVersionId: current.id })).status,
    ).toBe(400);
    expect(
      (await restore(cookie, tech.id, { versionId: tech.versionId, baseVersionId: v2.id })).status,
    ).toBe(409);
    // 業務職沒有被動到。
    expect((await detail(cookie, sales.id)).versions).toHaveLength(1);
  });

  it('不合格的維度與名稱被拒絕；同名（不分大小寫）不能新增', async () => {
    const { cookie } = await superAdmin();
    const attempts: Record<string, unknown[]> = {
      合計不是100: [dim('a', 60), dim('b', 30)],
      空的: [],
      超過十個: Array.from({ length: 11 }, (_, i) => dim(`d${i}`, i === 0 ? 10 : 9)),
      名稱太長: [dim('字'.repeat(31), 100)],
      說明太長: [{ name: 'a', description: '字'.repeat(301), weight: 100 }],
      小數權重: [dim('a', 50.5), dim('b', 49.5)],
      零權重: [dim('a', 100), dim('b', 0)],
      空名稱: [dim(' ', 100)],
      名稱重複: [dim('表達能力', 50), dim('表達能力', 50)],
    };
    for (const [label, dimensions] of Object.entries(attempts)) {
      expect((await create(cookie, { name: label, dimensions })).status, label).toBe(400);
    }
    expect((await create(cookie, { name: ' ', dimensions: [dim('a', 100)] })).status).toBe(400);
    await newSet(cookie, 'Tech');
    expect((await create(cookie, { name: 'tech', dimensions: [dim('a', 100)] })).status).toBe(409);
    const ten = Array.from({ length: 10 }, (_, i) => dim(`d${i}`, 10));
    expect((await create(cookie, { name: '十個', dimensions: ten })).status).toBe(201);
  });

  it('編輯時這套的目前版本已被別人換掉就回 409，不會蓋掉對方的修改', async () => {
    const { cookie } = await superAdmin();
    const tech = await newSet(cookie, '技術職');
    await save(cookie, tech.id, { dimensions: [dim('b', 100)], baseVersionId: tech.versionId });
    const stale = await save(cookie, tech.id, {
      dimensions: [dim('c', 100)],
      baseVersionId: tech.versionId,
    });
    expect(stale.status).toBe(409);
    expect(await getDb().scoringScheme.count({ where: { setId: tech.id } })).toBe(2);
  });
});

describe('全站預設與停用', () => {
  it('預設那套不能停用；改由另一套擔任預設後就可以', async () => {
    const { cookie } = await superAdmin();
    const general = await defaultSetId();
    const tech = await newSet(cookie, '技術職');
    const blocked = await patch(cookie, general, { isActive: false });
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).error.message).toContain('全站預設');

    expect((await patch(cookie, tech.id, { isDefault: true })).status).toBe(200);
    const sets = await getDb().scoringSet.findMany({ where: { isDefault: true } });
    expect(sets.map((s) => s.id)).toEqual([tech.id]);
    expect((await patch(cookie, general, { isActive: false })).status).toBe(200);
    // 停用的不能設為預設，也不能被類別選。
    expect((await patch(cookie, general, { isDefault: true })).status).toBe(400);
    const category = await getDb().positionCategory.create({ data: { name: '軟體' } });
    expect((await setCategory(cookie, category.id, general)).status).toBe(400);
  });

  it('被類別或職位指定中不能停用，列出使用者；改回沿用後就能停用', async () => {
    const { cookie } = await superAdmin();
    await defaultSetId();
    const tech = await newSet(cookie, '技術職');
    const category = await getDb().positionCategory.create({ data: { name: '軟體類' } });
    expect((await setCategory(cookie, category.id, tech.id)).status).toBe(200);
    const position = await seedOpenPosition();
    await getDb().positionVersion.update({
      where: { id: position.versionId },
      data: { scoringSetId: tech.id },
    });

    const blocked = await patch(cookie, tech.id, { isActive: false });
    expect(blocked.status).toBe(409);
    const message = (await blocked.json()).error.message as string;
    expect(message).toContain('類別「軟體類」');
    expect(message).toContain('職位「後端工程師」');
    const page = await detail(cookie, tech.id);
    expect(page.usage.categories.map((c: { name: string }) => c.name)).toEqual(['軟體類']);
    expect(page.usage.positions.map((p: { name: string }) => p.name)).toEqual(['後端工程師']);

    expect((await setCategory(cookie, category.id, null)).status).toBe(200);
    await getDb().positionVersion.update({
      where: { id: position.versionId },
      data: { scoringSetId: null },
    });
    expect((await patch(cookie, tech.id, { isActive: false })).status).toBe(200);
    expect((await patch(cookie, tech.id, { isActive: true })).status).toBe(200);
  });

  it('職位不能新選停用的評分設定', async () => {
    const { cookie } = await superAdmin();
    await defaultSetId();
    const old = await newSet(cookie, '舊的');
    await patch(cookie, old.id, { isActive: false });
    const category = await getDb().positionCategory.create({ data: { name: '軟體' } });
    const type = await getDb().questionType.create({ data: { name: '技術' } });
    const res = await positionApi.create(cookie, {
      ...positionInput({ categoryId: category.id, typeIds: [type.id] }),
      scoringSetId: old.id,
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('評分設定');
  });
});

describe('面試開始時用哪一套', () => {
  async function scenario() {
    const { cookie } = await superAdmin();
    const general = await defaultSetId();
    const tech = await newSet(cookie, '技術職');
    const sales = await newSet(cookie, '業務職');
    const dept = await seedDepartment('資工系');
    const student = () => seedUser({ role: 'student', departmentId: dept.id });
    const start = async (positionId: string) => {
      const res = await startInterview((await student()).id, positionId);
      if (res.kind !== 'started') throw new Error(res.kind);
      return getDb().interview.findUniqueOrThrow({
        where: { id: res.id },
        include: { scoringScheme: true },
      });
    };
    return { cookie, general, tech, sales, start };
  }

  it('職位自訂 > 類別 > 全站預設，記下那套當時的目前版本', async () => {
    const { cookie, general, tech, sales, start } = await scenario();
    const plain = await seedOpenPosition();
    expect((await start(plain.positionId)).scoringScheme.setId).toBe(general);

    const inCategory = await seedOpenPosition();
    await setCategory(cookie, inCategory.categoryId, tech.id);
    const byCategory = await start(inCategory.positionId);
    expect(byCategory.scoringScheme).toMatchObject({ setId: tech.id, versionNo: 1 });

    const custom = await seedOpenPosition();
    await setCategory(cookie, custom.categoryId, tech.id);
    await getDb().positionVersion.update({
      where: { id: custom.versionId },
      data: { scoringSetId: sales.id },
    });
    expect((await start(custom.positionId)).scoringScheme.setId).toBe(sales.id);

    // 取鎖前讀到的指定可能已被停用（改成沿用後再停用的併發情況）：往下一層找啟用中的
    await getDb().scoringSet.update({ where: { id: sales.id }, data: { isActive: false } });
    expect((await start(custom.positionId)).scoringScheme.setId).toBe(tech.id);
    await getDb().scoringSet.update({ where: { id: tech.id }, data: { isActive: false } });
    expect((await start(custom.positionId)).scoringScheme.setId).toBe(general);
  });

  it('之後改評分設定、改類別的指定，都不影響已經開始的面試', async () => {
    const { cookie, tech, sales, start } = await scenario();
    const position = await seedOpenPosition();
    await setCategory(cookie, position.categoryId, tech.id);
    const first = await start(position.positionId);

    await save(cookie, tech.id, {
      dimensions: [dim('新維度', 100)],
      baseVersionId: tech.versionId,
    });
    await setCategory(cookie, position.categoryId, sales.id);
    const stored = await getDb().interview.findUniqueOrThrow({
      where: { id: first.id },
      include: { scoringScheme: { include: { dimensions: true } } },
    });
    expect(stored.scoringSchemeId).toBe(tech.versionId);
    expect(stored.scoringScheme.dimensions.map((d) => d.name)).toEqual(['技術職維度']);

    const second = await start(position.positionId);
    expect(second.scoringScheme.setId).toBe(sales.id);
  });

  it('改全站預設後，沒指定的類別下一場就用新的預設', async () => {
    const { cookie, tech, start } = await scenario();
    const position = await seedOpenPosition();
    await patch(cookie, tech.id, { isDefault: true });
    expect((await start(position.positionId)).scoringScheme.setId).toBe(tech.id);
  });

  it('舊面試保留當時的評分版本，修改與還原都不影響它', async () => {
    const { cookie, general } = await scenario();
    const studentUser = await seedUser({ role: 'student' });
    const v1 = (await detail(cookie, general)).current;
    const interview = await createFullInterview(studentUser.id, 'scored', 0);
    await getDb().interview.update({
      where: { id: interview.id },
      data: { scoringSchemeId: v1.id },
    });
    await save(cookie, general, { dimensions: [dim('新', 100)], baseVersionId: v1.id });
    const stored = await getDb().interview.findUniqueOrThrow({
      where: { id: interview.id },
      include: { scoringScheme: { include: { dimensions: true } } },
    });
    expect(stored.scoringScheme).toMatchObject({ id: v1.id, isCurrent: false });
    expect(stored.scoringScheme.dimensions.map((d) => d.name)).toContain('內容完整度');
  });
});
