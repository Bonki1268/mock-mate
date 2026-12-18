import { beforeEach, describe, expect, it } from 'vitest';
import { PUT as putMustAsk } from '@/app/api/admin/categories/[id]/must-ask/route';
import { PUT as putFeatured } from '@/app/api/admin/categories/[id]/featured/route';
import { PUT as putRatio } from '@/app/api/admin/categories/[id]/ratio/route';
import { PATCH as patchType } from '@/app/api/admin/question-types/[id]/route';
import { getDb } from '@/server/db';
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
  seedType,
  superCookie,
} from './helpers/library';

beforeEach(resetDb);

type ErrorBody = {
  error: {
    code: string;
    message: string;
    details?: { kind: string; positions: { name: string; status: string; problem: string }[] };
  };
};

const setMustAsk = (cookie: string, categoryId: string, mustAsk: object[]) =>
  putMustAsk(jsonRequest('/x', { mustAsk }, { cookie, method: 'PUT' }), params(categoryId));

/** 一個類別、兩個題型；職位每場 4 題、技術與行為各 50%，所以各 2 題。 */
async function world() {
  const root = await superCookie();
  const category = await seedCategory();
  const tech = await seedType('技術', 0);
  const behavior = await seedType('行為', 1);
  const base = { categoryId: category.id, typeIds: [tech.id, behavior.id] };
  const ask = (typeId: string, content: string) => ({ questionTypeId: typeId, content });
  return { root, category, tech, behavior, base, ask };
}

const stored = async (id: string) =>
  (await getDb().positionCategory.findUniqueOrThrow({ where: { id } })).mustAsk;

