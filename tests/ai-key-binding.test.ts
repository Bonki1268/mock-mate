import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PUT as saveAi } from '@/app/api/admin/settings/ai/route';
import { POST as testAi } from '@/app/api/admin/settings/test-ai/route';
import { resetRateLimits } from '@/server/http/rate-limit';
import { issueTestToken, settingsDigest } from '@/server/ai/test-token';
import { keyStillBound } from '@/server/services/ai-settings';
import { readAiSettings } from '@/server/services/settings-admin';
import { getSetting } from '@/server/settings/service';
import type { AiConnection } from '@/shared/schemas/ai';
import { jsonRequest } from './helpers/app';
import { superCookie } from './helpers/library';
import { aiConfig, LOCAL } from './helpers/ai';
import { resetDb } from './helpers/db';

const compat = (over: Partial<Extract<AiConnection, { kind: 'openai_compatible' }>> = {}) =>
  ({ ...LOCAL, ...over }) as AiConnection;
const anthropic = { id: 'anthropic', label: 'Anthropic', kind: 'anthropic' } as AiConnection;

describe('keyStillBound', () => {
  it('代號、種類、網址都相同才沿用', () => {
    expect(keyStillBound(compat(), compat())).toBe(true);
    expect(keyStillBound(compat({ label: '改名' }), compat())).toBe(true);
    expect(keyStillBound(anthropic, anthropic)).toBe(true);
  });

  it.each([
    ['網址改變', compat(), compat({ baseUrl: 'http://evil.example/v1' })],
    ['只差結尾斜線', compat(), compat({ baseUrl: 'http://ollama:11434/v1/' })],
    ['種類改變', anthropic, { ...compat(), id: 'anthropic' } as AiConnection],
    ['代號不同', compat(), compat({ id: 'other' as never })],
  ])('%s 時不沿用', (_name, stored, next) => {
    expect(keyStillBound(stored, next)).toBe(false);
  });

  it('原本沒有這個連線時不沿用', () => {
    expect(keyStillBound(undefined, compat())).toBe(false);
  });
});

describe('金鑰留空：改網址就不再沿用原金鑰', () => {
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

  // ollama 連線沒有被任何路由使用，所以測試不會連出去，但它的金鑰照樣依規則保存或丟棄。
  const withLocalUrl = (baseUrl: string) => {
    const config = JSON.parse(JSON.stringify(aiConfig('cloud')));
    config.connections.find((c: { id: string }) => c.id === 'ollama').baseUrl = baseUrl;
    return config;
  };
  const keys = async (): Promise<Record<string, string | undefined>> => getSetting('ai_api_keys');
  const body = (config: unknown, apiKeys: Record<string, string>) => ({
    config,
    apiKeys,
    bannedCheckWithModel: false,
  });
  const test = async (cookie: string, config: unknown, apiKeys: Record<string, string>) =>
    (await (await testAi(jsonRequest('/x', { config, apiKeys }, { cookie }))).json()) as {
      passed: boolean;
      testToken?: string;
    };
  const put = (
    cookie: string,
    config: unknown,
    apiKeys: Record<string, string>,
    testToken?: string,
  ) =>
    saveAi(jsonRequest('/x', { ...body(config, apiKeys), testToken }, { cookie, method: 'PUT' }));

  async function saveWithKey(cookie: string) {
    const config = withLocalUrl(LOCAL.baseUrl);
    const typed = { anthropic: 'a-key', ollama: 'local-secret' };
    const tested = await test(cookie, config, typed);
    expect((await put(cookie, config, typed, tested.testToken)).status).toBe(200);
    expect((await keys()).ollama).toBe('local-secret');
  }

  it('網址沒變，留空就沿用原金鑰', async () => {
    const cookie = await superCookie();
    await saveWithKey(cookie);
    const config = withLocalUrl(LOCAL.baseUrl);
    config.connections.find((c: { id: string }) => c.id === 'ollama').label = '改個名稱';
    const tested = await test(cookie, config, {});
    expect((await put(cookie, config, {}, tested.testToken)).status).toBe(200);
    expect((await keys()).ollama).toBe('local-secret');
  });

  it('只改網址並留空：測試與儲存都當作沒有金鑰，儲存後畫面顯示未設定', async () => {
    const cookie = await superCookie();
    await saveWithKey(cookie);
    const moved = withLocalUrl('http://attacker.example/v1');

    // 用「還帶著舊金鑰」算出的憑證不能存：存的人沒有帶金鑰，所以實際金鑰是空的。
    const keptKey = settingsDigest(moved, { anthropic: 'a-key', ollama: 'local-secret' });
    expect((await put(cookie, moved, {}, issueTestToken(keptKey))).status).toBe(400);

    const tested = await test(cookie, moved, {});
    expect((await put(cookie, moved, {}, tested.testToken)).status).toBe(200);
    const stored: Record<string, string | undefined> = await getSetting('ai_api_keys');
    expect(stored.ollama).toBeUndefined();
    expect(stored.anthropic).toBe('a-key');
    expect((await readAiSettings()).maskedKeys['ollama']).toBeUndefined();
  });

  it('改網址時有填新金鑰就用新的', async () => {
    const cookie = await superCookie();
    await saveWithKey(cookie);
    const moved = withLocalUrl('http://other.school.test/v1');
    const tested = await test(cookie, moved, { ollama: 'new-secret' });
    expect((await put(cookie, moved, { ollama: 'new-secret' }, tested.testToken)).status).toBe(200);
    expect((await keys()).ollama).toBe('new-secret');
  });
});
