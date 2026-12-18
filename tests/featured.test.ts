import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRoute, POST as createRoute } from '@/app/api/admin/featured/route';
import { PATCH as patchRoute } from '@/app/api/admin/featured/[id]/route';
import { PUT as categoryFeaturedRoute } from '@/app/api/admin/categories/[id]/featured/route';
import { POST as addFromFallbackRoute } from '@/app/api/admin/fallback/[id]/featured/route';
import { listFallback } from '@/server/services/fallback';
import { getDb } from '@/server/db';
import { ensureCurrentGlobalRules } from '@/server/services/global-rules';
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

type ErrorBody = { error: { code: string; message: string } };

const create = (cookie: string, body: object) => createRoute(jsonRequest('/x', body, { cookie }));
const patch = (cookie: string, id: string, body: object) =>
  patchRoute(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id));
const list = (cookie: string) =>
  listRoute(new Request('http://localhost/api/admin/featured', { headers: { cookie } }));
const addFromFallback = (cookie: string, id: string) =>
  addFromFallbackRoute(jsonRequest('/x', {}, { cookie }), params(id));
const setPerInterview = (cookie: string, id: string, featuredPerInterview: number) =>
  categoryFeaturedRoute(
    jsonRequest('/x', { featuredPerInterview }, { cookie, method: 'PUT' }),
    params(id),
  );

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
    content: '說一次你解決技術難題的經驗。',
    ...over,
  });
  return { root, category, tech, behavior, base, question };
}

describe('精選題庫', () => {
  it('新增後出現在清單；碰到禁問關鍵字的題目不能存', async () => {
    const { root, question } = await world();
    expect((await create(root, question())).status).toBe(201);
    const listed = await json<{ items: { content: string; editable: boolean }[] }>(
      await list(root),
    );
    expect(listed.items).toEqual([
      expect.objectContaining({ content: '說一次你解決技術難題的經驗。', editable: true }),
    ]);

    const bad = await create(root, question({ content: '你今年幾歲？' }));
    expect(bad.status).toBe(400);
    expect((await json<ErrorBody>(bad)).error.message).toContain('禁問主題');
  });

  it('重新啟用時用目前的禁問規則再比對一次，命中就不能啟用', async () => {
    const { root, question } = await world();
    const created = await json<{ id: string }>(
      await create(root, question({ content: '說一次你在社團的經驗。' })),
    );
    expect((await patch(root, created.id, { isActive: false })).status).toBe(200);
    const rules = await getDb().$transaction((tx) => ensureCurrentGlobalRules(tx));
    await getDb().globalRuleVersion.update({
      where: { id: rules.id },
      data: {
        bannedTopics: [
          ...(rules.bannedTopics as { name: string; keywords: string[] }[]),
          { name: '社團', keywords: ['社團'] },
        ],
      },
    });
    const res = await patch(root, created.id, { isActive: true });
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain('禁問主題「社團」');
  });

  it('備用題加入精選：類別、題型、難度、內容照抄；同一題不能加兩次；清單標出已在精選', async () => {
    const { root, category, behavior } = await world();
    const source = await getDb().fallbackQuestion.create({
      data: {
        categoryId: category.id,
        questionTypeId: behavior.id,
        difficulty: 'hard',
        content: '說一次你在專題中帶領組員的經驗。',
        createdBy: category.id,
      },
    });
    const res = await addFromFallback(root, source.id);
    expect(res.status).toBe(201);
    const { id } = await json<{ id: string }>(res);
    expect(await getDb().featuredQuestion.findUniqueOrThrow({ where: { id } })).toMatchObject({
      categoryId: category.id,
      questionTypeId: behavior.id,
      difficulty: 'hard',
      content: '說一次你在專題中帶領組員的經驗。',
      isActive: true,
    });

    const again = await addFromFallback(root, source.id);
    expect(again.status).toBe(409);
    expect((await json<ErrorBody>(again)).error.message).toContain('已經在精選題庫');

    const rootUser = await getDb().user.findFirstOrThrow({ where: { role: 'super_admin' } });
    const listed = await listFallback(
      { role: 'super_admin', userId: rootUser.id } as never,
      { categoryId: category.id, page: 1, pageSize: 20 } as never,
    );
    expect(listed.items.map((q) => q.inFeatured)).toEqual([true]);
  });

  it('備用題加入精選也比對禁問、也照精選題庫的權限', async () => {
    const { root, category, behavior } = await world();
    const make = (content: string) =>
      getDb().fallbackQuestion.create({
        data: {
          categoryId: category.id,
          questionTypeId: behavior.id,
          difficulty: 'medium',
          content,
          createdBy: category.id,
        },
      });
    const banned = await make('你今年幾歲？');
    const bad = await addFromFallback(root, banned.id);
    expect(bad.status).toBe(400);
    expect((await json<ErrorBody>(bad)).error.message).toContain('禁問主題');

    const ok = await make('說一次你學新技術的經驗。');
    const closed = await deptAdmin('企管系', false);
    expect((await addFromFallback(closed.cookie, ok.id)).status).toBe(404);
    const open = await deptAdmin('資工系', true);
    const added = await addFromFallback(open.cookie, ok.id);
    expect(added.status).toBe(201);
    const { id } = await json<{ id: string }>(added);
    expect(
      (await getDb().featuredQuestion.findUniqueOrThrow({ where: { id } })).ownerDepartmentId,
    ).toBe(open.dept.id);
    expect((await addFromFallback(root, crypto.randomUUID())).status).toBe(404);
  });

  it('權限比照備用題庫：沒開放的系所 404；開放的系所只能改自己建立的題目', async () => {
    const { root, question } = await world();
    const closed = await deptAdmin('企管系', false);
    expect((await list(closed.cookie)).status).toBe(404);
    expect((await create(closed.cookie, question())).status).toBe(404);

    const open = await deptAdmin('資工系', true);
    const mine = await json<{ id: string }>(
      await create(open.cookie, question({ content: '本系題' })),
    );
    const theirs = await json<{ id: string }>(await create(root, question({ content: '總管題' })));
    expect((await patch(open.cookie, mine.id, { isActive: false })).status).toBe(200);
    expect((await patch(open.cookie, theirs.id, { isActive: false })).status).toBe(404);
    expect(
      (await getDb().featuredQuestion.findUniqueOrThrow({ where: { id: theirs.id } })).isActive,
    ).toBe(true);
  });

  it('每場抽幾題只有超級管理員能設；沿用中的職位放不下時不能存，自訂的職位不受影響', async () => {
    const { root, category, base, tech } = await world();
    const open = await deptAdmin('資工系', true);
    expect((await setPerInterview(open.cookie, category.id, 1)).status).toBe(403);

    await createPosition(
      root,
      positionInput(base, {
        name: '沿用職位',
        questionCount: 4,
        mustAsk: [
          { questionTypeId: tech.id, content: '必問一' },
          { questionTypeId: tech.id, content: '必問二' },
        ],
      }),
    );
    await createPosition(root, positionInput(base, { name: '自訂職位', featuredPerInterview: 0 }));
    const tooMany = await setPerInterview(root, category.id, 3);
    expect(tooMany.status).toBe(400);
    const message = (await json<ErrorBody>(tooMany)).error.message;
    expect(message).toContain('「沿用職位」');
    expect(message).not.toContain('自訂職位');

    expect((await setPerInterview(root, category.id, 2)).status).toBe(200);
    expect(
      (await getDb().positionCategory.findUniqueOrThrow({ where: { id: category.id } }))
        .featuredPerInterview,
    ).toBe(2);
  });
});

