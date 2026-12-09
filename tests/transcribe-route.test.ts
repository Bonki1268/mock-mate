import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { callCost } from '@/server/ai/budget';
import { ProviderError } from '@/server/ai/provider';
import { runSteps, type RouteOperation } from '@/server/ai/router';
import { resetDb } from './helpers/db';
import { routerDeps, voiceConfig, voiceProvider } from './helpers/ai';

beforeEach(resetDb);

const audio = new Uint8Array([1, 2, 3]);
const transcribeOp = (): RouteOperation<{ text: string }> => ({
  purpose: 'transcribe',
  invoke: async (provider, step, timeoutMs) => {
    const { text, reportedSeconds } = await provider.transcribe!({
      model: step.model,
      audio,
      mimeType: 'audio/webm',
      durationSeconds: 30,
      timeoutMs,
    });
    return { data: { text }, usage: { audioSeconds: reportedSeconds ?? 30 } };
  },
});
const deps = (
  providers: Parameters<typeof routerDeps>[0],
  steps: ('ollama' | 'openai')[],
  over: Parameters<typeof routerDeps>[1] = {},
) => routerDeps(providers, { config: voiceConfig(steps), ...over });
const logs = () => getDb().aiCallLog.findMany({ orderBy: { createdAt: 'asc' } });

describe('語音轉寫路由', () => {
  it('成功時記錄音檔秒數，費用 = 秒數 ÷ 60 × 每分鐘單價', async () => {
    const openai = voiceProvider(() => ({ text: '你好', reportedSeconds: 90 }));
    const result = await runSteps(deps({ openai }, ['openai']), transcribeOp());
    expect(result).toMatchObject({ kind: 'ok', data: { text: '你好' } });
    const [row] = await logs();
    expect(row).toMatchObject({
      purpose: 'transcribe',
      provider: 'openai',
      model: 'whisper-1',
      inputTokens: 0,
      outputTokens: 0,
      status: 'ok',
    });
    expect(Number(row!.audioSeconds)).toBe(90);
    expect(Number(row!.cost)).toBeCloseTo(0.009, 6);
  });

  it('校內步驟失敗就換下一步，失敗的呼叫也記錄', async () => {
    const ollama = voiceProvider(() => {
      throw new ProviderError('error', '壞掉了');
    });
    const openai = voiceProvider();
    const result = await runSteps(deps({ ollama, openai }, ['ollama', 'openai']), transcribeOp());
    expect(result).toMatchObject({ kind: 'ok', step: { connectionId: 'openai' } });
    expect((await logs()).map((r) => [r.provider, r.status])).toEqual([
      ['ollama', 'error'],
      ['openai', 'ok'],
    ]);
  });

  it('超過月預算：跳過雲端步驟，全是雲端時回報預算已滿，有校內步驟時照常轉寫', async () => {
    const over = { isOverBudget: async () => true };
    const openai = voiceProvider();
    expect(await runSteps(deps({ openai }, ['openai'], over), transcribeOp())).toEqual({
      kind: 'budget_exceeded',
    });
    expect(openai.calls).toHaveLength(0);
    expect(await logs()).toHaveLength(0);

    const ollama = voiceProvider();
    const result = await runSteps(
      deps({ ollama, openai }, ['ollama', 'openai'], over),
      transcribeOp(),
    );
    expect(result).toMatchObject({ kind: 'ok', step: { connectionId: 'ollama' } });
    expect(openai.calls).toHaveLength(0);
  });

  it('沒有步驟時沒有可嘗試的服務，回報失敗', async () => {
    expect(await runSteps(deps({}, []), transcribeOp())).toEqual({ kind: 'failed', attempts: [] });
  });
});

describe('callCost', () => {
  const price = { inputPerMillion: 4, outputPerMillion: 20, perAudioMinute: 0.006 };
  it('音檔用每分鐘單價，沒設定單價時是 0', () => {
    expect(callCost(price, { audioSeconds: 30 })).toBeCloseTo(0.003, 6);
    expect(callCost({ ...price, perAudioMinute: undefined }, { audioSeconds: 30 })).toBe(0);
    expect(callCost(undefined, { audioSeconds: 30 })).toBe(0);
  });
  it('文字用 token 單價', () => {
    expect(callCost(price, { inputTokens: 100, outputTokens: 50 })).toBeCloseTo(0.0014, 6);
  });
});
