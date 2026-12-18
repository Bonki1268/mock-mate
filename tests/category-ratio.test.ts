import { beforeEach, describe, expect, it } from 'vitest';
import { PUT as putRatio } from '@/app/api/admin/categories/[id]/ratio/route';
import { PATCH as patchType } from '@/app/api/admin/question-types/[id]/route';
import { getDb } from '@/server/db';
import { listShortageReports } from '@/server/services/fallback';
import { startInterview } from '@/server/services/interview-start';
import type { UserId } from '@/shared/ids';
import { effectiveTypeRatio } from '@/shared/positions/content';
import { jsonRequest } from './helpers/app';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import {
  api,
  cookieFor,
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

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

const setRatio = (cookie: string, categoryId: string, body: object) =>
  putRatio(jsonRequest('/x', body, { cookie, method: 'PUT' }), params(categoryId));

/**
 * 一個類別、兩個題型；技術 4 題、行為 2 題備用題。
 * 每場 4 題時，技術 50%／行為 50% 要 2＋2（夠），技術 25%／行為 75% 要 1＋3（行為缺 1）。
 */
async function setup() {
  const cookie = await superCookie();
  const category = await seedCategory();
  const tech = await seedType('技術', 0);
  const behavior = await seedType('行為', 1);
  await seedFallback({ categoryId: category.id, typeId: tech.id, count: 4 });
  await seedFallback({ categoryId: category.id, typeId: behavior.id, count: 2 });
  const base = { categoryId: category.id, typeIds: [tech.id, behavior.id] };
  const ratio = (t: number, b: number) => [
    { typeId: tech.id, percent: t },
    { typeId: behavior.id, percent: b },
  ];
  return { cookie, category, tech, behavior, base, ratio };
}

async function publish(cookie: string, id: string, baseVersionId: string) {
  return api.status(cookie, id, { status: 'active', baseVersionId });
}

describe('effectiveTypeRatio', () => {
  const category = { name: '軟體工程', defaultTypeRatio: { a: 60, b: 40 } };

  it('沿用類別的版本用類別的預設比例', () => {
    expect(effectiveTypeRatio({ typeRatio: null }, category)).toEqual({ a: 60, b: 40 });
  });

  it('自訂比例的版本用自己的比例，不管類別設了什麼', () => {
    expect(effectiveTypeRatio({ typeRatio: { a: 100 } }, category)).toEqual({ a: 100 });
  });
});

describe('類別的預設題型比例', () => {
  it('類別沒有預設比例時，沿用類別的職位不能儲存', async () => {
    const { cookie, base } = await setup();
    const res = await api.create(cookie, positionInput(base, { typeRatio: null }));
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('還沒設定預設題型比例');
  });

  it('比例合計不是 100 或用到停用的題型時不能儲存', async () => {
    const { cookie, category, ratio, tech } = await setup();
    expect((await setRatio(cookie, category.id, { typeRatio: ratio(60, 30) })).status).toBe(400);
    await getDb().questionType.update({ where: { id: tech.id }, data: { isActive: false } });
    const res = await setRatio(cookie, category.id, { typeRatio: ratio(50, 50) });
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('「技術」已經停用');
  });

  it('改類別比例後，沿用的職位上架檢查用新比例；自訂比例的職位不受影響', async () => {
    const { cookie, category, base, ratio } = await setup();
    expect((await setRatio(cookie, category.id, { typeRatio: ratio(50, 50) })).status).toBe(200);
    const inheriting = await createPosition(
      cookie,
      positionInput(base, { name: '沿用職位', typeRatio: null }),
    );
    const custom = await createPosition(
      cookie,
      positionInput(base, { name: '自訂職位', typeRatio: ratio(50, 50) }),
    );
    expect((await publish(cookie, inheriting.id, inheriting.versionId)).status).toBe(200);
    expect((await publish(cookie, custom.id, custom.versionId)).status).toBe(200);

    // 新比例讓沿用的上架職位備用題不夠：先列出職位，不儲存
    const blocked = await setRatio(cookie, category.id, { typeRatio: ratio(25, 75) });
    expect(blocked.status).toBe(409);
    const body = await json<ErrorBody>(blocked);
    expect(body.error.message).toContain('「沿用職位」');
    expect(body.error.message).not.toContain('自訂職位');
    expect(body.error.details).toMatchObject({
      kind: 'ratio_shortage',
      positions: [{ id: inheriting.id, shortages: [{ typeName: '行為', need: 3, have: 2 }] }],
    });
    const unchanged = await getDb().positionCategory.findUniqueOrThrow({
      where: { id: category.id },
    });
    expect(Object.values(unchanged.defaultTypeRatio as object)).toEqual([50, 50]);

    // 管理員確認後儲存；缺題提醒只列沿用的職位
    expect(
      (await setRatio(cookie, category.id, { typeRatio: ratio(25, 75), confirmShortage: true }))
        .status,
    ).toBe(200);
    const reports = await listShortageReports({
      role: 'super_admin',
      userId: crypto.randomUUID() as UserId,
    });
    expect(reports.flatMap((r) => r.positions.map((p) => p.name))).toEqual(['沿用職位']);

    // 停用後再上架：沿用的用新比例被擋下，自訂的照常可以
    for (const p of [inheriting, custom]) {
      await api.status(cookie, p.id, { status: 'disabled', baseVersionId: p.versionId });
    }
    const again = await publish(cookie, inheriting.id, inheriting.versionId);
    expect(again.status).toBe(409);
    expect((await json<ErrorBody>(again)).error.message).toContain('行為缺 1 題');
    expect((await publish(cookie, custom.id, custom.versionId)).status).toBe(200);
  });

  it('面試開始時記下當時用的比例，之後改類別比例不影響這一場', async () => {
    const { cookie, category, base, ratio, tech, behavior } = await setup();
    await setRatio(cookie, category.id, { typeRatio: ratio(50, 50) });
    const p = await createPosition(cookie, positionInput(base, { typeRatio: null }));
    await publish(cookie, p.id, p.versionId);
    const student = await seedUser({ role: 'student' });

    const started = await startInterview(student.id, p.id);
    expect(started.kind).toBe('started');
    await setRatio(cookie, category.id, { typeRatio: ratio(75, 25) });

    const row = await getDb().interview.findUniqueOrThrow({
      where: { id: (started as { id: string }).id },
    });
    expect(row.typeRatioUsed).toEqual({ [tech.id]: 50, [behavior.id]: 50 });
  });

  it('類別比例用到的題型，有沿用的上架職位時不能停用', async () => {
    const { cookie, category, base, ratio, behavior } = await setup();
    await setRatio(cookie, category.id, { typeRatio: ratio(50, 50) });
    const p = await createPosition(
      cookie,
      positionInput(base, { name: '沿用職位', typeRatio: null }),
    );
    await publish(cookie, p.id, p.versionId);
    const res = await patchType(
      jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
      params(behavior.id),
    );
    expect(res.status).toBe(409);
    expect((await json<ErrorBody>(res)).error.message).toContain('「沿用職位」');
  });

  it('類別比例用到的題型，就算沒有上架職位也不能停用，訊息指出是哪個類別', async () => {
    const { cookie, category, ratio, behavior } = await setup();
    await setRatio(cookie, category.id, { typeRatio: ratio(50, 50) });
    const res = await patchType(
      jsonRequest('/x', { isActive: false }, { cookie, method: 'PATCH' }),
      params(behavior.id),
    );
    expect(res.status).toBe(409);
    expect((await json<ErrorBody>(res)).error.message).toContain(`「${category.name}」`);
  });

  it('系所管理員不能改類別比例', async () => {
    const { category, ratio } = await setup();
    const dept = await seedDepartment('資工系');
    const admin = await seedUser({ role: 'dept_admin', departmentId: dept.id });
    const res = await setRatio(await cookieFor(admin.id), category.id, {
      typeRatio: ratio(50, 50),
    });
    expect(res.status).toBe(403);
  });
});