describe('類別必問題', () => {
  it('超級管理員可以儲存，順序照送出的保存', async () => {
    const { root, category, tech, behavior, ask } = await world();
    const mustAsk = [ask(behavior.id, '為什麼選這一行？'), ask(tech.id, '說一個你寫過的程式。')];
    const res = await setMustAsk(root, category.id, mustAsk);
    expect(res.status).toBe(200);
    expect(await stored(category.id)).toEqual(mustAsk);
  });

  it('系所管理員不能修改', async () => {
    const { category, tech, ask } = await world();
    const admin = await deptAdmin('資工系', true);
    const res = await setMustAsk(admin.cookie, category.id, [ask(tech.id, '請自我介紹。')]);
    expect(res.status).toBe(403);
    expect(await stored(category.id)).toEqual([]);
  });

  it('碰到全域規則的禁問關鍵字就不能儲存', async () => {
    const { root, category, behavior, ask } = await world();
    const res = await setMustAsk(root, category.id, [ask(behavior.id, '你結婚了嗎？')]);
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('類別必問題碰到禁問主題');
    expect(await stored(category.id)).toEqual([]);
  });

  it('會讓類別裡的職位（上架中或停用中）放不下時，列出職位、不儲存', async () => {
    const { root, category, base, tech, ask } = await world();
    await createPosition(
      root,
      positionInput(base, { name: '已有必問', mustAsk: [ask(tech.id, '職位必問一')] }),
    );
    await createPosition(root, positionInput(base, { name: '沒有必問' }));
    // 停用中的職位也要算：新增的職位預設停用，這兩個都是停用中。
    const res = await setMustAsk(root, category.id, [
      ask(tech.id, '類別必問一'),
      ask(tech.id, '類別必問二'),
    ]);
    expect(res.status).toBe(409);
    const body = await json<ErrorBody>(res);
    expect(body.error.message).toContain('「已有必問」');
    expect(body.error.message).not.toContain('沒有必問');
    expect(body.error.details?.kind).toBe('must_ask_overflow');
    expect(body.error.details?.positions).toEqual([
      expect.objectContaining({
        name: '已有必問',
        status: 'disabled',
        problem: expect.stringContaining('「技術」每場只有 2 題，必問題卻有 3 題'),
      }),
    ]);
    expect(await stored(category.id)).toEqual([]);

    expect((await setMustAsk(root, category.id, [ask(tech.id, '類別必問一')])).status).toBe(200);
  });

  it('類別必問加職位必問加精選超過題數時不能儲存', async () => {
    const { root, category, base, tech, behavior, ask } = await world();
    await createPosition(
      root,
      positionInput(base, {
        name: '滿的職位',
        mustAsk: [ask(tech.id, '職位必問一'), ask(behavior.id, '職位必問二')],
        featuredPerInterview: 2,
      }),
    );
    const res = await setMustAsk(root, category.id, [ask(behavior.id, '類別必問')]);
    expect(res.status).toBe(409);
    expect((await json<ErrorBody>(res)).error.details?.positions[0]?.problem).toContain(
      '類別必問 1 題、職位必問 2 題加精選 2 題，超過每場的 4 題',
    );
  });

  it('類別有必問題時，職位存檔把它算進名額；和類別必問題重複的職位必問題不能存', async () => {
    const { root, category, base, tech, ask } = await world();
    await setMustAsk(root, category.id, [ask(tech.id, '類別必問')]);

    const full = await api.create(
      root,
      positionInput(base, { mustAsk: [ask(tech.id, '一'), ask(tech.id, '二')] }),
    );
    expect(full.status).toBe(400);
    expect((await json<ErrorBody>(full)).error.message).toContain(
      '「技術」每場只有 2 題，必問題卻有 3 題（類別 1 題、職位 2 題）',
    );

    const repeated = await api.create(
      root,
      positionInput(base, { mustAsk: [ask(tech.id, '類別必問')] }),
    );
    expect(repeated.status).toBe(400);
    expect((await json<ErrorBody>(repeated)).error.message).toContain('已經是類別的必問題');

    const ok = await api.create(root, positionInput(base, { mustAsk: [ask(tech.id, '一')] }));
    expect(ok.status).toBe(201);
  });

  it('改每場抽幾題精選題時也把類別必問題算進去', async () => {
    const { root, category, base, tech, ask } = await world();
    await createPosition(root, positionInput(base, { name: '沿用職位' }));
    await setMustAsk(root, category.id, [ask(tech.id, '類別必問')]);
    const res = await putFeatured(
      jsonRequest('/x', { featuredPerInterview: 4 }, { cookie: root, method: 'PUT' }),
      params(category.id),
    );
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('「沿用職位」');
  });

  it('改類別預設比例會讓沿用中的職位（含停用中）放不下類別必問題時，列出職位、不儲存', async () => {
    const { root, category, tech, behavior, base, ask } = await world();
    const ratio = (t: number, b: number) => [
      { typeId: tech.id, percent: t },
      { typeId: behavior.id, percent: b },
    ];
    const set = (typeRatio: object[]) =>
      putRatio(
        jsonRequest('/x', { typeRatio }, { cookie: root, method: 'PUT' }),
        params(category.id),
      );
    expect((await set(ratio(50, 50))).status).toBe(200);
    await createPosition(root, positionInput(base, { name: '沿用職位', typeRatio: null }));
    expect(
      (
        await setMustAsk(root, category.id, [
          ask(tech.id, '類別必問一'),
          ask(tech.id, '類別必問二'),
        ])
      ).status,
    ).toBe(200);

    // 技術 25% → 每場只分到 1 題，放不下 2 題類別必問
    const res = await set(ratio(25, 75));
    expect(res.status).toBe(409);
    const body = await json<ErrorBody>(res);
    expect(body.error.details?.kind).toBe('must_ask_overflow');
    expect(body.error.message).toContain('「沿用職位」');
    expect(body.error.message).toContain('請超級管理員調整類別必問題');
    const row = await getDb().positionCategory.findUniqueOrThrow({ where: { id: category.id } });
    expect(row.defaultTypeRatio).toEqual({ [tech.id]: 50, [behavior.id]: 50 });
  });

  it('類別必問題用到的題型不能停用，即使類別裡沒有上架中的職位', async () => {
    const { root, category, tech, ask } = await world();
    expect((await setMustAsk(root, category.id, [ask(tech.id, '類別必問一')])).status).toBe(200);
    const res = await patchType(
      jsonRequest('/x', { isActive: false }, { cookie: root, method: 'PATCH' }),
      params(tech.id),
    );
    expect(res.status).toBe(409);
    expect((await json<ErrorBody>(res)).error.message).toContain('類別必問題的題型');
    expect(
      (await getDb().questionType.findUniqueOrThrow({ where: { id: tech.id } })).isActive,
    ).toBe(true);
  });
});
