import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { SETTINGS } from '@/server/settings/registry';
import { updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { AiConfig, AI_PURPOSES, SavableAiConfig } from '@/shared/schemas/ai';
import { resetDb } from './helpers/db';

const cloud = { id: 'anthropic', label: 'Anthropic', kind: 'anthropic' };
const local = {
  id: 'ollama',
  label: '校內 Ollama',
  kind: 'openai_compatible',
  baseUrl: 'http://ollama:11434/v1',
  isLocal: true,
  structuredOutput: 'json_mode',
  maxConcurrency: 2,
  requiresApiKey: false,
};
const cloudStep = { connectionId: 'anthropic', model: 'claude-opus-5-5', timeoutSeconds: 60 };
const localStep = { connectionId: 'ollama', model: 'qwen3:8b', timeoutSeconds: 120 };

function config(steps: unknown[], extra: Record<string, unknown> = {}) {
  return {
    connections: [cloud, local],
    routes: Object.fromEntries(
      AI_PURPOSES.map((p) => [p, { steps: p === 'transcribe' ? [] : steps }]),
    ),
    prices: [
      {
        connectionId: 'anthropic',
        model: 'claude-opus-5-5',
        inputPerMillion: 4,
        outputPerMillion: 20,
      },
    ],
    ...extra,
  };
}

describe('ai_config', () => {
  it('路由指向不存在的連線會被拒絕', () => {
    const result = AiConfig.safeParse(config([{ ...cloudStep, connectionId: 'ghost' }]));
    expect(result.success).toBe(false);
  });

  it('不需要金鑰、單價為 0 的 openai_compatible 連線可以使用（本地端模型）', () => {
    const result = AiConfig.safeParse(
      config([localStep], {
        prices: [
          { connectionId: 'ollama', model: 'qwen3:8b', inputPerMillion: 0, outputPerMillion: 0 },
        ],
      }),
    );
    expect(result.success).toBe(true);
  });

  it('先本地、後雲端的路由可以使用', () => {
    expect(AiConfig.safeParse(config([localStep, cloudStep])).success).toBe(true);
  });

  it('沒有步驟的路由被拒絕', () => {
    expect(AiConfig.safeParse(config([])).success).toBe(false);
  });

  it('超過 3 個步驟的路由被拒絕', () => {
    const steps = [1, 2, 3, 4].map((n) => ({ ...cloudStep, model: `m${n}` }));
    expect(AiConfig.safeParse(config(steps)).success).toBe(false);
  });

  it('同一條路由重複使用相同的連線與模型被拒絕', () => {
    expect(AiConfig.safeParse(config([cloudStep, cloudStep])).success).toBe(false);
  });

  it('連線代號重複被拒絕', () => {
    expect(AiConfig.safeParse(config([cloudStep], { connections: [cloud, cloud] })).success).toBe(
      false,
    );
  });

  describe('語音轉寫路由', () => {
    const whisperLocal = { ...local, id: 'whisper', label: '校內 Whisper' };
    const whisperCloud = {
      ...local,
      id: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      isLocal: false,
    };
    const voice = (
      steps: unknown[],
      prices: unknown[] = [],
      connections = [cloud, whisperLocal, whisperCloud],
    ) => {
      const base = config([cloudStep]) as { routes: Record<string, unknown>; prices: unknown[] };
      return {
        ...base,
        connections,
        routes: { ...base.routes, transcribe: { steps } },
        prices: [...base.prices, ...prices],
      };
    };
    const localVoice = { connectionId: 'whisper', model: 'whisper-local', timeoutSeconds: 30 };
    const cloudVoice = { connectionId: 'openai', model: 'whisper-1', timeoutSeconds: 30 };
    const issue = (r: { error?: { issues: { message: string }[] } }) =>
      r.error?.issues.map((i) => i.message).join('；') ?? '';

    it('可以沒有步驟（關閉語音作答），其他用途仍至少要有一步', () => {
      expect(AiConfig.safeParse(voice([])).success).toBe(true);
      expect(AiConfig.safeParse(config([])).success).toBe(false);
    });

    it('預設設定與沒有這個用途的舊設定，語音轉寫都是沒有步驟', () => {
      expect(SETTINGS.ai_config.default.routes.transcribe.steps).toEqual([]);
      const old = config([cloudStep]) as { routes: Record<string, unknown> };
      delete old.routes.transcribe;
      expect(AiConfig.parse(old).routes.transcribe.steps).toEqual([]);
    });

    it('校內的 openai_compatible 連線不需要單價，最多 3 步', () => {
      expect(AiConfig.safeParse(voice([localVoice])).success).toBe(true);
      const four = [1, 2, 3, 4].map((n) => ({ ...localVoice, model: `w${n}` }));
      expect(AiConfig.safeParse(voice(four)).success).toBe(false);
    });

    it('只能用 openai_compatible 連線', () => {
      const result = AiConfig.safeParse(voice([{ ...cloudStep, model: 'whisper' }]));
      expect(result.success).toBe(false);
      expect(issue(result)).toContain('語音轉寫只能使用 openai_compatible 連線');
    });

    it('雲端的轉寫步驟要有每分鐘單價', () => {
      const missing = AiConfig.safeParse(voice([cloudVoice]));
      expect(issue(missing)).toContain('每分鐘單價');
      const noMinute = AiConfig.safeParse(
        voice(
          [cloudVoice],
          [{ connectionId: 'openai', model: 'whisper-1', inputPerMillion: 0, outputPerMillion: 0 }],
        ),
      );
      expect(noMinute.success).toBe(false);
      const priced = AiConfig.safeParse(
        voice(
          [cloudVoice],
          [
            {
              connectionId: 'openai',
              model: 'whisper-1',
              inputPerMillion: 0,
              outputPerMillion: 0,
              perAudioMinute: 0.006,
            },
          ],
        ),
      );
      expect(priced.success).toBe(true);
    });

    it('儲存時，出題與評分等用途不能用 openai_compatible（第一版只支援語音轉寫）', () => {
      const chatOnLocal = voice([localVoice]) as { routes: Record<string, { steps: unknown[] }> };
      expect(SavableAiConfig.safeParse(chatOnLocal).success).toBe(true);
      chatOnLocal.routes.question = { steps: [{ ...localStep, connectionId: 'whisper' }] };
      const result = SavableAiConfig.safeParse(chatOnLocal);
      expect(result.success).toBe(false);
      expect(issue(result)).toContain('出題目前只能使用 Anthropic 連線');
    });
  });

  it('透過設定服務儲存時同樣擋下錯誤的路由，且不寫入', async () => {
    await resetDb();
    const admin: Extract<Actor, { role: 'super_admin' }> = {
      role: 'super_admin',
      userId: randomUUID() as UserId,
    };
    const bad = config([{ ...cloudStep, connectionId: 'ghost' }]);
    await expect(
      updateSettings(admin, { ai_config: bad as never }, { ip: '127.0.0.1' }),
    ).rejects.toBeInstanceOf(AppError);
    expect(await getDb().setting.count()).toBe(0);
    expect(SETTINGS.ai_config.default.connections).toHaveLength(1);
  });
});
