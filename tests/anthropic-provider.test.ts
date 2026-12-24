import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AnthropicProvider } from '@/server/ai/anthropic-provider';

let server: Server;
let reply: { text: string; stop_reason: string };

beforeEach(async () => {
  server = createServer((req, res) => {
    req.resume().on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-test',
          content: [{ type: 'text', text: reply.text }],
          stop_reason: reply.stop_reason,
          usage: { input_tokens: 100, output_tokens: 50 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${port}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise((resolve) => server.close(resolve));
});

const generate = () =>
  new AnthropicProvider('test-key').generate({
    purpose: 'question',
    model: 'claude-test',
    system: 's',
    user: 'u',
    schema: z.object({ answer: z.string() }),
    timeoutMs: 5000,
  });
const usage = { inputTokens: 100, outputTokens: 50 };

describe('Anthropic 的回覆', () => {
  it('合格的輸出回傳內容與用量', async () => {
    reply = { text: '{"answer":"ok"}', stop_reason: 'end_turn' };
    expect(await generate()).toEqual({ data: { answer: 'ok' }, ...usage });
  });

  it.each([
    ['不是 JSON', '{"answer": [壞掉', 'end_turn'],
    ['不符合 schema', '{"answer": 5}', 'end_turn'],
    ['達到長度上限被截斷', '{"answer": "寫到一', 'max_tokens'],
  ])('%s：算輸出不合格（路由會重生），並附上已計費的用量', async (_, text, stop_reason) => {
    reply = { text, stop_reason };
    await expect(generate()).rejects.toMatchObject({ reason: 'invalid', usage });
  });

  it('拒絕回答：算錯誤，用量一樣附上', async () => {
    reply = { text: '', stop_reason: 'refusal' };
    await expect(generate()).rejects.toMatchObject({ reason: 'error', usage });
  });
});
