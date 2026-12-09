import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as testAi } from '@/app/api/admin/settings/test-ai/route';
import { e2eFakeResponder } from '@/server/ai/e2e-fake';
import { FakeProvider } from '@/server/ai/fake-provider';
import { resetRateLimits } from '@/server/http/rate-limit';
import { jsonRequest } from './helpers/app';
import { superCookie } from './helpers/library';
import { aiConfig } from './helpers/ai';
import { resetDb } from './helpers/db';

let scoringOutput: unknown;

// 出題與連線測試用正常的假回覆，評分回傳測試指定的內容。
vi.mock('@/server/ai/factory', () => ({
  createProvider: () =>
    new FakeProvider((req) => (req.purpose === 'scoring' ? scoringOutput : e2eFakeResponder(req)), {
      ok: true,
      message: '假',
    }),
}));

beforeEach(async () => {
  resetRateLimits();
  await resetDb();
});

const run = async () => {
  const cookie = await superCookie();
  const body = {
    config: JSON.parse(JSON.stringify(aiConfig('cloud'))),
    apiKeys: { anthropic: 'k' },
  };
  return (await (await testAi(jsonRequest('/x', body, { cookie }))).json()) as {
    passed: boolean;
    items: { id: string; status: string; message: string }[];
    testToken?: string;
  };
};

describe('設定頁的試評分', () => {
  it('範例面試評出合格的輸出才通過，訊息只寫數量、不顯示模型回的文字', async () => {
    scoringOutput = {
      dimensions: ['d1', 'd2', 'd3', 'd4'].map((key) => ({ key, score: 80, comment: '秘密評語' })),
      questions: [1, 2].map((seq) => ({ seq, feedback: '秘密回饋' })),
      summary: '秘密總評',
    };
    const result = await run();
    expect(result.passed).toBe(true);
    const item = result.items.find((i) => i.id === 'scoring')!;
    expect(item).toMatchObject({ status: 'passed' });
    expect(item.message).toContain('4 個維度');
    expect(item.message).not.toContain('秘密');
  });

  it('輸出缺維度時試評分失敗，整體不通過、不發憑證', async () => {
    scoringOutput = {
      dimensions: [{ key: 'd1', score: 80, comment: '' }],
      questions: [1, 2].map((seq) => ({ seq, feedback: '' })),
      summary: '',
    };
    const result = await run();
    expect(result.items.find((i) => i.id === 'trial')!.status).toBe('passed');
    expect(result.items.find((i) => i.id === 'scoring')).toMatchObject({ status: 'failed' });
    expect(result.items.find((i) => i.id === 'scoring')!.message).toContain('試評分失敗');
    expect(result.passed).toBe(false);
    expect(result.testToken).toBeUndefined();
  });
});
