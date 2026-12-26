import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as adminDetail } from '@/app/api/admin/interviews/[id]/route';
import { GET as adminList } from '@/app/api/admin/interviews/route';
import { GET as reportRoute } from '@/app/api/interviews/[id]/report/route';
import { POST as ratingRoute } from '@/app/api/interviews/[id]/rating/route';
import { getDb } from '@/server/db';
import { stopQueue } from '@/server/jobs/queue';
import { failScoring, scoreForInterview } from '@/server/services/interview-scoring';
import { routerDeps } from './helpers/ai';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
import { finishInterview, jobOf, scorer } from './helpers/scoring';

afterAll(stopQueue);
beforeAll(async () => {
  const { getBoss } = await import('@/server/jobs/queue');
  await getBoss();
});
beforeEach(resetDb);

const cookieFor = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (cookie: string) => new Request('http://localhost/x', { headers: { cookie } });
const rate = (cookie: string, id: string, body: unknown) =>
  ratingRoute(jsonRequest('/x', body, { cookie }), params(id));

async function scored(answers = ['我做過訂單系統，電話 0912-345-678']) {
  const made = await finishInterview(answers);
  await scoreForInterview(
    await jobOf(made.id),
    routerDeps({ anthropic: scorer((i) => [90, 70][i]!) }),
  );
  return made;
}

describe('學生的報告', () => {
  it('評分完成後回傳總分、各維度分數與評語、每題的原始回答與回饋、總評', async () => {
    const { student, id } = await scored(['答一', '答二']);
    const res = await reportRoute(get(await cookieFor(student.id)), params(id));
    expect(res.status).toBe(200);
    const report = await res.json();
    expect(report).toMatchObject({
      id,
      status: 'scored',
      positionName: '後端工程師',
      totalScore: 82,
      summary: '整體總評與建議',
      rating: null,
    });
    expect(report.dimensions).toEqual([
      {
        name: '專業能力',
        description: '專業知識是否正確',
        weight: 60,
        score: 90,
        comment: '評語 d1',
      },
      { name: '溝通表達', description: '表達是否清楚', weight: 40, score: 70, comment: '評語 d2' },
    ]);
    expect(report.questions).toEqual([
      { seq: 1, content: '第 1 題', answer: '答一', feedback: '回饋 1' },
      { seq: 2, content: '第 2 題', answer: '答二', feedback: '回饋 2' },
    ]);
  });

  it('學生看到的是自己寫的原始回答，不是遮蔽後的版本', async () => {
    const { student, id } = await scored();
    const report = await (await reportRoute(get(await cookieFor(student.id)), params(id))).json();
    expect(report.questions[0].answer).toContain('0912-345-678');
  });

  it('評分中與評分失敗只回狀態，沒有分數也沒有提示詞', async () => {
    const { student, id } = await finishInterview(['答']);
    const cookie = await cookieFor(student.id);
    expect(await (await reportRoute(get(cookie), params(id))).json()).toEqual({
      id,
      positionName: '後端工程師',
      status: 'scoring',
    });
    await failScoring(await jobOf(id));
    expect(await (await reportRoute(get(cookie), params(id))).json()).toEqual({
      id,
      positionName: '後端工程師',
      status: 'score_failed',
    });
  });

  it('不是本人、不存在、不是合法的 ID 都是 404；管理員與未登入不能用學生的報告 API', async () => {
    const { id } = await scored();
    const other = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment(`他系 ${crypto.randomUUID()}`)).id,
    });
    const root = await seedUser({ role: 'super_admin' });
    expect((await reportRoute(get(await cookieFor(other.id)), params(id))).status).toBe(404);
    expect(
      (await reportRoute(get(await cookieFor(other.id)), params(crypto.randomUUID()))).status,
    ).toBe(404);
    expect((await reportRoute(get(await cookieFor(other.id)), params('nope'))).status).toBe(404);
    expect((await reportRoute(get(await cookieFor(root.id)), params(id))).status).toBe(403);
    expect((await reportRoute(new Request('http://localhost/x'), params(id))).status).toBe(401);
  });
});

