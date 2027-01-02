import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as abandonRoute } from '@/app/api/interviews/[id]/abandon/route';
import { POST as answersRoute } from '@/app/api/interviews/[id]/answers/route';
import { PUT as draftRoute } from '@/app/api/interviews/[id]/draft/route';
import { POST as finishRoute } from '@/app/api/interviews/[id]/finish/route';
import { GET as getRoute } from '@/app/api/interviews/[id]/route';
import { GET as listRoute, POST as startRoute } from '@/app/api/interviews/route';
import { getDb } from '@/server/db';
import { updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { configureMail, jsonRequest, startJobWorker, stopMailWorker } from './helpers/app';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { seedOpenPosition } from './helpers/interview';
import { cookieFor, json, params } from './helpers/library';

beforeAll(startJobWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  await configureMail();
});

const configure = (patch: SettingsPatch) =>
  updateSettings({ role: 'super_admin', userId: randomUUID() as UserId }, patch, {
    ip: '127.0.0.1',
  });

const get = (cookie: string, path = '/api/interviews') =>
  new Request(`http://localhost${path}`, { headers: { cookie } });

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function setup(questionCount = 3) {
  const dept = await seedDepartment('資工系');
  const student = await seedUser({ role: 'student', departmentId: dept.id });
  const position = await seedOpenPosition({ questionCount });
  return { student, position, cookie: await cookieFor(student.id) };
}

type View = {
  status: string;
  current?: { seq: number; content: string; deadline: string; draft: string };
};

async function startAndWait(cookie: string, positionId: string) {
  const res = await startRoute(jsonRequest('/api/interviews', { positionId }, { cookie }));
  expect(res.status).toBe(201);
  const { id } = await json<{ id: string }>(res);
  const view = await waitFor(
    async () => json<View>(await getRoute(get(cookie), params(id))),
    (v) => v.status !== 'generating',
  );
  return { id, view };
}

describe('權限', () => {
  it('未登入 401，管理員 403，每一條路由都一樣', async () => {
    const admin = await seedUser({ role: 'super_admin' });
    const id = randomUUID();
    for (const cookie of ['', await cookieFor(admin.id)]) {
      const status = cookie ? 403 : 401;
      const send = (body: unknown) => jsonRequest('/x', body, { cookie });
      expect((await listRoute(get(cookie))).status).toBe(status);
      expect((await startRoute(send({ positionId: 'x' }))).status).toBe(status);
      expect((await getRoute(get(cookie), params(id))).status).toBe(status);
      expect((await draftRoute(send({ seq: 1, text: '', base: null }), params(id))).status).toBe(
        status,
      );
      expect((await answersRoute(send({ seq: 1, text: '', base: null }), params(id))).status).toBe(
        status,
      );
      expect((await finishRoute(send({ seq: 1, text: '', base: null }), params(id))).status).toBe(
        status,
      );
      expect((await abandonRoute(send(undefined), params(id))).status).toBe(status);
    }
  });

  it('別的學生的面試，每一條路由都是 404，而且不會留下任何痕跡', async () => {
    const { position, cookie } = await setup();
    const { id } = await startAndWait(cookie, position.positionId);
    const strangerDept = await seedDepartment('企管系');
    const stranger = await cookieFor(
      (await seedUser({ role: 'student', departmentId: strangerDept.id })).id,
    );
    const send = (body: unknown) => jsonRequest('/x', body, { cookie: stranger });
    expect((await getRoute(get(stranger), params(id))).status).toBe(404);
    expect((await draftRoute(send({ seq: 1, text: 'x', base: null }), params(id))).status).toBe(
      404,
    );
    expect((await answersRoute(send({ seq: 1, text: 'x', base: null }), params(id))).status).toBe(
      404,
    );
    expect((await finishRoute(send({ seq: 1, text: 'x', base: null }), params(id))).status).toBe(
      404,
    );
    expect((await abandonRoute(send(undefined), params(id))).status).toBe(404);
    expect(await json(await listRoute(get(stranger)))).toEqual({
      items: [],
    });
    expect((await getDb().interview.findUniqueOrThrow({ where: { id } })).status).toBe(
      'in_progress',
    );
    expect(await getDb().answer.count()).toBe(0);
  });

  it('寫入類請求沒有同源的 Origin 會被擋下', async () => {
    const { position, cookie } = await setup();
    const res = await startRoute(
      new Request('http://localhost/api/interviews', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ positionId: position.positionId }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await getDb().interview.count()).toBe(0);
  });
});

