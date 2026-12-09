import { AiConfig, AI_PURPOSES, type AiConnection } from '@/shared/schemas/ai';
import { FakeProvider } from '@/server/ai/fake-provider';
import type { LLMProvider } from '@/server/ai/provider';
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
    routes: Object.fromEntries(AI_PURPOSES.map((p) => [p, { steps: chain }])),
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
  providers: Record<string, FakeProvider>,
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
