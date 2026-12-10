import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as getSettings, PATCH as patchSettings } from '@/app/api/admin/settings/route';
import { PUT as saveAi } from '@/app/api/admin/settings/ai/route';
import { POST as testAi } from '@/app/api/admin/settings/test-ai/route';
import { resetRateLimits } from '@/server/http/rate-limit';
import { getDb } from '@/server/db';
import { checkTestToken, issueTestToken, TEST_TOKEN_TTL_MS } from '@/server/ai/test-token';
import { getSetting } from '@/server/settings/service';
import { jsonRequest } from './helpers/app';
import { deptAdmin, superCookie } from './helpers/library';
import { aiConfig, LOCAL } from './helpers/ai';
import { resetDb } from './helpers/db';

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

const config = (o: Parameters<typeof aiConfig>[0] = 'cloud') =>
  JSON.parse(JSON.stringify(aiConfig(o)));
const post = (cookie: string, body: unknown) => testAi(jsonRequest('/x', body, { cookie }));
const put = (cookie: string, body: unknown) =>
  saveAi(jsonRequest('/x', body, { cookie, method: 'PUT' }));
const pass = async (cookie: string, body: object) => {
  const res = await post(cookie, body);
  return (await res.json()) as {
    passed: boolean;
    items: { id: string; status: string; message: string }[];
    testToken?: string;
  };
};