describe('報告評價', () => {
  it('1–5 分加選填意見，可以重複送出修改；空白意見存成空', async () => {
    const { student, id } = await scored();
    const cookie = await cookieFor(student.id);
    expect((await rate(cookie, id, { rating: 4, comment: '  很有幫助  ' })).status).toBe(200);
    expect(await getDb().interview.findUniqueOrThrow({ where: { id } })).toMatchObject({
      rating: 4,
      ratingComment: '很有幫助',
    });
    expect((await rate(cookie, id, { rating: 2, comment: '   ' })).status).toBe(200);
    expect(await getDb().interview.findUniqueOrThrow({ where: { id } })).toMatchObject({
      rating: 2,
      ratingComment: null,
    });
    const report = await (await reportRoute(get(cookie), params(id))).json();
    expect(report).toMatchObject({ rating: 2, ratingComment: null });
  });

  it('帶著過期的版本送出不會覆寫，並回傳目前的版本', async () => {
    const { student, id } = await scored();
    const cookie = await cookieFor(student.id);
    const { ratingVersion: base } = await (await reportRoute(get(cookie), params(id))).json();
    const first = await (await rate(cookie, id, { rating: 5, comment: '新的', base })).json();
    expect(first.saved).toBe(true);
    expect(first.version).not.toBe(base);
    const late = await rate(cookie, id, { rating: 4, comment: '舊的', base });
    expect(await late.json()).toEqual({
      saved: false,
      conflict: { version: first.version, value: { rating: 5, comment: '新的' } },
    });
    expect(await (await reportRoute(get(cookie), params(id))).json()).toMatchObject({
      rating: 5,
      ratingComment: '新的',
      ratingVersion: first.version,
    });
  });

  it('分數必須是 1 到 5 的整數，意見最多 500 字', async () => {
    const { student, id } = await scored();
    const cookie = await cookieFor(student.id);
    for (const body of [
      { rating: 0 },
      { rating: 6 },
      { rating: 3.5 },
      { rating: '5' },
      {},
      { rating: 3, comment: '字'.repeat(501) },
    ]) {
      expect((await rate(cookie, id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await rate(cookie, id, { rating: 3, comment: '字'.repeat(500) })).status).toBe(200);
  });

  it('評分完成之前不能評價（409），不是本人回 404，且不會改到別人的評價', async () => {
    const pending = await finishInterview(['答']);
    expect(
      (await rate(await cookieFor(pending.student.id), pending.id, { rating: 5 })).status,
    ).toBe(409);
    const { id } = await scored();
    const other = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment(`他系 ${crypto.randomUUID()}`)).id,
    });
    expect((await rate(await cookieFor(other.id), id, { rating: 1 })).status).toBe(404);
    expect((await getDb().interview.findUniqueOrThrow({ where: { id } })).rating).toBeNull();
  });
});

