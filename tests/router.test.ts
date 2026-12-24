import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { FakeProvider } from '@/server/ai/fake-provider';
import { ProviderError } from '@/server/ai/provider';
import { runRoute, type AcceptVerdict, type RouteCall } from '@/server/ai/router';
import { resetDb } from './helpers/db';
import { routerDeps } from './helpers/ai';

beforeEach(resetDb);

const Out = z.object({ answer: z.string() });
const call = (
  over: Partial<RouteCall<{ answer: string }>> = {},
): RouteCall<{ answer: string }> => ({
  purpose: 'question',
  system: 's',
  user: 'u',
  schema: Out,
  ...over,
});
const good = () => new FakeProvider(() => ({ answer: 'ok' }));
const failing = (reason: 'error' | 'invalid') =>
  new FakeProvider(() => {
    throw new ProviderError(reason, '壞掉了');
  });
const logs = () => getDb().aiCallLog.findMany({ orderBy: { createdAt: 'asc' } });

describe('路由執行器', () => {
  it('成功時寫一筆紀錄，費用 = token × 單價', async () => {
    const result = await runRoute(routerDeps({ anthropic: good() }), call());
    expect(result).toMatchObject({ kind: 'ok', data: { answer: 'ok' }, overBudget: false });
    const [row] = await logs();
    expect(row).toMatchObject({
      purpose: 'question',
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      inputTokens: 100,
      outputTokens: 50,
      status: 'ok',
    });
    // 100 × $4 / 1e6 + 50 × $20 / 1e6
    expect(Number(row!.cost)).toBeCloseTo(0.0014, 6);
  });

  it('accept 拋出例外時，成功呼叫的 token 與費用仍然記錄', async () => {
    const result = await runRoute(
      routerDeps({ anthropic: good() }),
      call({
        accept: async () => {
          throw new Error('資料庫掛了');
        },
      }),
    );
    expect(result).toMatchObject({ kind: 'failed', attempts: [{ reason: 'error' }] });
    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'error', inputTokens: 100, outputTokens: 50 });
    expect(Number(rows[0]!.cost)).toBeCloseTo(0.0014, 6);
  });

  it('第一步失敗就換下一步，失敗的步驟也有紀錄', async () => {
    const result = await runRoute(
      routerDeps({ ollama: failing('error'), anthropic: good() }, { steps: 'local-then-cloud' }),
      call(),
    );
    expect(result).toMatchObject({ kind: 'ok', step: { connectionId: 'anthropic' } });
    expect((await logs()).map((l) => [l.provider, l.status])).toEqual([
      ['ollama', 'error'],
      ['anthropic', 'ok'],
    ]);
  });

  it('超過逾時秒數算 timeout，換下一步', async () => {
    const hang = new FakeProvider(() => new Promise(() => {}));
    hang.generate = () => new Promise(() => {});
    const result = await runRoute(
      routerDeps({ ollama: hang, anthropic: good() }, { steps: 'local-then-cloud' }),
      call(),
    );
    expect(result.kind).toBe('ok');
    expect((await logs())[0]).toMatchObject({ provider: 'ollama', status: 'timeout' });
  });

  it('輸出未通過 Zod 驗證時同一步重生一次', async () => {
    let n = 0;
    const flaky = new FakeProvider(() => (n++ === 0 ? { wrong: 1 } : { answer: 'second' }));
    const result = await runRoute(routerDeps({ anthropic: flaky }), call());
    expect(result).toMatchObject({ kind: 'ok', data: { answer: 'second' } });
    expect((await logs()).map((l) => l.status)).toEqual(['invalid', 'ok']);
  });

  it('服務商回報輸出不合格並附上用量時，那一次的 token 與費用也記錄', async () => {
    const unusable = new FakeProvider(() => {
      throw new ProviderError('invalid', '格式不對', { inputTokens: 100, outputTokens: 50 });
    });
    await runRoute(routerDeps({ anthropic: unusable }), call());
    const rows = await logs();
    expect(rows.map((l) => l.status)).toEqual(['invalid', 'invalid']);
    for (const row of rows) {
      expect(row).toMatchObject({ inputTokens: 100, outputTokens: 50 });
      expect(Number(row.cost)).toBeCloseTo(0.0014, 6);
    }
  });

  it('不合格的輸出重生一次後仍不合格，才換下一步', async () => {
    const accept = async (d: { answer: string }): Promise<AcceptVerdict> =>
      d.answer === 'fine' ? { ok: true } : { ok: false, reason: `答案是 ${d.answer}` };
    const bad = new FakeProvider(() => ({ answer: 'bad' }));
    const fine = new FakeProvider(() => ({ answer: 'fine' }));
    const result = await runRoute(
      routerDeps({ ollama: bad, anthropic: fine }, { steps: 'local-then-cloud' }),
      call({ accept }),
    );
    expect(result).toMatchObject({ kind: 'ok', step: { connectionId: 'anthropic' } });
    expect(bad.calls).toHaveLength(2);
    expect((await logs()).map((l) => [l.provider, l.status, l.errorMessage])).toEqual([
      ['ollama', 'invalid', '輸出未通過內容檢查：答案是 bad'],
      ['ollama', 'invalid', '輸出未通過內容檢查：答案是 bad'],
      ['anthropic', 'ok', null],
    ]);
  });

  it('所有步驟都失敗時回報每一步的原因', async () => {
    const result = await runRoute(
      routerDeps(
        { ollama: failing('error'), anthropic: failing('invalid') },
        { steps: 'local-then-cloud' },
      ),
      call(),
    );
    expect(result).toMatchObject({
      kind: 'failed',
      attempts: [
        { step: { connectionId: 'ollama' }, reason: 'error' },
        { step: { connectionId: 'anthropic' }, reason: 'invalid' },
      ],
    });
  });
});

describe('超過月預算', () => {
  const over = { isOverBudget: async () => true };

  it('出題與評分跳過雲端步驟：不呼叫、不寫紀錄，全部跳過時回報預算已滿', async () => {
    const cloud = good();
    for (const purpose of ['question', 'scoring'] as const) {
      expect(await runRoute(routerDeps({ anthropic: cloud }, over), call({ purpose }))).toEqual({
        kind: 'budget_exceeded',
      });
    }
    expect(cloud.calls).toHaveLength(0);
    expect(await logs()).toHaveLength(0);
  });

  it('本地端步驟照常運作，只有雲端步驟被跳過', async () => {
    const local = good();
    const cloud = good();
    const result = await runRoute(
      routerDeps({ ollama: local, anthropic: cloud }, { ...over, steps: 'local-then-cloud' }),
      call(),
    );
    expect(result).toMatchObject({ kind: 'ok', step: { connectionId: 'ollama' } });
    expect(cloud.calls).toHaveLength(0);
  });

  it('本地端失敗、雲端被跳過時是失敗而不是預算已滿', async () => {
    const result = await runRoute(
      routerDeps(
        { ollama: failing('error'), anthropic: good() },
        { ...over, steps: 'local-then-cloud' },
      ),
      call(),
    );
    expect(result.kind).toBe('failed');
  });

  it('預覽與注入測試照常呼叫，結果標示超出預算', async () => {
    for (const purpose of ['preview', 'injection_test'] as const) {
      const result = await runRoute(routerDeps({ anthropic: good() }, over), call({ purpose }));
      expect(result).toMatchObject({ kind: 'ok', overBudget: true });
    }
    expect(await logs()).toHaveLength(2);
  });
});