describe('AI 設定：測試通過才能儲存', () => {
  it('只有超級管理員能測試與儲存', async () => {
    const { cookie } = await deptAdmin('資工系', true);
    const body = { config: config(), apiKeys: { anthropic: 'k' } };
    expect((await post(cookie, body)).status).toBe(403);
    expect((await put(cookie, { ...body, bannedCheckWithModel: false })).status).toBe(403);
  });

  it('設定頁測試每位超級管理員每 10 分鐘最多 10 次，超過回 429', async () => {
    const cookie = await superCookie();
    const body = { config: config(), apiKeys: { anthropic: 'k' } };
    for (let i = 0; i < 10; i += 1) expect((await post(cookie, body)).status).toBe(200);
    const blocked = await post(cookie, body);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe('rate_limited');
  });

  it('連線與試出題都通過時發憑證；附憑證才能儲存，金鑰加密且讀取只見末四碼', async () => {
    const cookie = await superCookie();
    const body = { config: config(), apiKeys: { anthropic: 'sk-live-1234567890' } };
    const result = await pass(cookie, body);
    expect(result.passed).toBe(true);
    expect(result.items.map((i) => [i.id, i.status])).toEqual([
      ['connection:anthropic', 'passed'],
      ['trial', 'passed'],
      ['scoring', 'passed'],
      ['injection', 'passed'],
    ]);
    expect(result.testToken).toBeTruthy();

    expect((await put(cookie, { ...body, bannedCheckWithModel: true })).status).toBe(400);
    expect(await getDb().setting.count({ where: { key: 'ai_api_keys' } })).toBe(0);

    const saved = await put(cookie, {
      ...body,
      bannedCheckWithModel: true,
      testToken: result.testToken,
    });
    expect(saved.status).toBe(200);
    expect(await getSetting('ai_api_keys')).toEqual({ anthropic: 'sk-live-1234567890' });
    expect(await getSetting('banned_check_with_model')).toBe(true);
    const row = await getDb().setting.findUniqueOrThrow({ where: { key: 'ai_api_keys' } });
    expect(JSON.stringify(row.value)).not.toContain('sk-live');
    const audit = JSON.stringify(await getDb().auditLog.findMany());
    expect(audit).not.toContain('sk-live-1234567890');
    expect(await getDb().aiCallLog.count({ where: { purpose: 'preview', status: 'ok' } })).toBe(2);
    expect(
      await getDb().aiCallLog.count({ where: { purpose: { in: ['question', 'scoring'] } } }),
    ).toBe(0);
  });

  it('金鑰留空代表沿用原金鑰，憑證以實際使用的金鑰計算', async () => {
    const cookie = await superCookie();
    const first = await pass(cookie, { config: config(), apiKeys: { anthropic: 'key-one' } });
    await put(cookie, {
      config: config(),
      apiKeys: { anthropic: 'key-one' },
      bannedCheckWithModel: false,
      testToken: first.testToken,
    });
    const keep = await pass(cookie, { config: config(), apiKeys: { anthropic: '' } });
    expect(keep.passed).toBe(true);
    const changed = config();
    changed.routes.question.steps[0].timeoutSeconds = 90;
    const res = await put(cookie, {
      config: changed,
      apiKeys: {},
      bannedCheckWithModel: false,
      testToken: keep.testToken,
    });
    expect(res.status).toBe(400);
    expect(await getSetting('ai_api_keys')).toEqual({ anthropic: 'key-one' });
  });

  it('操作日誌只在金鑰真的變了時才列出金鑰', async () => {
    const cookie = await superCookie();
    const keyed = (log: { before: unknown; after: unknown }) =>
      JSON.stringify(log).includes('ai_api_keys');
    const audits = async () =>
      (await getDb().auditLog.findMany({ where: { action: 'settings.update' } })).filter(keyed);

    const first = await pass(cookie, { config: config(), apiKeys: { anthropic: 'key-one' } });
    await put(cookie, {
      config: config(),
      apiKeys: { anthropic: 'key-one' },
      bannedCheckWithModel: false,
      testToken: first.testToken,
    });
    expect(await audits()).toHaveLength(1);

    await put(cookie, { config: config(), apiKeys: {}, bannedCheckWithModel: true });
    expect(await getSetting('banned_check_with_model')).toBe(true);
    expect(await audits()).toHaveLength(1);
  });

  it('憑證綁定測試時的內容：測試後改了設定或換了金鑰就不能用', async () => {
    const cookie = await superCookie();
    const tested = await pass(cookie, { config: config(), apiKeys: { anthropic: 'key-a' } });
    const edited = config();
    edited.routes.question.steps[0].model = 'claude-sonnet-5-5';
    edited.prices.push({
      connectionId: 'anthropic',
      model: 'claude-sonnet-5-5',
      inputPerMillion: 2,
      outputPerMillion: 10,
    });
    for (const body of [
      { config: edited, apiKeys: { anthropic: 'key-a' } },
      { config: config(), apiKeys: { anthropic: 'key-b' } },
    ]) {
      const res = await put(cookie, {
        ...body,
        bannedCheckWithModel: false,
        testToken: tested.testToken,
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toContain('重新測試');
    }
  });

  it('憑證超過 30 分鐘或被竄改都無效', () => {
    const now = 1_000_000_000_000;
    const token = issueTestToken('digest', now);
    expect(checkTestToken(token, 'digest', now + 1000)).toBe('ok');
    expect(checkTestToken(token, 'digest', now + TEST_TOKEN_TTL_MS + 1)).toBe('expired');
    expect(checkTestToken(token, 'other', now)).toBe('invalid');
    expect(checkTestToken(`${now + 1}.${token.split('.')[1]}`, 'digest', now)).toBe('invalid');
    expect(checkTestToken(undefined, 'digest', now)).toBe('invalid');
  });

  it('金鑰無效時測試失敗、不發憑證並說明原因，試出題略過', async () => {
    const cookie = await superCookie();
    const result = await pass(cookie, { config: config(), apiKeys: { anthropic: 'fake-bad-key' } });
    expect(result.passed).toBe(false);
    expect(result.testToken).toBeUndefined();
    expect(result.items[0]!.message).toContain('金鑰無效');
    expect(result.items[1]).toMatchObject({ id: 'trial', status: 'skipped' });
  });

  it('出題等文字用途不能使用 openai_compatible 連線（第一版只支援語音轉寫），測試與儲存都擋下', async () => {
    const cookie = await superCookie();
    const local = config('local');
    expect(LOCAL.kind).toBe('openai_compatible');
    const tested = await post(cookie, { config: local, apiKeys: {} });
    expect(tested.status).toBe(400);
    expect((await tested.json()).error.details).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('目前只能使用 Anthropic 連線') }),
    );
    const res = await put(cookie, { config: local, apiKeys: {}, bannedCheckWithModel: false });
    expect(res.status).toBe(400);
  });

  it('雲端模型沒有單價時設定驗證不通過', async () => {
    const cookie = await superCookie();
    const bad = config();
    bad.prices = [];
    expect((await post(cookie, { config: bad, apiKeys: {} })).status).toBe(400);
  });

  it('只改「用 AI 再檢查禁問題目」不需要重新測試', async () => {
    const cookie = await superCookie();
    const res = await put(cookie, { config: config(), apiKeys: {}, bannedCheckWithModel: true });
    expect(res.status).toBe(400);
    const tested = await pass(cookie, { config: config(), apiKeys: { anthropic: 'k' } });
    await put(cookie, {
      config: config(),
      apiKeys: { anthropic: 'k' },
      bannedCheckWithModel: false,
      testToken: tested.testToken,
    });
    const toggle = await put(cookie, { config: config(), apiKeys: {}, bannedCheckWithModel: true });
    expect(toggle.status).toBe(200);
  });

  it('一般的設定 API 不能改連線與金鑰，但可以改月預算', async () => {
    const cookie = await superCookie();
    const patch = (body: unknown) =>
      patchSettings(jsonRequest('/x', body, { cookie, method: 'PATCH' }));
    expect((await patch({ ai_config: config() })).status).toBe(400);
    expect((await patch({ ai_api_keys: { anthropic: 'x' } })).status).toBe(400);
    expect((await patch({ monthly_budget: 12 })).status).toBe(200);
    const read = (
      await (await getSettings(new Request('http://localhost/x', { headers: { cookie } }))).json()
    ).settings;
    expect(read.monthly_budget).toBe(12);
    expect(Object.keys(read)).not.toContain('ai_api_keys');
  });
});