describe('開始與作答', () => {
  it('開始後由背景工作出題，從第一題一路答到完成，進入評分中', async () => {
    const { position, cookie } = await setup();
    const { id, view } = await startAndWait(cookie, position.positionId);
    expect(view).toMatchObject({ status: 'in_progress', current: { seq: 1, draft: '' } });

    const again = await startRoute(
      jsonRequest('/api/interviews', { positionId: position.positionId }, { cookie }),
    );
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual({ id, resumed: true });

    for (const seq of [1, 2]) {
      const draft = await draftRoute(
        jsonRequest('/x', { seq, text: `草稿${seq}`, base: null }, { cookie, method: 'PUT' }),
        params(id),
      );
      const { saved, version: base } = await json<{ saved: boolean; version: string }>(draft);
      expect(saved).toBe(true);
      const next = await answersRoute(
        jsonRequest('/x', { seq, text: `答案${seq}`, base }, { cookie }),
        params(id),
      );
      expect(await json(next)).toEqual({ accepted: true, status: 'in_progress' });
      const shown = await json<View>(await getRoute(get(cookie), params(id)));
      expect(shown.current?.seq).toBe(seq + 1);
    }
    const done = await finishRoute(
      jsonRequest('/x', { seq: 3, text: '收尾', base: null }, { cookie }),
      params(id),
    );
    expect(await json(done)).toEqual({ accepted: true, status: 'scoring' });
    expect(await json<View>(await getRoute(get(cookie), params(id)))).toMatchObject({
      status: 'scoring',
    });
    const answers = await getDb().answer.findMany({ orderBy: { question: { seq: 'asc' } } });
    expect(answers.map((a) => a.rawText)).toEqual(['答案1', '答案2', '收尾']);
    const list = await json<{ items: { id: string; status: string }[] }>(
      await listRoute(get(cookie)),
    );
    expect(list.items).toMatchObject([{ id, status: 'scoring' }]);
  });

  it('跳題、交出後改內容與錯誤的內容都被拒絕；同一份重送照樣成功', async () => {
    const { position, cookie } = await setup();
    const { id } = await startAndWait(cookie, position.positionId);
    const post = (route: typeof answersRoute, body: unknown) =>
      route(jsonRequest('/x', body, { cookie }), params(id));
    expect((await post(answersRoute, { seq: 2, text: 'x', base: null })).status).toBe(409);
    expect((await post(answersRoute, { seq: 0, text: 'x', base: null })).status).toBe(400);
    expect((await post(answersRoute, { seq: 1, base: null })).status).toBe(400);
    expect((await post(finishRoute, { seq: 1, text: 'x', base: null })).status).toBe(400);
    expect((await post(answersRoute, { seq: 1, text: 'x', base: '不是時間' })).status).toBe(400);
    expect((await post(answersRoute, { seq: 1, text: 'x', base: null })).status).toBe(200);
    expect((await post(answersRoute, { seq: 1, text: 'x', base: null })).status).toBe(200);
    expect((await post(answersRoute, { seq: 1, text: 'y', base: null })).status).toBe(409);
  });

  it.each([
    ['存草稿', draftRoute, 3, { saved: true }],
    ['下一題', answersRoute, 3, { accepted: true }],
    ['完成面試', finishRoute, 1, { accepted: true }],
  ])('%s一定要帶版本：漏帶回 400，存好的內容與版本都不變', async (_, route, count, ok) => {
    const { position, cookie } = await setup(count);
    const { id } = await startAndWait(cookie, position.positionId);
    const send = (to: typeof route, body: unknown) =>
      to(jsonRequest('/x', body, { cookie }), params(id));
    const { version: base } = await json<{ version: string }>(
      await send(draftRoute, { seq: 1, text: '存好的', base: null }),
    );
    const before = await getDb().answer.findFirstOrThrow();
    expect(before).toMatchObject({ rawText: '存好的', submittedAt: null });

    expect((await send(route, { seq: 1, text: '別的內容' })).status).toBe(400);
    expect(await getDb().answer.findFirstOrThrow()).toEqual(before);
    expect(await json(await send(route, { seq: 1, text: '別的內容', base }))).toMatchObject(ok);
  });

  it('放棄這場之後狀態是中途放棄，回首頁不再有未完成的面試', async () => {
    const { position, cookie } = await setup();
    const { id } = await startAndWait(cookie, position.positionId);
    expect(
      await json(await abandonRoute(jsonRequest('/x', undefined, { cookie }), params(id))),
    ).toEqual({
      status: 'abandoned',
    });
    const next = await startRoute(
      jsonRequest('/api/interviews', { positionId: position.positionId }, { cookie }),
    );
    expect(next.status).toBe(201);
    expect((await json<{ id: string }>(next)).id).not.toBe(id);
  });

  it('次數用完、預算暫停、職位不開放，各自回報明確的原因', async () => {
    const { position, cookie } = await setup();
    const start = (positionId: string) =>
      startRoute(jsonRequest('/api/interviews', { positionId }, { cookie }));
    const kindOf = async (res: Response) =>
      (await json<{ error: { details?: { kind: string } } }>(res)).error.details?.kind;

    expect((await start(randomUUID())).status).toBe(404);
    expect((await startRoute(jsonRequest('/x', {}, { cookie }))).status).toBe(400);

    await configure({ interview_limit_per_student: 0 });
    const limited = await start(position.positionId);
    expect(limited.status).toBe(409);
    expect(await kindOf(limited)).toBe('limit_reached');

    await configure({ interview_limit_per_student: 5, monthly_budget: 0 });
    const paused = await start(position.positionId);
    expect(paused.status).toBe(409);
    expect(await kindOf(paused)).toBe('budget_paused');
    expect(await getDb().interview.count()).toBe(0);
  });
});
