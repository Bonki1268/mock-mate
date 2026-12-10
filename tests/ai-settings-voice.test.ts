import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUT as saveAi } from '@/app/api/admin/settings/ai/route';
import { POST as testAi } from '@/app/api/admin/settings/test-ai/route';
import { e2eFakeResponder } from '@/server/ai/e2e-fake';
import { FakeProvider } from '@/server/ai/fake-provider';
import { getDb } from '@/server/db';
import { resetRateLimits } from '@/server/http/rate-limit';
import { getSetting } from '@/server/settings/service';
import { jsonRequest } from './helpers/app';
import { superCookie } from './helpers/library';
import { voiceConfig } from './helpers/ai';
import { resetDb } from './helpers/db';

// Anthropic 連線用假的，openai_compatible 連線走真的服務商，連到下面這個本機的假 Whisper 伺服器。
vi.mock('@/server/ai/factory', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/ai/factory')>();
  return {
    ...real,
    createProvider: (input: Parameters<typeof real.createProvider>[0]) =>
      input.connection.kind === 'anthropic'
        ? new FakeProvider(
            (req) =>
              req.purpose === 'scoring' || req.purpose === 'injection_test'
                ? e2eFakeResponder(req)
                : {
                    questions: [
                      { typeKey: 't1', content: '請說明一個實際的工作經驗，包含你的角色與做法。' },
                      {
                        typeKey: 't1',
                        content: '請說明另一個實際的工作經驗，包含遇到的困難與結果。',
                      },
                      { typeKey: 't2', content: '請說明你如何設計一個可以長期維護的系統。' },
                      { typeKey: 't2', content: '請說明你如何排查線上服務突然變慢的問題。' },
                    ],
                  },
            { ok: true, message: '假' },
          )
        : real.createProvider(input),
  };
});

type Seen = { url?: string; auth?: string };
const hits: { a: Seen[]; b: Seen[] } = { a: [], b: [] };
const servers: Server[] = [];
let urlA: string;
let urlB: string;
let transcript = '你好';

async function listen(bucket: Seen[]) {
  const server = createServer((req, res) => {
    bucket.push({ url: req.url, auth: req.headers.authorization });
    req.resume();
    req.on('end', () => {
      const body = req.url?.endsWith('/models')
        ? '{"data":[]}'
        : JSON.stringify({ text: transcript, duration: 1.8 });
      res.writeHead(200, { 'content-type': 'application/json' }).end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}

beforeAll(async () => {
  urlA = await listen(hits.a);
  urlB = await listen(hits.b);
});
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});
beforeEach(async () => {
  resetRateLimits();
  await resetDb();
  hits.a.length = 0;
  hits.b.length = 0;
  transcript = '你好';
});

// 校內的 ollama 連線當作 Whisper 伺服器，需要金鑰才能看出金鑰有沒有被送出。
const config = (baseUrl: string, steps: ('ollama' | 'openai')[] = ['ollama']) => {
  const cfg = JSON.parse(JSON.stringify(voiceConfig(steps)));
  const whisper = cfg.connections.find((c: { id: string }) => c.id === 'ollama');
  whisper.baseUrl = baseUrl;
  whisper.requiresApiKey = true;
  return cfg;
};
type Result = {
  passed: boolean;
  items: { id: string; status: string; message: string }[];
  testToken?: string;
};
const test = async (cookie: string, cfg: unknown, apiKeys: Record<string, string>) =>
  (await (await testAi(jsonRequest('/x', { config: cfg, apiKeys }, { cookie }))).json()) as Result;
const save = (cookie: string, cfg: unknown, apiKeys: Record<string, string>, testToken?: string) =>
  saveAi(
    jsonRequest(
      '/x',
      { config: cfg, apiKeys, bannedCheckWithModel: false, testToken },
      { cookie, method: 'PUT' },
    ),
  );

describe('AI 設定測試：語音轉寫', () => {
  it('轉寫路由有步驟時多一項「試轉寫」，用內建音檔轉出文字才通過，並記錄音檔秒數', async () => {
    const cookie = await superCookie();
    const result = await test(cookie, config(urlA), { anthropic: 'k', ollama: 'sk-w' });
    expect(result.items.map((i) => [i.id, i.status])).toEqual([
      ['connection:anthropic', 'passed'],
      ['connection:ollama', 'passed'],
      ['trial', 'passed'],
      ['scoring', 'passed'],
      ['transcribe', 'passed'],
      ['injection', 'passed'],
    ]);
    expect(result.items[4]).toMatchObject({ label: '試轉寫' });
    expect(result.items[4]!.message).not.toContain('你好');
    expect(result.passed).toBe(true);
    expect(hits.a.map((h) => h.url)).toEqual(['/v1/models', '/v1/audio/transcriptions']);
    // 試轉寫是管理員的測試：記為 preview，不算進學生的轉寫，也不算進「AI 連續失敗」。
    const log = await getDb().aiCallLog.findFirstOrThrow({
      where: { audioSeconds: { not: null } },
    });
    expect(log.purpose).toBe('preview');
    expect(Number(log.audioSeconds)).toBe(1.8);
    expect(await getDb().aiRoutedCall.count({ where: { purpose: 'transcribe' } })).toBe(0);
  });

  it('轉出空白文字時失敗，不發憑證', async () => {
    transcript = '   ';
    const cookie = await superCookie();
    const result = await test(cookie, config(urlA), { anthropic: 'k', ollama: 'sk-w' });
    expect(result.items.find((i) => i.id === 'transcribe')).toMatchObject({
      id: 'transcribe',
      status: 'failed',
    });
    expect(result.passed).toBe(false);
    expect(result.testToken).toBeUndefined();
  });

  it('沒有轉寫步驟時沒有「試轉寫」', async () => {
    const cookie = await superCookie();
    const result = await test(cookie, config(urlA, []), { anthropic: 'k' });
    expect(result.items.map((i) => i.id)).toEqual([
      'connection:anthropic',
      'trial',
      'scoring',
      'injection',
    ]);
  });

  it('連線沒有通過時略過試轉寫', async () => {
    const cookie = await superCookie();
    const result = await test(cookie, config(urlA), { anthropic: 'k' });
    expect(result.items.find((i) => i.id === 'transcribe')).toMatchObject({
      id: 'transcribe',
      status: 'skipped',
    });
    expect(hits.a).toHaveLength(0);
  });
});

describe('改網址後留空金鑰：舊金鑰不會送到新網址', () => {
  it('網址沒變時沿用金鑰送出；改到另一個網址並留空，測試不送任何請求', async () => {
    const cookie = await superCookie();
    const first = config(urlA);
    const tested = await test(cookie, first, { anthropic: 'k', ollama: 'sk-stored' });
    expect(tested.passed).toBe(true);
    expect(
      (await save(cookie, first, { anthropic: 'k', ollama: 'sk-stored' }, tested.testToken)).status,
    ).toBe(200);

    hits.a.length = 0;
    const same = await test(cookie, first, {});
    expect(same.passed).toBe(true);
    expect(hits.a[0]!.auth).toBe('Bearer sk-stored');

    const moved = config(urlB);
    const result = await test(cookie, moved, {});
    expect(result.passed).toBe(false);
    expect(result.items.find((i) => i.id === 'connection:ollama')!.message).toContain('金鑰');
    expect(hits.b).toHaveLength(0);
    expect((await save(cookie, moved, {})).status).toBe(400);
    expect(((await getSetting('ai_api_keys')) as Record<string, string>).ollama).toBe('sk-stored');
  });
});