describe('職位的必問題', () => {
  it('隨版本保存；讀回來與送出的一樣', async () => {
    const { root, base, behavior } = await world();
    const mustAsk = [{ questionTypeId: behavior.id, content: '請自我介紹。' }];
    const { id } = await createPosition(
      root,
      positionInput(base, { mustAsk, featuredPerInterview: 1 }),
    );
    const detail = await json<{ content: { mustAsk: unknown; featuredPerInterview: number } }>(
      await api.get(root, id),
    );
    expect(detail.content).toMatchObject({ mustAsk, featuredPerInterview: 1 });
  });

  it.each([
    [
      '某題型的必問題比名額多',
      (t: { tech: string; behavior: string }) => ({
        mustAsk: ['一', '二', '三'].map((c) => ({ questionTypeId: t.tech, content: c })),
      }),
      '「技術」每場只有 2 題，必問題卻有 3 題',
    ],
    [
      '必問加精選超過總題數',
      (t: { tech: string; behavior: string }) => ({
        mustAsk: [{ questionTypeId: t.tech, content: '一' }],
        featuredPerInterview: 4,
      }),
      '必問 1 題加精選 4 題，超過每場的 4 題',
    ],
    [
      '必問題碰到禁問關鍵字',
      (t: { tech: string; behavior: string }) => ({
        mustAsk: [{ questionTypeId: t.behavior, content: '你結婚了嗎？' }],
      }),
      '必問題碰到禁問主題',
    ],
  ])('%s時不能儲存，並說明原因', async (_label, over, reason) => {
    const { root, base, tech, behavior } = await world();
    const res = await api.create(
      root,
      positionInput(base, over({ tech: tech.id, behavior: behavior.id })),
    );
    expect(res.status).toBe(400);
    expect((await json<ErrorBody>(res)).error.message).toContain(reason);
    expect(await getDb().position.count()).toBe(0);
  });
});
