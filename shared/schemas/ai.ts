import { z } from 'zod';

export const AI_PURPOSES = [
  'question',
  'scoring',
  'classify',
  'preview',
  'injection_test',
] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

export const AI_PURPOSE_LABELS: Record<AiPurpose, string> = {
  question: '出題',
  scoring: '評分',
  classify: '注入分類',
  preview: '試題預覽',
  injection_test: '注入測試',
};

export const AiConnectionId = z
  .string()
  .regex(/^[a-z0-9-]{1,32}$/, '代號只能用小寫英文、數字與連字號')
  .brand<'AiConnectionId'>();
export type AiConnectionId = z.infer<typeof AiConnectionId>;

export const AiConnection = z.discriminatedUnion('kind', [
  // Anthropic 一律是雲端服務
  z.object({ id: AiConnectionId, label: z.string().min(1), kind: z.literal('anthropic') }),
  // OpenAI 本身，或 Ollama、vLLM、LM Studio 等本地端伺服器
  z.object({
    id: AiConnectionId,
    label: z.string().min(1),
    kind: z.literal('openai_compatible'),
    baseUrl: z.string().url(),
    isLocal: z.boolean(),
    structuredOutput: z.enum(['json_schema', 'json_mode', 'prompt_only']),
    maxConcurrency: z.number().int().min(1).max(64),
    requiresApiKey: z.boolean(),
  }),
]);
export type AiConnection = z.infer<typeof AiConnection>;

// 路由是依序嘗試的步驟鏈：先試第 1 步，逾時、錯誤、輸出不合格、本地佇列已滿或輸入過長時改試下一步。
// 鏈中沒有雲端步驟，代表該用途的資料不會離開學校。
export const AiRouteStep = z.object({
  connectionId: AiConnectionId,
  model: z.string().min(1),
  timeoutSeconds: z.number().int().min(5).max(600),
});
export type AiRouteStep = z.infer<typeof AiRouteStep>;

export const AiRoute = z.object({ steps: z.array(AiRouteStep).min(1).max(3) });
export type AiRoute = z.infer<typeof AiRoute>;

export const AiPrice = z.object({
  connectionId: AiConnectionId,
  model: z.string().min(1),
  inputPerMillion: z.number().min(0), // 本地端模型為 0
  outputPerMillion: z.number().min(0),
});
export type AiPrice = z.infer<typeof AiPrice>;

export const AiConfig = z
  .object({
    connections: z.array(AiConnection),
    routes: z.object({
      question: AiRoute,
      scoring: AiRoute,
      classify: AiRoute,
      preview: AiRoute,
      injection_test: AiRoute,
    }),
    prices: z.array(AiPrice),
  })
  .superRefine((cfg, ctx) => {
    const ids = new Set<string>();
    cfg.connections.forEach((c, i) => {
      if (ids.has(c.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['connections', i, 'id'],
          message: '連線代號不可重複',
        });
      }
      ids.add(c.id);
    });
    for (const purpose of AI_PURPOSES) {
      const seen = new Set<string>();
      cfg.routes[purpose].steps.forEach((step, i) => {
        const path = ['routes', purpose, 'steps', i];
        if (!ids.has(step.connectionId)) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'connectionId'],
            message: `找不到連線「${step.connectionId}」`,
          });
        }
        const pair = `${step.connectionId}\u0000${step.model}`;
        if (seen.has(pair)) {
          ctx.addIssue({ code: 'custom', path, message: '同一條路由不能重複使用相同的連線與模型' });
        }
        seen.add(pair);
      });
    }
  });
export type AiConfig = z.infer<typeof AiConfig>;

// 依連線代號存放的 API 金鑰；整份存成一個機密設定。
export const AiApiKeys = z.record(AiConnectionId, z.string().min(1));
export type AiApiKeys = z.infer<typeof AiApiKeys>;
