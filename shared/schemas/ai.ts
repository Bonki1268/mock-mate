import { z } from 'zod';

export const AI_PURPOSES = [
  'question',
  'scoring',
  'classify',
  'preview',
  'injection_test',
  'transcribe',
] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];
/** 文字對話型的用途；transcribe 是語音轉寫，輸入是音檔。 */
export type AiChatPurpose = Exclude<AiPurpose, 'transcribe'>;

export const AI_PURPOSE_LABELS: Record<AiPurpose, string> = {
  question: '出題',
  scoring: '評分',
  classify: '分類檢查（禁問題目、注入）',
  preview: '試題預覽',
  injection_test: '注入測試',
  transcribe: '語音轉寫',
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

/** 雲端連線的資料會送出校外；只有標示為校內的 openai_compatible 連線不算雲端。 */
export function isCloudConnection(connection: AiConnection): boolean {
  return connection.kind === 'anthropic' || !connection.isLocal;
}

/**
 * 金鑰綁定它被送去的地方：同一個代號、同一種類，openai_compatible 還要是同一個網址，才能沿用。
 * 否則留空就能把原金鑰帶到管理員改指的任意網址（issue #2）。
 */
export function keyStillBound(stored: AiConnection | undefined, next: AiConnection): boolean {
  if (!stored || stored.id !== next.id || stored.kind !== next.kind) return false;
  return stored.kind !== 'openai_compatible' || stored.baseUrl === (next as typeof stored).baseUrl;
}

/** 這個用途的路由裡有沒有校內的步驟；超過預算時，有的話該用途仍能用本地模型運作（PRD §8）。 */
export function hasLocalStep(config: AiConfig, purpose: AiPurpose): boolean {
  return config.routes[purpose].steps.some((step) => {
    const connection = config.connections.find((c) => c.id === step.connectionId);
    return connection !== undefined && !isCloudConnection(connection);
  });
}

/** 超過預算時學生仍可開始面試的條件（PRD §8）。 */
export function runsWithoutCloud(config: AiConfig): boolean {
  return hasLocalStep(config, 'question') && hasLocalStep(config, 'scoring');
}

// 路由是依序嘗試的步驟鏈：先試第 1 步，逾時、錯誤、輸出不合格、本地佇列已滿或輸入過長時改試下一步。
// 鏈中沒有雲端步驟，代表該用途的資料不會離開學校。
export const AI_STEP_TIMEOUT_MAX_SECONDS = 600;
export const AI_ROUTE_MAX_STEPS = 3;

export const AiRouteStep = z.object({
  connectionId: AiConnectionId,
  model: z.string().min(1),
  timeoutSeconds: z.number().int().min(5).max(AI_STEP_TIMEOUT_MAX_SECONDS),
});
export type AiRouteStep = z.infer<typeof AiRouteStep>;

export const AiRoute = z.object({ steps: z.array(AiRouteStep).min(1).max(AI_ROUTE_MAX_STEPS) });
export type AiRoute = z.infer<typeof AiRoute>;

/** 語音轉寫的路由可以沒有步驟，沒有步驟代表關閉語音作答（INT-13）。 */
export const AiVoiceRoute = z.object({ steps: z.array(AiRouteStep).max(AI_ROUTE_MAX_STEPS) });

export const AiPrice = z.object({
  connectionId: AiConnectionId,
  model: z.string().min(1),
  inputPerMillion: z.number().min(0), // 本地端模型為 0
  outputPerMillion: z.number().min(0),
  /** 語音轉寫的每分鐘單價（美元）；只有轉寫模型需要。 */
  perAudioMinute: z.number().min(0).optional(),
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
      // 舊的設定沒有這個用途，讀進來視為沒有步驟。
      transcribe: AiVoiceRoute.default({ steps: [] }),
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
    const priced = new Map(cfg.prices.map((p) => [`${p.connectionId}\u0000${p.model}`, p]));
    for (const purpose of AI_PURPOSES) {
      const seen = new Set<string>();
      cfg.routes[purpose].steps.forEach((step, i) => {
        const path = ['routes', purpose, 'steps', i];
        const connection = cfg.connections.find((c) => c.id === step.connectionId);
        const pair = `${step.connectionId}\u0000${step.model}`;
        const price = priced.get(pair);
        if (!connection) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'connectionId'],
            message: `找不到連線「${step.connectionId}」`,
          });
        } else if (purpose === 'transcribe') {
          if (connection.kind !== 'openai_compatible') {
            ctx.addIssue({
              code: 'custom',
              path: [...path, 'connectionId'],
              message:
                '語音轉寫只能使用 openai_compatible 連線（OpenAI 或校內的 Whisper 伺服器），Anthropic 沒有語音轉寫',
            });
          } else if (isCloudConnection(connection) && price?.perAudioMinute === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: [...path, 'model'],
              message: `雲端語音轉寫模型「${step.model}」還沒有每分鐘單價，請填寫單價，費用與預算才算得準`,
            });
          }
        } else if (isCloudConnection(connection) && !price) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'model'],
            message: `雲端模型「${step.model}」還沒有單價，請填寫單價，費用與預算才算得準`,
          });
        }
        if (seen.has(pair)) {
          ctx.addIssue({ code: 'custom', path, message: '同一條路由不能重複使用相同的連線與模型' });
        }
        seen.add(pair);
      });
    }
  });
export type AiConfig = z.infer<typeof AiConfig>;

/**
 * 第一版 openai_compatible 只實作語音轉寫，文字對話的 generate 還沒支援；
 * 儲存時擋下把它放進出題、評分等用途，免得設定存得進去卻在運作時失敗。
 */
export const SavableAiConfig = AiConfig.superRefine((cfg, ctx) => {
  for (const purpose of AI_PURPOSES) {
    if (purpose === 'transcribe') continue;
    cfg.routes[purpose].steps.forEach((step, i) => {
      const connection = cfg.connections.find((c) => c.id === step.connectionId);
      if (connection?.kind === 'openai_compatible') {
        ctx.addIssue({
          code: 'custom',
          path: ['routes', purpose, 'steps', i, 'connectionId'],
          message: `${AI_PURPOSE_LABELS[purpose]}目前只能使用 Anthropic 連線，openai_compatible 連線第一版只支援語音轉寫`,
        });
      }
    });
  }
});

// 設定頁送出的內容：金鑰只帶有更換的連線，沒帶的沿用原金鑰（空白代表沿用）。
export const AiSettingsInput = z.object({
  config: SavableAiConfig,
  apiKeys: z.record(AiConnectionId, z.string().trim()).default({}),
});
export type AiSettingsInput = z.infer<typeof AiSettingsInput>;

export const AiSettingsSave = AiSettingsInput.extend({
  bannedCheckWithModel: z.boolean(),
  testToken: z.string().optional(),
});
export type AiSettingsSave = z.infer<typeof AiSettingsSave>;

// 依連線代號存放的 API 金鑰；整份存成一個機密設定。
export const AiApiKeys = z.record(AiConnectionId, z.string().min(1));
export type AiApiKeys = z.infer<typeof AiApiKeys>;
