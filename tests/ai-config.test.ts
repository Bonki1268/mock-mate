import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { SETTINGS } from '@/server/settings/registry';
import { updateSettings } from '@/server/settings/service';
import type { Actor } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';
import { AiConfig, AI_PURPOSES } from '@/shared/schemas/ai';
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
    routes: Object.fromEntries(AI_PURPOSES.map((p) => [p, { steps }])),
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
