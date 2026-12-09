import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createProvider } from '@/server/ai/factory';
import { ProviderError } from '@/server/ai/provider';
import type { AiConnection } from '@/shared/schemas/ai';
import { LOCAL, WHISPER_CLOUD } from './helpers/ai';

type Seen = { url?: string; method?: string; auth?: string; type?: string; body: Buffer };
const seen: Seen[] = [];
let server: Server;
let base: string;
let respond: (url: string) => { status: number; body: string };

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({
        url: req.url,
        method: req.method,
        auth: req.headers.authorization,
        type: req.headers['content-type'],
        body: Buffer.concat(chunks),
      });
      const { status, body } = respond(req.url ?? '');
      res.writeHead(status, { 'content-type': 'application/json' }).end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  seen.length = 0;
  respond = () => ({ status: 200, body: '{"data":[]}' });
});

type Compat = Extract<AiConnection, { kind: 'openai_compatible' }>;
const provider = (over: Partial<Compat> = {}, apiKey?: string) =>
  createProvider({ connection: { ...LOCAL, baseUrl: base, ...over } as Compat, apiKey });
const request = {
  model: 'whisper-local',
  audio: new Uint8Array([1, 2, 3, 4]),
  mimeType: 'audio/webm;codecs=opus',
  durationSeconds: 12,
  timeoutMs: 2000,
};

describe('openai_compatible：連線測試', () => {
  it('GET /models，不需要金鑰時不送 Authorization', async () => {
    const check = await provider().testConnection();
    expect(check).toMatchObject({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/v1/models', auth: undefined });
  });

  it('需要金鑰時送 Bearer；沒有金鑰時不發出任何請求', async () => {
    expect((await provider({ requiresApiKey: true }, 'sk-123').testConnection()).ok).toBe(true);
    expect(seen[0]!.auth).toBe('Bearer sk-123');
    seen.length = 0;
    const check = await provider({ requiresApiKey: true }).testConnection();
    expect(check).toMatchObject({ ok: false, message: '還沒有設定這個連線的金鑰。' });
    expect(seen).toHaveLength(0);
  });

  it('依狀態碼說明原因，不把對方的內容帶進訊息', async () => {
    respond = () => ({ status: 401, body: '{"error":"secret detail from remote"}' });
    const bad = await provider({ requiresApiKey: true }, 'k').testConnection();
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('金鑰無效');
    expect(bad.message).not.toContain('secret');
    respond = () => ({ status: 500, body: 'stack trace here' });
    const broken = await provider().testConnection();
    expect(broken.message).toBe('AI 服務回報錯誤（500）。');
  });

  it('雲端連線填 http 或內網位址時被網址規定擋下，沒有請求送出', async () => {
    const http = await provider({ isLocal: false }).testConnection();
    expect(http.ok).toBe(false);
    expect(http.message).toContain('https');
    expect(seen).toHaveLength(0);
  });

  it('metadata 位址即使是校內連線也被擋下', async () => {
    const check = await provider({ baseUrl: 'http://169.254.169.254/v1' }).testConnection();
    expect(check).toMatchObject({ ok: false });
    expect(check.message).not.toContain('169.254');
  });

  it('文字對話第一版不支援', async () => {
    await expect(provider().generate({} as never)).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('openai_compatible：語音轉寫', () => {
  it('以 multipart 送到 /audio/transcriptions，帶 model、language=zh、verbose_json，回傳文字與秒數', async () => {
    respond = () => ({ status: 200, body: JSON.stringify({ text: '  你好嗎 ', duration: 9.5 }) });
    const result = await provider({ requiresApiKey: true }, 'sk-1').transcribe!(request);
    expect(result).toEqual({ text: '你好嗎', audioSeconds: 9.5 });
    const [call] = seen;
    expect(call).toMatchObject({
      method: 'POST',
      url: '/v1/audio/transcriptions',
      auth: 'Bearer sk-1',
    });
    expect(call!.type).toMatch(/^multipart\/form-data; boundary=/);
    const body = call!.body.toString('latin1');
    expect(body).toContain('name="model"\r\n\r\nwhisper-local');
    expect(body).toContain('name="language"\r\n\r\nzh');
    expect(body).toContain('name="response_format"\r\n\r\nverbose_json');
    expect(body).toMatch(/name="file"; filename="audio\.webm"/);
    expect(body).toContain('Content-Type: audio/webm');
    expect(call!.body.includes(Buffer.from([1, 2, 3, 4]))).toBe(true);
  });

  it('回應沒有 duration 時，用呼叫端給的秒數', async () => {
    respond = () => ({ status: 200, body: '{"text":"好"}' });
    expect(await provider().transcribe!(request)).toEqual({ text: '好', audioSeconds: 12 });
  });

  it('失敗時丟出固定訊息的 ProviderError，不含對方的內容', async () => {
    respond = () => ({ status: 404, body: 'model whisper-local not found at /srv/secret' });
    const error = await provider().transcribe!(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).toContain('找不到');
    expect((error as ProviderError).message).not.toContain('secret');
  });

  it('回應不是預期的格式時失敗', async () => {
    respond = () => ({ status: 200, body: 'not json' });
    await expect(provider().transcribe!(request)).rejects.toThrow('不是預期的格式');
    respond = () => ({ status: 200, body: '{"nothing":1}' });
    await expect(provider().transcribe!(request)).rejects.toBeInstanceOf(ProviderError);
  });

  it('沒有金鑰、網址被擋時，音檔不會送出', async () => {
    await expect(provider({ requiresApiKey: true }).transcribe!(request)).rejects.toThrow('金鑰');
    await expect(
      provider({ baseUrl: 'http://169.254.169.254/v1' }).transcribe!(request),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(seen).toHaveLength(0);
  });

  it('雲端連線的設定也走同一套規定', async () => {
    const cloud = createProvider({
      connection: { ...WHISPER_CLOUD, baseUrl: base } as Compat,
      apiKey: 'k',
    });
    await expect(cloud.transcribe!(request)).rejects.toThrow('https');
    expect(seen).toHaveLength(0);
  });
});
