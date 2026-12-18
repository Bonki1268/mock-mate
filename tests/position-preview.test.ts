import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as previewRoute } from '@/app/api/admin/positions/preview/route';
import { resetRateLimits } from '@/server/http/rate-limit';
import { getDb } from '@/server/db';
import { updateSettings } from '@/server/settings/service';
import { FAKE_FAIL_MARKER } from '@/server/ai/e2e-fake';
import { jsonRequest } from './helpers/app';
import { resetDb, seedUser } from './helpers/db';
import {
  deptAdmin,
  positionInput,
  seedCategory,
  seedFallback,
  seedType,
  superCookie,
} from './helpers/library';

beforeAll(() => {
  process.env.MOCKMATE_FAKE_AI = '1';
});
afterAll(() => {
  delete process.env.MOCKMATE_FAKE_AI;
});
beforeEach(async () => {
  resetRateLimits();
  await resetDb();
});

const preview = (cookie: string, body: unknown) =>
  previewRoute(jsonRequest('/x', body, { cookie }));

async function base(fallbackPerType = 2) {
  const category = await seedCategory();
  const a = await seedType('行為題', 1);
  const b = await seedType('專業知識', 2);
  for (const t of [a, b]) {
    await seedFallback({ categoryId: category.id, typeId: t.id, count: fallbackPerType });
  }
  return { category, input: positionInput({ categoryId: category.id, typeIds: [a.id, b.id] }) };
}

describe('試題預覽', () => {
  it('每位管理員每 10 分鐘最多 10 次，超過回 429，不影響其他人', async () => {
    const { input } = await base();
    const cookie = await superCookie();
    for (let i = 0; i < 10; i += 1) expect((await preview(cookie, input)).status).toBe(200);
    const blocked = await preview(cookie, input);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe('rate_limited');
    expect((await preview(await superCookie(), input)).status).toBe(200);
  });

  it('只有後台管理員能用；沒有開放職位庫的系所管理員看不到', async () => {
    const { input } = await base();
    expect((await previewRoute(jsonRequest('/x', input))).status).toBe(401);
    const closed = await deptAdmin('資工系', false);
    expect((await preview(closed.cookie, input)).status).toBe(404);
  });

  it('用還沒儲存的內容產生整場題目，標示來源，只記錄費用不存檔', async () => {
    const { input } = await base();
    const res = await preview(await superCookie(), input);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ kind: 'ok', source: 'generated', overBudget: false });
    expect(body.questions).toHaveLength(4);
    expect(body.questions.map((q: { typeName: string }) => q.typeName)).toEqual([
      '行為題',
      '行為題',
      '專業知識',
      '專業知識',
    ]);
    expect(await getDb().position.count()).toBe(0);
    expect(await getDb().interview.count()).toBe(0);
    expect(await getDb().aiCallLog.findMany()).toMatchObject([
      { purpose: 'preview', status: 'ok', provider: 'anthropic' },
    ]);
  });

  it('AI 失敗時整組改用備用題並說明原因', async () => {
    const { input } = await base();
    const res = await preview(await superCookie(), { ...input, name: `${FAKE_FAIL_MARKER} 職位` });
    const body = await res.json();
    expect(body).toMatchObject({ kind: 'ok', source: 'fallback', fallbackReason: 'error' });
    expect(body.questions.every((q: { content: string }) => q.content.startsWith('備用題'))).toBe(
      true,
    );
  });

  it('備用題也不夠時回報缺的題數', async () => {
    const { input } = await base(1);
    const res = await preview(await superCookie(), { ...input, name: FAKE_FAIL_MARKER });
    const body = await res.json();
    expect(body.kind).toBe('system_failed');
    expect(body.shortage).toHaveLength(2);
  });

  it('超過月預算時預覽照常呼叫 AI，並標示超出預算', async () => {
    const { input } = await base();
    const admin = await seedUser({ role: 'super_admin' });
    await updateSettings(
      { role: 'super_admin', userId: admin.id } as never,
      { monthly_budget: 0 },
      { ip: '127.0.0.1' },
    );
    const body = await (await preview(await superCookie(), input)).json();
    expect(body).toMatchObject({ kind: 'ok', source: 'generated', overBudget: true });
  });

  it('內容不合格時和儲存一樣被擋下，系所管理員不能預覽別系的內容', async () => {
    const { input } = await base();
    const cookie = await superCookie();
    const bad = { ...input, typeRatio: input.typeRatio!.map((r) => ({ ...r, percent: 10 })) };
    expect((await preview(cookie, bad)).status).toBe(400);
    const open = await deptAdmin('資工系', true);
    const res = await preview(open.cookie, input);
    expect(res.status).toBe(400);
    const own = await preview(open.cookie, {
      ...input,
      allDepartments: false,
      departmentIds: [open.dept.id],
    });
    expect(own.status).toBe(200);
  });
});
