import { AiConfig, AI_PURPOSES, type AiConnection } from '@/shared/schemas/ai';
import { FakeProvider } from '@/server/ai/fake-provider';
import type { LLMProvider, TranscribeRequest, TranscribeResult } from '@/server/ai/provider';
import type { RouterDeps } from '@/server/ai/router';

export const CLOUD = { id: 'anthropic', label: 'Anthropic', kind: 'anthropic' } as const;
export const LOCAL = {
  id: 'ollama',
  label: '校內 Ollama',
  kind: 'openai_compatible',
  baseUrl: 'http://ollama:11434/v1',
  isLocal: true,
  structuredOutput: 'json_mode',
  maxConcurrency: 2,
  requiresApiKey: false,
} as const;

const step = (connectionId: string, model: string) => ({ connectionId, model, timeoutSeconds: 30 });

export function aiConfig(steps: 'cloud' | 'local-then-cloud' | 'local' = 'cloud') {
  const chain = {
    cloud: [step('anthropic', 'claude-opus-5-5')],
    'local-then-cloud': [step('ollama', 'qwen3:8b'), step('anthropic', 'claude-opus-5-5')],
    local: [step('ollama', 'qwen3:8b')],
  }[steps];
  return AiConfig.parse({
    connections: [CLOUD, LOCAL],
    routes: Object.fromEntries(
      AI_PURPOSES.map((p) => [p, { steps: p === 'transcribe' ? [] : chain }]),
    ),
    prices: [
      {
        connectionId: 'anthropic',
        model: 'claude-opus-5-5',
        inputPerMillion: 4,
        outputPerMillion: 20,
      },
      { connectionId: 'ollama', model: 'qwen3:8b', inputPerMillion: 0, outputPerMillion: 0 },
    ],
  });
}

export function routerDeps(
  providers: Record<string, LLMProvider>,
  over: Partial<RouterDeps> & { steps?: Parameters<typeof aiConfig>[0] } = {},
): RouterDeps {
  const { steps, ...rest } = over;
  return {
    config: aiConfig(steps),
    providerFor: (c: AiConnection) => providers[c.id]!,
    isOverBudget: async () => false,
    timeoutMs: () => 50,
    ...rest,
  };
}

/** 直接控制 generate 的行為（永不回應、拒絕等），其餘都是成功。 */
export function stubProvider(generate: () => Promise<never>): FakeProvider {
  const fake = new FakeProvider(() => ({}));
  fake.generate = generate as LLMProvider['generate'];
  return fake;
}

export const WHISPER_CLOUD = {
  id: 'openai',
  label: 'OpenAI',
  kind: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  isLocal: false,
  structuredOutput: 'json_schema',
  maxConcurrency: 4,
  requiresApiKey: true,
} as const;

/** 在 aiConfig 上加兩個語音轉寫連線：校內的 ollama（單價 0）與雲端的 openai（每分鐘 $0.006）。 */
export function voiceConfig(steps: ('ollama' | 'openai')[]) {
  const base = aiConfig('cloud');
  return AiConfig.parse({
    ...base,
    connections: [...base.connections, WHISPER_CLOUD],
    routes: {
      ...base.routes,
      transcribe: {
        steps: steps.map((id) => ({
          connectionId: id,
          model: id === 'ollama' ? 'whisper-local' : 'whisper-1',
          timeoutSeconds: 30,
        })),
      },
    },
    prices: [
      ...base.prices,
      {
        connectionId: 'ollama',
        model: 'whisper-local',
        inputPerMillion: 0,
        outputPerMillion: 0,
        perAudioMinute: 0,
      },
      {
        connectionId: 'openai',
        model: 'whisper-1',
        inputPerMillion: 0,
        outputPerMillion: 0,
        perAudioMinute: 0.006,
      },
    ],
  });
}

/** 只實作語音轉寫的假服務商；respond 可以回傳結果或拋出例外。 */
export function voiceProvider(
  respond: (req: TranscribeRequest) => TranscribeResult | Promise<TranscribeResult> = () => ({
    text: '你好',
    audioSeconds: 30,
  }),
) {
  const calls: TranscribeRequest[] = [];
  const provider: LLMProvider & { calls: TranscribeRequest[] } = {
    calls,
    generate: async () => {
      throw new Error('不支援');
    },
    testConnection: async () => ({ ok: true, message: 'ok' }),
    transcribe: async (req) => {
      calls.push(req);
      return respond(req);
    },
  };
  return provider;
}