describe('管理員的面試紀錄', () => {
  it('清單顯示狀態、學生信箱、系所、職位、開始時間與總分，可依狀態與職位篩選並分頁', async () => {
    const dept = await seedDepartment('資工系');
    const root = await seedUser({ role: 'super_admin' });
    const done = await finishInterview(['答'], { departmentId: dept.id });
    await scoreForInterview(await jobOf(done.id), routerDeps({ anthropic: scorer(80) }));
    const pending = await finishInterview(['答'], { departmentId: dept.id });
    const cookie = await cookieFor(root.id);
    const call = async (qs: string) =>
      (await adminList(new Request(`http://localhost/x${qs}`, { headers: { cookie } }))).json();

    const all = await call('');
    expect(all.total).toBe(2);
    expect(all.items.map((i: { id: string }) => i.id)).toEqual([pending.id, done.id]);
    const row = all.items.find((i: { id: string }) => i.id === done.id);
    expect(row).toMatchObject({
      status: 'scored',
      departmentName: '資工系',
      positionName: '後端工程師',
      totalScore: 80,
    });
    expect(row.studentEmail).toContain('@');
    expect(all.items.find((i: { id: string }) => i.id === pending.id).totalScore).toBeNull();

    expect((await call('?status=scored')).items.map((i: { id: string }) => i.id)).toEqual([
      done.id,
    ]);
    expect((await call('?status=score_failed')).total).toBe(0);
    expect(
      (await adminList(new Request('http://localhost/x?status=bogus', { headers: { cookie } })))
        .status,
    ).toBe(400);
    const position = await getDb().positionVersion.findFirstOrThrow({
      where: { interviews: { some: { id: done.id } } },
    });
    expect(
      (await call(`?positionId=${position.positionId}`)).items.map((i: { id: string }) => i.id),
    ).toEqual([done.id]);

    const paged = await call('?pageSize=1&page=2');
    expect([paged.total, paged.page, paged.items.length]).toEqual([2, 2, 1]);
  });

  it('系所管理員只看得到本系的面試；他系面試的 ID 查不到，和不存在一樣回 404（ACC-05）', async () => {
    const mine = await seedDepartment('資工系');
    const other = await seedDepartment('企管系');
    const admin = await seedUser({ role: 'dept_admin', departmentId: mine.id });
    const own = await scored().then(async (m) => {
      await getDb().user.update({ where: { id: m.student.id }, data: { departmentId: mine.id } });
      return m;
    });
    const foreign = await finishInterview(['答'], { departmentId: other.id });
    const cookie = await cookieFor(admin.id);

    const list = await (await adminList(get(cookie))).json();
    expect(list.items.map((i: { id: string }) => i.id)).toEqual([own.id]);
    expect((await adminDetail(get(cookie), params(own.id))).status).toBe(200);
    expect((await adminDetail(get(cookie), params(foreign.id))).status).toBe(404);
    expect((await adminDetail(get(cookie), params(crypto.randomUUID()))).status).toBe(404);
    expect((await adminDetail(get(cookie), params('nope'))).status).toBe(404);

    const root = await cookieFor((await seedUser({ role: 'super_admin' })).id);
    expect((await (await adminList(get(root))).json()).total).toBe(2);
    expect((await adminDetail(get(root), params(foreign.id))).status).toBe(200);
  });

  it('學生不能看面試紀錄；詳情有原始與遮蔽後的回答、分數、回饋、兩份提示詞與模型名稱', async () => {
    const root = await seedUser({ role: 'super_admin' });
    const made = await scored();
    expect((await adminList(get(await cookieFor(made.student.id)))).status).toBe(403);
    expect((await adminDetail(get(await cookieFor(made.student.id)), params(made.id))).status).toBe(
      403,
    );

    const detail = await (await adminDetail(get(await cookieFor(root.id)), params(made.id))).json();
    expect(detail).toMatchObject({
      status: 'scored',
      positionName: '後端工程師',
      totalScore: 82,
      summary: '整體總評與建議',
      scoringModel: 'claude-opus-5-5',
      usedFallback: false,
    });
    expect(detail.questions[0]).toMatchObject({
      rawAnswer: '我做過訂單系統，電話 0912-345-678',
      maskedAnswer: '我做過訂單系統,電話 [電話]',
      feedback: '回饋 1',
    });
    expect(
      detail.dimensions.map((d: { name: string; score: number }) => [d.name, d.score]),
    ).toEqual([
      ['專業能力', 90],
      ['溝通表達', 70],
    ]);
    expect(detail.scoringPrompt).toContain('評分維度');
    expect(detail.scoringPrompt).toContain('我做過訂單系統,電話 [電話]');
    expect(detail.scoringPrompt).not.toContain('0912-345-678');
  });
});
